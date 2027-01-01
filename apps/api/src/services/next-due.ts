/**
 * `@docket/api` — when a scheduled sweep next has work that nothing will remind it of.
 *
 * @remarks
 * Most sweeps pick up work a request left behind, and the request itself is what wakes them. The
 * sweeps here also act at a time of their own: a reminder, a deadline, a scheduled run, a poll of
 * work running elsewhere. Each reports the earliest such time after it runs, while the database is
 * already awake, so the gate can wake it again then.
 *
 * Anything overdue by more than {@link OVERDUE_MS} is ignored, and work running elsewhere is
 * followed this closely for {@link IN_FLIGHT_MS} only. Without those limits one stuck row would
 * keep the database awake for good. Both are still handled by the hourly run.
 */
import {
  agentDelegation,
  agentElicitation,
  agentSessionDispatch,
  athenaAssignment,
  athenaInboundMessage,
  athenaMailOutbox,
  athenaTrigger,
  dayCheckIn,
  db,
  sessionContextItem,
  workClaim,
} from '@docket/db';
import { and, eq, gt, inArray, isNotNull, isNull, min, or } from 'drizzle-orm';

import { nextDigestAt } from '../routes/daily-digest';
import { CLAIM_IDLE_MS } from './work-queue';

/** How late an item may be and still wake the database by itself. */
export const OVERDUE_MS = 15 * 60_000;
/** How long work running elsewhere is polled at full cadence while nobody is using Docket. */
export const IN_FLIGHT_MS = 2 * 60 * 60_000;

/** One query's earliest time, or nothing. */
type Earliest = Promise<readonly { readonly at: Date | null }[]>;

/** The soonest of several queries' earliest times. */
async function soonest(queries: readonly Earliest[]): Promise<Date | null> {
  const rows = await Promise.all(queries);
  const times = rows.flatMap(([row]) => (row?.at ? [row.at.getTime()] : []));
  return times.length > 0 ? new Date(Math.min(...times)) : null;
}

const overdueSince = (now: Date): Date => new Date(now.getTime() - OVERDUE_MS);
const startedSince = (now: Date): Date => new Date(now.getTime() - IN_FLIGHT_MS);

const nextTrigger = (now: Date): Earliest =>
  db
    .select({ at: min(athenaTrigger.nextRunAt) })
    .from(athenaTrigger)
    .innerJoin(athenaAssignment, eq(athenaTrigger.assignmentId, athenaAssignment.id))
    .where(
      and(
        eq(athenaTrigger.type, 'scheduled'),
        eq(athenaTrigger.enabled, true),
        eq(athenaAssignment.status, 'active'),
        gt(athenaTrigger.nextRunAt, overdueSince(now)),
      ),
    );

const nextDispatch = (now: Date): Earliest =>
  db
    .select({ at: min(agentSessionDispatch.availableAt) })
    .from(agentSessionDispatch)
    .where(
      and(
        eq(agentSessionDispatch.status, 'pending'),
        gt(agentSessionDispatch.availableAt, overdueSince(now)),
      ),
    );

const nextQueuedMail = (now: Date): Earliest =>
  db
    .select({ at: min(athenaMailOutbox.availableAt) })
    .from(athenaMailOutbox)
    .where(
      and(
        eq(athenaMailOutbox.status, 'queued'),
        gt(athenaMailOutbox.availableAt, overdueSince(now)),
      ),
    );

/** Inbound mail still being worked on is due again straight away. */
async function inboundMailInFlight(now: Date): Earliest {
  const rows = await db
    .select({ id: athenaInboundMessage.id })
    .from(athenaInboundMessage)
    .where(
      and(
        inArray(athenaInboundMessage.processingStatus, [
          'hydrating',
          'pending',
          'answering',
          'running',
        ]),
        gt(athenaInboundMessage.createdAt, startedSince(now)),
      ),
    )
    .limit(1);
  return [{ at: rows.length > 0 ? now : null }];
}

/** Work handed to a paired machine is polled until its result has been acknowledged. */
async function nextDelegation(now: Date): Earliest {
  const rows = await db
    .select({ at: agentDelegation.nextPollAt })
    .from(agentDelegation)
    .where(
      and(
        or(
          inArray(agentDelegation.status, ['prepared', 'submitted']),
          and(
            isNotNull(agentDelegation.terminalOutcome),
            isNull(agentDelegation.resultAcknowledgedAt),
          ),
        ),
        gt(agentDelegation.createdAt, startedSince(now)),
      ),
    );
  if (rows.length === 0) return [{ at: null }];
  return [{ at: new Date(Math.min(...rows.map((row) => (row.at ?? now).getTime()))) }];
}

const nextCheckIn = (now: Date): Earliest =>
  db
    .select({ at: min(dayCheckIn.scheduledAt) })
    .from(dayCheckIn)
    .where(and(isNull(dayCheckIn.firedAt), gt(dayCheckIn.scheduledAt, overdueSince(now))));

const nextDeadline = (now: Date): Earliest =>
  db
    .select({ at: min(agentElicitation.expiresAt) })
    .from(agentElicitation)
    .where(
      and(
        eq(agentElicitation.status, 'pending'),
        gt(agentElicitation.expiresAt, overdueSince(now)),
      ),
    );

/** Context handed to agent work is deleted soon after an idle claim on that work lapses. */
async function nextClaimLapse(now: Date): Earliest {
  const [row] = await db
    .select({ at: min(workClaim.lastActivityAt) })
    .from(sessionContextItem)
    .innerJoin(workClaim, eq(workClaim.id, sessionContextItem.claimId))
    .where(
      and(
        isNull(workClaim.releasedAt),
        gt(workClaim.lastActivityAt, new Date(overdueSince(now).getTime() - CLAIM_IDLE_MS)),
      ),
    );
  return [{ at: row?.at ? new Date(row.at.getTime() + CLAIM_IDLE_MS + 1) : null }];
}

/** The next time each timed sweep has work, keyed by the last segment of its route. */
export const NEXT_DUE: Readonly<Record<string, (now: Date) => Promise<Date | null>>> = {
  'athena-triggers': (now) =>
    soonest([
      nextTrigger(now),
      nextDispatch(now),
      nextQueuedMail(now),
      inboundMailInFlight(now),
      nextDelegation(now),
    ]),
  'athena-dispatch': (now) =>
    soonest([nextDispatch(now), nextQueuedMail(now), inboundMailInFlight(now)]),
  'day-cadence': (now) => soonest([nextCheckIn(now)]),
  'elicitation-deadlines': (now) => soonest([nextDeadline(now), nextClaimLapse(now)]),
  'daily-digests': (now) => nextDigestAt(now),
};
