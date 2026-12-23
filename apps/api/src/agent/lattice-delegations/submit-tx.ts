/**
 * Lease management, submission state transitions, and accepted-work compensation.
 *
 * @module
 */
import { agentDelegation, agentSession, db, genId } from '@docket/db';
import type { RelayRuntimeRegistrationView } from '@lovelace-ai/compute';
import type { SubmittedWork } from '@lovelace-ai/lattice-relay-client';
import { and, eq, isNull, lte, or } from 'drizzle-orm';

import { startSessionExecution } from '../../time/agent-execution';
import { authorizeDelegation } from './authorization';
import { settleCancellationIntent } from './cancellation';
import { ownerAlreadyCanceled, settledAs, settleFailureInTransaction } from './settlement';
import {
  DEVICE_RETRY_MS,
  DEVICE_WAIT_MS,
  SUBMISSION_DEADLINE_GRACE_MS,
  SUBMISSION_LEASE_MS,
  TRANSIENT_RETRY_MS,
  type DelegationRow,
  type LatticeDelegationDependencies,
} from './types';

/** Terminal or transient outcome from attempting to submit a prepared delegation. */
export type SubmitOutcome = 'submitted' | 'failed' | 'canceled' | 'skipped';

/** What one in-flight submitter still owns via its lease token. */
export type SubmissionClaim = 'continue' | 'cancel' | 'reassigned' | 'settled';

/** Runtime display and queue telemetry captured at relay acceptance. */
export interface RuntimeMetadata {
  readonly runtimeName: string;
  readonly runtimeReachability: string | null;
  readonly runtimeLastSeenAt: Date | null;
  readonly relayQueuePosition: number | null;
}

/** Parameters for compensating relay-accepted work that Docket cannot run. */
export interface AbandonAcceptedWorkInput {
  readonly row: DelegationRow;
  readonly acceptedState: string;
  readonly settlementCode: string | null;
  readonly now: Date;
  readonly deps: LatticeDelegationDependencies;
}

/** Parameters for deferring a rate-limited or queue-full submission back to prepared state. */
export interface DeferRateLimitedInput {
  readonly row: DelegationRow;
  readonly accepted: SubmittedWork;
  readonly runtimeMetadata: RuntimeMetadata;
  readonly expectedAccountId: string;
  readonly now: Date;
}

/** Parameters for recording a relay-accepted submission in PostgreSQL. */
export interface RecordAcceptedInput {
  readonly row: DelegationRow;
  readonly accepted: SubmittedWork;
  readonly runtimeMetadata: RuntimeMetadata;
  readonly expectedAccountId: string;
  readonly now: Date;
}

/** Parameters for finishing or compensating a relay-accepted submission. */
export interface CompleteSubmittedInput {
  readonly row: DelegationRow;
  readonly acceptedState: string;
  readonly acceptedOutcome: string | null;
  readonly now: Date;
  readonly deps: LatticeDelegationDependencies;
}

/**
 * Own the work a relay accepted for a delegation Docket will not run, then have Lattice drop it.
 * The row becomes `submitted` first so a failed cancellation still names live remote work.
 */
export async function abandonAcceptedWork(
  input: AbandonAcceptedWorkInput,
): Promise<'canceled' | 'failed' | 'skipped'> {
  const { row, acceptedState, settlementCode, now, deps } = input;
  const abandoned = await db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(agentDelegation)
      .set({
        status: 'submitted',
        workState: acceptedState,
        submittedAt: now,
        ...((await ownerAlreadyCanceled(tx, row.id)) ? {} : { failureCode: settlementCode }),
        cancellationRequestedAt: now,
        nextPollAt: now,
        submissionLeaseToken: null,
        submissionLeaseExpiresAt: null,
      })
      .where(
        and(
          eq(agentDelegation.id, row.id),
          eq(agentDelegation.status, 'prepared'),
          /* v8 ignore next -- @preserve defensive: this path only runs for a row this pass holds a lease token on */
          eq(agentDelegation.submissionLeaseToken, row.submissionLeaseToken ?? ''),
        ),
      )
      .returning();
    /* v8 ignore next -- @preserve defensive: the update is fenced by the same predicate that selected this row */
    return claimed ?? null;
  });
  /* v8 ignore next -- @preserve defensive: another pass took this leased row before the compensation could claim it */
  if (!abandoned) return 'skipped';
  const outcome = await settleCancellationIntent(abandoned, now, deps);
  return outcome === 'pending' ? 'skipped' : outcome;
}

/**
 * Open the Time Ledger execution for relay-accepted work, or compensate an unrecorded acceptance.
 */
export async function completeSubmittedDelegation(
  input: CompleteSubmittedInput,
): Promise<SubmitOutcome> {
  const { row, acceptedState, acceptedOutcome, now, deps } = input;
  // The agent starts running once the relay accepts; the delegation's settlement closes it.
  if (acceptedOutcome === 'submitted') await startSessionExecution(row.sessionId);
  if (acceptedOutcome === 'submitted' || acceptedOutcome === 'skipped') return acceptedOutcome;
  return abandonAcceptedWork({
    row,
    acceptedState,
    settlementCode: acceptedOutcome,
    now,
    deps,
  });
}

/** Re-read the claim this submitter believes it holds, so no stale pass writes over a newer one. */
export async function submissionClaim(row: DelegationRow): Promise<SubmissionClaim> {
  const [current] = await db
    .select({
      status: agentDelegation.status,
      cancellationRequestedAt: agentDelegation.cancellationRequestedAt,
      submissionLeaseToken: agentDelegation.submissionLeaseToken,
    })
    .from(agentDelegation)
    .where(eq(agentDelegation.id, row.id))
    .limit(1);
  /* v8 ignore next -- @preserve defensive: the delegation row this submitter holds a lease on always exists */
  if (!current) return 'settled';
  if (current.status !== 'prepared') {
    /* v8 ignore next -- @preserve defensive: a delegation cannot become submitted while this pass holds its lease */
    return current.status === 'submitted' ? 'reassigned' : 'settled';
  }
  if (current.submissionLeaseToken !== row.submissionLeaseToken) return 'reassigned';
  return current.cancellationRequestedAt ? 'cancel' : 'continue';
}

/** Acquire a durable submission lease on a prepared, uncanceled delegation due for dispatch. */
export async function claimPreparedSubmission(
  row: DelegationRow,
  now: Date,
): Promise<DelegationRow | null> {
  const leaseToken = genId();
  const leaseExpiresAt = row.deadlineAt
    ? new Date(
        Math.max(
          now.getTime() + SUBMISSION_LEASE_MS,
          row.deadlineAt.getTime() + SUBMISSION_DEADLINE_GRACE_MS,
        ),
      )
    : /* v8 ignore next -- @preserve defensive: a prepared row without a deadline never reaches submission */
      new Date(now.getTime() + SUBMISSION_LEASE_MS);
  const [claimed] = await db
    .update(agentDelegation)
    .set({
      submissionLeaseToken: leaseToken,
      submissionLeaseExpiresAt: leaseExpiresAt,
    })
    .where(
      and(
        eq(agentDelegation.id, row.id),
        eq(agentDelegation.status, 'prepared'),
        isNull(agentDelegation.cancellationRequestedAt),
        or(isNull(agentDelegation.nextPollAt), lte(agentDelegation.nextPollAt, now)),
        or(
          isNull(agentDelegation.submissionLeaseExpiresAt),
          lte(agentDelegation.submissionLeaseExpiresAt, now),
        ),
      ),
    )
    .returning();
  return claimed ?? null;
}

/** Extract runtime metadata fields stored on the delegation at relay acceptance or deferral. */
export function buildRuntimeMetadata(
  runtime: RelayRuntimeRegistrationView,
  accepted: SubmittedWork,
): RuntimeMetadata {
  const runtimeLastSeenAt = accepted.lastSeenAt ?? runtime.lastSeenAt;
  const parsedRuntimeLastSeenAt = runtimeLastSeenAt ? new Date(runtimeLastSeenAt) : null;
  return {
    runtimeName: runtime.displayName,
    runtimeReachability: runtime.reachability ?? null,
    runtimeLastSeenAt:
      parsedRuntimeLastSeenAt && !Number.isNaN(parsedRuntimeLastSeenAt.getTime())
        ? parsedRuntimeLastSeenAt
        : null,
    relayQueuePosition: accepted.queuePosition ?? null,
  };
}

/** Persist backoff metadata when the relay rejects submission due to rate limit or full queue. */
export async function deferRateLimitedSubmission(
  input: DeferRateLimitedInput,
): Promise<SubmitOutcome> {
  const { row, accepted, runtimeMetadata, expectedAccountId, now } = input;
  const retryAfterMs = accepted.retryAfterMs ?? TRANSIENT_RETRY_MS;
  return await db.transaction(async (tx) => {
    const authorization = await authorizeDelegation(row, tx);
    if (!authorization.authorized) {
      return settledAs(
        await settleFailureInTransaction({
          tx,
          delegationId: row.id,
          sessionId: row.sessionId,
          code: authorization.failureCode,
          workState: null,
          now,
        }),
        'failed',
      );
    }
    /* v8 ignore next -- @preserve defensive: the account cannot change inside the transaction that just read it */
    if (authorization.context.connection.accountId !== expectedAccountId) {
      return settledAs(
        await settleFailureInTransaction({
          tx,
          delegationId: row.id,
          sessionId: row.sessionId,
          code: 'oauth_invalid',
          workState: null,
          now,
        }),
        'failed',
      );
    }
    const [claimed] = await tx
      .update(agentDelegation)
      .set({
        ...runtimeMetadata,
        workState: accepted.state,
        nextPollAt: new Date(now.getTime() + retryAfterMs),
        submissionLeaseToken: null,
        submissionLeaseExpiresAt: null,
      })
      .where(
        and(
          eq(agentDelegation.id, row.id),
          eq(agentDelegation.status, 'prepared'),
          /* v8 ignore next -- @preserve defensive: this path only runs for a row this pass holds a lease token on */
          eq(agentDelegation.submissionLeaseToken, row.submissionLeaseToken ?? ''),
        ),
      )
      .returning({ id: agentDelegation.id });
    /* v8 ignore next -- @preserve defensive: the lease token pins this row to this submitter */
    if (!claimed) return 'skipped';
    await tx
      .update(agentSession)
      .set({
        currentStep:
          accepted.state === 'rate_limited'
            ? 'Waiting for the Lattice submission limit to reset'
            : 'Waiting for space in the selected Lattice runtime queue',
        currentStepAt: now,
      })
      .where(eq(agentSession.id, row.sessionId));
    return 'skipped';
  });
}

/**
 * Keep work waiting while its device is offline, so a short sleep does not stop it.
 *
 * @remarks
 * The wait is counted from when the work was given, and the stored reachability is what tells the
 * session detail that the work is waiting (`isWaitingForDevice`).
 *
 * @param row - The leased, prepared delegation.
 * @param now - The instant of this pass.
 * @returns whether the work keeps waiting; `false` once the wait is over and it should stop.
 */
export async function waitForOfflineDevice(row: DelegationRow, now: Date): Promise<boolean> {
  const waitEndsAt = row.createdAt.getTime() + DEVICE_WAIT_MS;
  if (now.getTime() >= waitEndsAt) return false;
  await db
    .update(agentDelegation)
    .set({
      runtimeReachability: 'unreachable',
      nextPollAt: new Date(Math.min(now.getTime() + DEVICE_RETRY_MS, waitEndsAt)),
      submissionLeaseToken: null,
      submissionLeaseExpiresAt: null,
    })
    .where(
      and(
        eq(agentDelegation.id, row.id),
        eq(agentDelegation.status, 'prepared'),
        // An owner who canceled during this pass is settled by the scheduler's cancellation pass.
        eq(agentDelegation.submissionLeaseToken, row.submissionLeaseToken ?? ''),
      ),
    );
  return true;
}

/** Transition a leased prepared delegation to `submitted` and advance its session state. */
export async function recordAcceptedSubmission(input: RecordAcceptedInput): Promise<string | null> {
  const { row, accepted, runtimeMetadata, expectedAccountId, now } = input;
  return await db.transaction(async (tx) => {
    const authorization = await authorizeDelegation(row, tx);
    if (!authorization.authorized) return authorization.failureCode;
    /* v8 ignore next -- @preserve defensive: the account cannot change inside the transaction that just read it */
    if (authorization.context.connection.accountId !== expectedAccountId) {
      return 'oauth_invalid' as const;
    }
    const [updated] = await tx
      .update(agentDelegation)
      .set({
        ...runtimeMetadata,
        status: 'submitted',
        workState: accepted.state,
        submittedAt: now,
        failureCode: null,
        nextPollAt: new Date(now.getTime() + TRANSIENT_RETRY_MS),
        submissionLeaseToken: null,
        submissionLeaseExpiresAt: null,
      })
      .where(
        and(
          eq(agentDelegation.id, row.id),
          eq(agentDelegation.status, 'prepared'),
          /* v8 ignore next -- @preserve defensive: this path only runs for a row this pass holds a lease token on */
          eq(agentDelegation.submissionLeaseToken, row.submissionLeaseToken ?? ''),
        ),
      )
      .returning({ id: agentDelegation.id });
    /* v8 ignore next -- @preserve defensive: the lease token pins this row to this submitter */
    if (!updated) return 'skipped' as const;
    await tx
      .update(agentSession)
      .set({
        status: 'running',
        startedAt: now,
        currentStep:
          accepted.state === 'offline_queued'
            ? 'Queued until the selected Lattice runtime comes online'
            : 'Running on the selected Lattice runtime',
        currentStepAt: now,
      })
      .where(eq(agentSession.id, row.sessionId));
    return 'submitted' as const;
  });
}
