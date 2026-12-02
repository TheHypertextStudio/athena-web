/**
 * Remote cancellation, owner-initiated cancellation, and abandoned-work compensation.
 *
 * @module
 */
import { agentDelegation, agentSession, db, latticeConnection, sessionActivity } from '@docket/db';
import { and, eq, isNotNull, isNull, or } from 'drizzle-orm';

import { finishOpenSessionExecutions } from '../../time/agent-execution';
import { authorizationFailureCode, relayTerminalFailureCode } from './authorization';
import {
  ownerAlreadyCanceled,
  settleCanceled,
  settledOrPending,
  settleFailure,
} from './settlement';
import {
  SUBMISSION_DEADLINE_GRACE_MS,
  TRANSIENT_RETRY_MS,
  type ConnectionRow,
  type DelegationRow,
  type LatticeDelegationDependencies,
  type RemoteCancellation,
} from './types';

interface DirectCancellationSettlementInput {
  readonly row: DelegationRow;
  readonly ownerUserId: string;
  readonly sessionId: string;
  readonly remoteFailureCode: string | null;
  readonly remoteWorkState: string | null;
  readonly now: Date;
}

/**
 * Read the grant this delegation's work was submitted under. Status and the enabled switch are
 * deliberately ignored, because a revoked owner still needs their runtime to stop. Identity is
 * not: a connection relinked to another Lovelace account or another runtime can no longer speak
 * for this work, and its answers say nothing about it.
 */
async function connectionForCancellation(row: DelegationRow): Promise<ConnectionRow | null> {
  const [connection] = await db
    .select()
    .from(latticeConnection)
    .where(
      and(
        eq(latticeConnection.id, row.connectionId),
        eq(latticeConnection.ownerUserId, row.ownerUserId),
        isNotNull(latticeConnection.accountId),
        row.latticeAccountId
          ? eq(latticeConnection.accountId, row.latticeAccountId)
          : eq(latticeConnection.deviceId, row.runtimeId),
      ),
    )
    .limit(1);
  return connection ?? null;
}

/**
 * Ask Lattice to drop work Docket will never settle. The stable unknown-work answer proves the
 * relay holds nothing, so it confirms cancellation just as a `cancelled` state does.
 */
export async function cancelRemoteWork(
  row: DelegationRow,
  deps: LatticeDelegationDependencies,
): Promise<RemoteCancellation> {
  const connection = await connectionForCancellation(row);
  if (!connection) {
    return {
      confirmed: false,
      unreachable: true,
      workState: row.workState,
      failureCode: 'oauth_invalid',
    };
  }
  try {
    const cancellation = await deps.cancelWork(connection, row.workId);
    if (cancellation.state === 'cancelled') {
      return {
        confirmed: true,
        unreachable: false,
        workState: cancellation.state,
        failureCode: null,
      };
    }
    return {
      confirmed: false,
      unreachable: false,
      workState: row.workState,
      failureCode: 'relay_unavailable',
    };
  } catch (cause) {
    const failureCode =
      authorizationFailureCode(cause) ??
      relayTerminalFailureCode(cause, 'cancel') ??
      'relay_unavailable';
    if (failureCode === 'unknown_work') {
      return { confirmed: true, unreachable: false, workState: row.workState, failureCode: null };
    }
    return { confirmed: false, unreachable: false, workState: row.workState, failureCode };
  }
}

/**
 * Settle one delegation that carries durable cancellation intent, only once Lattice confirms the
 * remote work is gone. A delegation whose `failureCode` is empty was canceled by its owner.
 */
export async function settleCancellationIntent(
  row: DelegationRow,
  now: Date,
  deps: LatticeDelegationDependencies,
): Promise<'canceled' | 'failed' | 'pending'> {
  const remote = await cancelRemoteWork(row, deps);
  const exhausted = row.deadlineAt
    ? now.getTime() > row.deadlineAt.getTime() + SUBMISSION_DEADLINE_GRACE_MS
    : false;
  if (!remote.confirmed && !remote.unreachable && !exhausted) {
    await db
      .update(agentDelegation)
      .set({ nextPollAt: new Date(now.getTime() + TRANSIENT_RETRY_MS) })
      .where(
        and(eq(agentDelegation.id, row.id), isNotNull(agentDelegation.cancellationRequestedAt)),
      );
    return 'pending';
  }
  const settlementCode = row.failureCode;
  if (settlementCode === null) {
    return settledOrPending(
      await settleCanceled({
        delegationId: row.id,
        sessionId: row.sessionId,
        workState: remote.workState,
        now,
      }),
      'canceled',
    );
  }
  return settledOrPending(
    await settleFailure({
      delegationId: row.id,
      sessionId: row.sessionId,
      code: settlementCode,
      workState: remote.workState,
      now,
    }),
    'failed',
  );
}

/** Record durable cancellation intent on submitted work Docket may no longer settle. */
export async function abandonSubmittedWork(
  row: DelegationRow,
  settlementCode: string,
  now: Date,
  deps: LatticeDelegationDependencies,
): Promise<'canceled' | 'failed' | 'skipped'> {
  const abandoned = await db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(agentDelegation)
      .set({
        /* v8 ignore next -- @preserve defensive: an owner cancellation cannot land between this claim and its own read */
        ...((await ownerAlreadyCanceled(tx, row.id)) ? {} : { failureCode: settlementCode }),
        cancellationRequestedAt: now,
        nextPollAt: now,
      })
      .where(and(eq(agentDelegation.id, row.id), eq(agentDelegation.status, 'submitted')))
      .returning();
    /* v8 ignore next -- @preserve defensive: the update is fenced by the same predicate that selected this row */
    return claimed ?? null;
  });
  /* v8 ignore next -- @preserve defensive: another pass settled this row before the compensation could claim it */
  if (!abandoned) return 'skipped';
  const outcome = await settleCancellationIntent(abandoned, now, deps);
  /* v8 ignore next -- @preserve defensive: a compensation that stays pending is retried by the scheduler */
  return outcome === 'pending' ? 'skipped' : outcome;
}

/**
 * Leave a delegation whose submit is already in flight to the scheduler pass that holds its lease.
 * Recording intent keeps the reply key, work id, and lease intact so that submitter can compensate.
 */
async function deferCancellationToSubmitter(row: DelegationRow, now: Date): Promise<boolean> {
  if (row.status !== 'prepared') return false;
  const [deferred] = await db
    .update(agentDelegation)
    .set({ cancellationRequestedAt: now, failureCode: null })
    .where(
      and(
        eq(agentDelegation.id, row.id),
        eq(agentDelegation.status, 'prepared'),
        isNotNull(agentDelegation.submissionLeaseToken),
      ),
    )
    .returning({ id: agentDelegation.id });
  return Boolean(deferred);
}

/**
 * Hand one delegation to the scheduler's cancellation pass. The owner's request is durable from
 * this moment, so the caller may report the cancellation as accepted while Lattice is still being
 * asked to drop the work.
 */
async function recordOwnerCancellationIntent(row: DelegationRow, now: Date): Promise<boolean> {
  const [recorded] = await db
    .update(agentDelegation)
    .set({
      cancellationRequestedAt: now,
      failureCode: null,
      nextPollAt: new Date(now.getTime() + TRANSIENT_RETRY_MS),
    })
    .where(
      and(
        eq(agentDelegation.id, row.id),
        or(eq(agentDelegation.status, 'prepared'), eq(agentDelegation.status, 'submitted')),
      ),
    )
    .returning({ id: agentDelegation.id });
  return Boolean(recorded);
}

async function settleDirectCancellation(
  input: DirectCancellationSettlementInput,
): Promise<boolean> {
  const { row, ownerUserId, sessionId, remoteFailureCode, remoteWorkState, now } = input;
  return await db.transaction(async (tx) => {
    const [canceled] = await tx
      .update(agentDelegation)
      .set({
        status: 'canceled',
        workState: remoteFailureCode ? row.workState : remoteWorkState,
        failureCode: remoteFailureCode,
        replyKeyCiphertext: null,
        returnedActivityId: null,
        submissionLeaseToken: null,
        submissionLeaseExpiresAt: null,
        cancellationRequestedAt: null,
        nextPollAt: null,
        settledAt: now,
      })
      .where(
        and(
          eq(agentDelegation.id, row.id),
          eq(agentDelegation.status, row.status),
          isNull(agentDelegation.cancellationRequestedAt),
          row.status === 'prepared' ? isNull(agentDelegation.submissionLeaseToken) : undefined,
        ),
      )
      .returning({ id: agentDelegation.id });
    /* v8 ignore next -- @preserve defensive: a row that moved on is handed to the scheduler by the caller */
    if (!canceled) return false;
    if (row.returnedActivityId) {
      await tx
        .update(sessionActivity)
        .set({ approvalStatus: 'rejected' })
        .where(
          and(
            eq(sessionActivity.id, row.returnedActivityId),
            eq(sessionActivity.approvalStatus, 'proposed'),
          ),
        );
    }
    await tx
      .update(agentSession)
      .set({
        status: 'canceled',
        currentStep: remoteFailureCode
          ? 'Docket canceled this session, but Lattice could not confirm remote cancellation.'
          : 'The Lattice assignment was canceled',
        currentStepAt: now,
        endedAt: now,
        interruptedAt: now,
      })
      .where(and(eq(agentSession.id, sessionId), eq(agentSession.ownerUserId, ownerUserId)));
    return true;
  });
}

/** Cancel one owner-matched Lattice delegation before the Docket session is settled locally. */
export async function cancelLatticeDelegation(
  ownerUserId: string,
  sessionId: string,
  now: Date,
  deps: LatticeDelegationDependencies,
): Promise<boolean> {
  const [row] = await db
    .select()
    .from(agentDelegation)
    .where(
      and(
        eq(agentDelegation.ownerUserId, ownerUserId),
        eq(agentDelegation.sessionId, sessionId),
        or(
          eq(agentDelegation.status, 'prepared'),
          eq(agentDelegation.status, 'submitted'),
          eq(agentDelegation.status, 'proposed'),
        ),
      ),
    )
    .limit(1);
  if (!row) return false;
  if (await deferCancellationToSubmitter(row, now)) return true;

  let remoteFailureCode: string | null = null;
  let remoteWorkState = row.workState;
  // A prepared row whose relay call ended ambiguously may still be holding accepted work.
  if (row.status === 'submitted' || row.failureCode !== null) {
    const remote = await cancelRemoteWork(row, deps);
    // Live remote work outlives an unconfirmed cancellation, so the scheduler must keep asking.
    if (!remote.confirmed && !remote.unreachable) {
      return await recordOwnerCancellationIntent(row, now);
    }
    remoteFailureCode = remote.failureCode;
    if (remote.confirmed) remoteWorkState = remote.workState;
  }

  const settled = await settleDirectCancellation({
    row,
    ownerUserId,
    sessionId,
    remoteFailureCode,
    remoteWorkState,
    now,
  });
  // The delegation moved between the read and the settlement, so the scheduler owns it now.
  /* v8 ignore next -- @preserve defensive: the settlement above claims the row this pass just read */
  if (!settled) return await recordOwnerCancellationIntent(row, now);
  await finishOpenSessionExecutions([row.sessionId]);
  return true;
}
