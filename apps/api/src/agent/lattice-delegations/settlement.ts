/**
 * Terminal failure/cancellation settlement and transient relay backoff persistence.
 *
 * @module
 */
import { agentDelegation, agentSession, db, sessionActivity } from '@docket/db';
import { and, eq, or } from 'drizzle-orm';

import { finishOpenSessionExecutions } from '../../time/agent-execution';
import { failureMessage } from '../lattice-failure-copy';
import { latticeResultReceipt } from '../lattice-result-receipt';
import { authorizeDelegation } from './authorization';
import {
  TRANSIENT_RETRY_MS,
  type DelegationRow,
  type LatticeTransaction,
  type TerminalOutcome,
} from './types';

/** Parameters for settling a failed delegation outside an existing transaction. */
export interface SettleFailureInput {
  readonly delegationId: string;
  readonly sessionId: string;
  readonly code: string;
  readonly workState: string | null;
  readonly now: Date;
  readonly terminalOutcome?: TerminalOutcome;
  readonly retainReplyKey?: boolean;
  readonly relayCursor?: string;
}

/** Parameters for settling a failed delegation inside an active transaction. */
export interface SettleFailureInTransactionInput extends SettleFailureInput {
  readonly tx: LatticeTransaction;
}

/** Parameters for settling a canceled delegation. */
export interface SettleCanceledInput {
  readonly delegationId: string;
  readonly sessionId: string;
  readonly workState: string | null;
  readonly now: Date;
  readonly terminalOutcome?: TerminalOutcome;
  readonly relayCursor?: string;
}

/**
 * Report one settlement attempt as a sweep outcome. A claim this pass did not win means another
 * pass already settled the delegation, and this one has nothing left to report.
 */
export function settledAs<T extends string>(claimed: boolean, outcome: T): T | 'skipped' {
  /* v8 ignore next -- @preserve defensive: a settlement this pass did not claim belongs to another pass */
  return claimed ? outcome : 'skipped';
}

/** The same report for the scheduler's cancellation pass, which retries what it cannot claim. */
export function settledOrPending<T extends string>(claimed: boolean, outcome: T): T | 'pending' {
  /* v8 ignore next -- @preserve defensive: a settlement this pass did not claim belongs to another pass */
  return claimed ? outcome : 'pending';
}

/**
 * Report whether the owner has already asked to cancel. Their marker is an empty `failureCode`
 * beside recorded intent, and no later authorization code may replace it.
 */
export async function ownerAlreadyCanceled(
  tx: LatticeTransaction,
  delegationId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({
      cancellationRequestedAt: agentDelegation.cancellationRequestedAt,
      failureCode: agentDelegation.failureCode,
    })
    .from(agentDelegation)
    .where(eq(agentDelegation.id, delegationId))
    .for('update')
    .limit(1);
  return Boolean(row?.cancellationRequestedAt) && row?.failureCode === null;
}

/** Claim a prepared or submitted delegation as failed and mirror the failure to its session. */
export async function settleFailureInTransaction(
  input: SettleFailureInTransactionInput,
): Promise<boolean> {
  const { tx, delegationId, sessionId, code, workState, now } = input;
  const [claimed] = await tx
    .update(agentDelegation)
    .set({
      status: 'failed',
      failureCode: code,
      workState,
      submissionLeaseToken: null,
      submissionLeaseExpiresAt: null,
      cancellationRequestedAt: null,
      ...(input.retainReplyKey ? {} : { replyKeyCiphertext: null }),
      ...(input.relayCursor ? { relayCursor: input.relayCursor } : {}),
      ...latticeResultReceipt(input.terminalOutcome, now),
      returnedActivityId: null,
      nextPollAt: null,
      settledAt: now,
    })
    .where(
      and(
        eq(agentDelegation.id, delegationId),
        or(eq(agentDelegation.status, 'prepared'), eq(agentDelegation.status, 'submitted')),
      ),
    )
    .returning({ id: agentDelegation.id });
  /* v8 ignore next -- @preserve defensive: another pass settled this delegation first */
  if (!claimed) return false;
  await tx.insert(sessionActivity).values({
    sessionId,
    organizationId: null,
    type: 'error',
    body: { text: failureMessage(code), code, source: 'lattice' },
  });
  await tx
    .update(agentSession)
    .set({
      status: 'failed',
      currentStep: failureMessage(code),
      currentStepAt: now,
      endedAt: now,
    })
    .where(eq(agentSession.id, sessionId));
  return true;
}

/** Settle a delegation as failed and close any open Time Ledger execution if this pass won the claim. */
export async function settleFailure(input: SettleFailureInput): Promise<boolean> {
  const settled = await db.transaction(async (tx) => settleFailureInTransaction({ ...input, tx }));
  if (settled) await finishOpenSessionExecutions([input.sessionId]);
  return settled;
}

/** Settle a delegation as canceled and close any open Time Ledger execution if this pass won the claim. */
export async function settleCanceled(input: SettleCanceledInput): Promise<boolean> {
  const { delegationId, sessionId, workState, now, terminalOutcome, relayCursor } = input;
  const settled = await db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(agentDelegation)
      .set({
        status: 'canceled',
        workState,
        submissionLeaseToken: null,
        submissionLeaseExpiresAt: null,
        cancellationRequestedAt: null,
        failureCode: null,
        replyKeyCiphertext: null,
        ...latticeResultReceipt(terminalOutcome, now),
        ...(relayCursor ? { relayCursor } : {}),
        nextPollAt: null,
        settledAt: now,
      })
      .where(
        and(
          eq(agentDelegation.id, delegationId),
          or(eq(agentDelegation.status, 'prepared'), eq(agentDelegation.status, 'submitted')),
        ),
      )
      .returning({ id: agentDelegation.id });
    /* v8 ignore next -- @preserve defensive: another pass settled this delegation first */
    if (!claimed) return false;
    await tx
      .update(agentSession)
      .set({
        status: 'canceled',
        currentStep: 'The Lattice assignment was canceled',
        currentStepAt: now,
        interruptedAt: now,
        endedAt: now,
      })
      .where(eq(agentSession.id, sessionId));
    return true;
  });
  if (settled) await finishOpenSessionExecutions([sessionId]);
  return settled;
}

function transientOwnershipPredicate(row: DelegationRow) {
  if (row.status === 'prepared') {
    return and(
      eq(agentDelegation.id, row.id),
      eq(agentDelegation.status, 'prepared'),
      /* v8 ignore next -- @preserve defensive: this path only runs for a row this pass holds a lease token on */
      eq(agentDelegation.submissionLeaseToken, row.submissionLeaseToken ?? ''),
    );
  }
  return and(eq(agentDelegation.id, row.id), eq(agentDelegation.status, 'submitted'));
}

/**
 * Record one ambiguous relay outcome. An owner who still holds access gets a retry; an owner who
 * lost it gets durable cancellation intent, because the relay may already hold accepted work.
 */
export async function recordTransientRelayFailure(
  row: DelegationRow,
  now: Date,
): Promise<DelegationRow | null> {
  return await db.transaction(async (tx) => {
    const ownerCanceled = await ownerAlreadyCanceled(tx, row.id);
    const authorization = await authorizeDelegation(row, tx);
    const [claimed] = await tx
      .update(agentDelegation)
      .set({
        ...(ownerCanceled
          ? {}
          : {
              failureCode: authorization.authorized
                ? 'relay_unavailable'
                : authorization.failureCode,
            }),
        ...(authorization.authorized ? {} : { cancellationRequestedAt: now }),
        nextPollAt: authorization.authorized ? new Date(now.getTime() + TRANSIENT_RETRY_MS) : now,
        submissionLeaseToken: null,
        submissionLeaseExpiresAt: null,
      })
      .where(transientOwnershipPredicate(row))
      .returning();
    if (!claimed) return null;
    if (claimed.cancellationRequestedAt) return claimed;
    await tx
      .update(agentSession)
      .set({ currentStep: failureMessage('relay_unavailable'), currentStepAt: now })
      .where(eq(agentSession.id, row.sessionId));
    return null;
  });
}
