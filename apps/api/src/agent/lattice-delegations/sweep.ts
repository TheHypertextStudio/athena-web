/**
 * Bounded scheduler sweep for polling, reconciling, acknowledging, and submitting delegations.
 *
 * @module
 */
import { agentDelegation, db } from '@docket/db';
import { and, asc, eq, isNotNull, isNull, lte, or } from 'drizzle-orm';

import { settleCancellationIntent } from './cancellation';
import { pollSubmitted } from './poll';
import { acknowledgeStoredResult, reconcileDecidedProposals } from './proposals';
import { submitPrepared } from './submit';
import { claimPreparedSubmission } from './submit-tx';
import {
  MAX_POLL_BATCH,
  MAX_SUBMIT_BATCH,
  type LatticeDelegationDependencies,
  type LatticeDelegationSweepOptions,
  type LatticeDelegationSweepResult,
} from './types';

interface MutableSweepCounts {
  polled: number;
  submitted: number;
  proposed: number;
  failed: number;
  canceled: number;
  acknowledged: number;
}

async function sweepCanceling(
  now: Date,
  deps: LatticeDelegationDependencies,
  counts: MutableSweepCounts,
): Promise<void> {
  const canceling = await db
    .select()
    .from(agentDelegation)
    .where(
      and(
        isNotNull(agentDelegation.cancellationRequestedAt),
        or(eq(agentDelegation.status, 'prepared'), eq(agentDelegation.status, 'submitted')),
        or(
          isNull(agentDelegation.submissionLeaseExpiresAt),
          lte(agentDelegation.submissionLeaseExpiresAt, now),
        ),
        or(isNull(agentDelegation.nextPollAt), lte(agentDelegation.nextPollAt, now)),
      ),
    )
    .orderBy(asc(agentDelegation.nextPollAt), asc(agentDelegation.createdAt))
    .limit(MAX_POLL_BATCH);
  for (const row of canceling) {
    const outcome = await settleCancellationIntent(row, now, deps);
    if (outcome === 'canceled') counts.canceled += 1;
    if (outcome === 'failed') counts.failed += 1;
  }
}

async function sweepDuePolls(
  now: Date,
  deps: LatticeDelegationDependencies,
  counts: MutableSweepCounts,
): Promise<void> {
  const due = await db
    .select()
    .from(agentDelegation)
    .where(
      and(
        eq(agentDelegation.status, 'submitted'),
        isNull(agentDelegation.cancellationRequestedAt),
        or(isNull(agentDelegation.nextPollAt), lte(agentDelegation.nextPollAt, now)),
      ),
    )
    .orderBy(asc(agentDelegation.nextPollAt), asc(agentDelegation.createdAt))
    .limit(MAX_POLL_BATCH);
  for (const row of due) {
    const outcome = await pollSubmitted(row, now, deps);
    if (
      outcome === 'polled' ||
      outcome === 'proposed' ||
      outcome === 'failed' ||
      outcome === 'canceled'
    ) {
      counts.polled += 1;
    }
    if (outcome === 'proposed') counts.proposed += 1;
    if (outcome === 'failed') counts.failed += 1;
    if (outcome === 'canceled') counts.canceled += 1;
  }
}

async function sweepAcknowledgements(
  now: Date,
  deps: LatticeDelegationDependencies,
  counts: MutableSweepCounts,
): Promise<void> {
  const awaitingAcknowledgement = await db
    .select()
    .from(agentDelegation)
    .where(
      and(
        or(
          eq(agentDelegation.status, 'completed'),
          eq(agentDelegation.status, 'failed'),
          eq(agentDelegation.status, 'canceled'),
        ),
        isNotNull(agentDelegation.terminalOutcome),
        isNull(agentDelegation.resultAcknowledgedAt),
        or(isNull(agentDelegation.nextPollAt), lte(agentDelegation.nextPollAt, now)),
      ),
    )
    .orderBy(asc(agentDelegation.nextPollAt), asc(agentDelegation.createdAt))
    .limit(MAX_POLL_BATCH);
  for (const row of awaitingAcknowledgement) {
    if (await acknowledgeStoredResult(row, now, deps)) counts.acknowledged += 1;
  }
}

async function sweepPreparedSubmissions(
  now: Date,
  deps: LatticeDelegationDependencies,
  counts: MutableSweepCounts,
): Promise<void> {
  const prepared = await db
    .select()
    .from(agentDelegation)
    .where(
      and(
        eq(agentDelegation.status, 'prepared'),
        isNull(agentDelegation.cancellationRequestedAt),
        or(isNull(agentDelegation.nextPollAt), lte(agentDelegation.nextPollAt, now)),
      ),
    )
    .orderBy(asc(agentDelegation.nextPollAt), asc(agentDelegation.createdAt))
    .limit(MAX_SUBMIT_BATCH);
  for (const row of prepared) {
    const claimed = await claimPreparedSubmission(row, now);
    if (!claimed) continue;
    const outcome = await submitPrepared(claimed, now, deps);
    if (outcome === 'submitted') counts.submitted += 1;
    if (outcome === 'failed') counts.failed += 1;
    if (outcome === 'canceled') counts.canceled += 1;
  }
}

/** Poll due work first, settle terminal output, then submit a bounded prepared batch. */
export async function sweepLatticeDelegations(
  now: Date,
  deps: LatticeDelegationDependencies,
  options: LatticeDelegationSweepOptions,
): Promise<LatticeDelegationSweepResult> {
  const runtimeOptions = options as LatticeDelegationSweepOptions | null | undefined;
  if (
    runtimeOptions == null ||
    typeof runtimeOptions.pollingEnabled !== 'boolean' ||
    typeof runtimeOptions.submissionsEnabled !== 'boolean'
  ) {
    throw new Error('Lattice scheduler controls are required');
  }
  const counts: MutableSweepCounts = {
    polled: 0,
    submitted: 0,
    proposed: 0,
    failed: 0,
    canceled: 0,
    acknowledged: 0,
  };
  if (runtimeOptions.pollingEnabled) {
    await reconcileDecidedProposals(now);
    await sweepCanceling(now, deps, counts);
    await sweepDuePolls(now, deps, counts);
    await sweepAcknowledgements(now, deps, counts);
  }
  if (runtimeOptions.submissionsEnabled) {
    await sweepPreparedSubmissions(now, deps, counts);
  }
  return counts;
}
