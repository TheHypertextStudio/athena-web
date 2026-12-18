/**
 * Retire Athena proposals nobody decided, without losing them.
 *
 * @remarks
 * Needs you lists every pending (`proposed`) action. Left alone, an Athena run that proposed a
 * comment two months ago still waits there beside the run that replaced it. Two rules keep the
 * queue current:
 *
 * - **Superseded.** For each owner and Task, the Athena session with the newest pending proposal
 *   wins. Pending proposals from that owner's older Athena sessions on the same Task become
 *   `superseded`, naming the session that replaced them.
 * - **Expired.** A proposal still pending after {@link PROPOSAL_EXPIRY_MS} becomes `expired`.
 *
 * Both states are terminal and never apply. The row, its body, and its tool input stay as session
 * history with a `retired` note, so no Athena output disappears. A session parked in
 * `awaiting_approval` with nothing left to decide is closed as `canceled`, with the reason as its
 * current step. Lattice-delegated sessions settle through their delegation reconciler instead.
 */
import { agentDelegation, agentSession, db, sessionActivity } from '@docket/db';
import { and, asc, eq, inArray, isNotNull, lt, notExists, sql } from 'drizzle-orm';

import { finishOpenSessionExecutions } from '../time/agent-execution';

/** How long a proposal may wait for a decision before it expires: 14 days. */
export const PROPOSAL_EXPIRY_MS = 14 * 24 * 60 * 60 * 1000;

/** What one retirement pass changed. */
export interface ProposalRetirementResult {
  readonly superseded: number;
  readonly expired: number;
  readonly sessionsClosed: number;
}

type RetiredReason = 'superseded' | 'expired';

const CLOSED_STEP: Readonly<Record<RetiredReason, string>> = {
  superseded: 'A newer Athena run on this task replaced these proposals',
  expired: 'These proposals expired after 14 days without a decision',
};

/** One pending proposal with the session facts the rules read. */
export interface PendingRow {
  readonly activityId: string;
  readonly sessionId: string;
  readonly ownerUserId: string | null;
  readonly taskId: string | null;
  readonly createdAt: Date;
}

/** Every pending proposal in an Athena session bound to a Task, oldest first. */
async function pendingTaskProposals(): Promise<PendingRow[]> {
  return db
    .select({
      activityId: sessionActivity.id,
      sessionId: sessionActivity.sessionId,
      ownerUserId: agentSession.ownerUserId,
      taskId: agentSession.taskId,
      createdAt: sessionActivity.createdAt,
    })
    .from(sessionActivity)
    .innerJoin(agentSession, eq(agentSession.id, sessionActivity.sessionId))
    .where(
      and(
        eq(sessionActivity.type, 'action'),
        eq(sessionActivity.approvalStatus, 'proposed'),
        eq(agentSession.executorKind, 'athena'),
        isNotNull(agentSession.taskId),
      ),
    )
    .orderBy(asc(sessionActivity.createdAt), asc(sessionActivity.id));
}

/** The newer session that replaces a superseded proposal. */
export interface Supersession {
  readonly bySessionId: string;
}

/**
 * Pending proposals that a newer Athena session on the same owner and Task replaces.
 *
 * @param rows - Pending proposals, oldest first.
 * @returns each superseded activity id with the session that replaces it.
 */
export function supersededProposals(rows: readonly PendingRow[]): Map<string, Supersession> {
  // Rows are oldest first, so the last session seen per owner and Task is the newest proposer.
  const newest = new Map<string, string>();
  for (const row of rows) {
    if (row.ownerUserId === null || row.taskId === null) continue;
    newest.set(`${row.ownerUserId}\u0000${row.taskId}`, row.sessionId);
  }
  const superseded = new Map<string, Supersession>();
  for (const row of rows) {
    if (row.ownerUserId === null || row.taskId === null) continue;
    const winner = newest.get(`${row.ownerUserId}\u0000${row.taskId}`);
    if (winner !== undefined && winner !== row.sessionId) {
      superseded.set(row.activityId, { bySessionId: winner });
    }
  }
  return superseded;
}

/** Mark still-pending proposals retired, keeping each body and adding the `retired` note. */
async function retire(
  activityIds: readonly string[],
  reason: RetiredReason,
  now: Date,
  bySessionId?: string,
): Promise<string[]> {
  if (activityIds.length === 0) return [];
  const note = { reason, at: now.toISOString(), ...(bySessionId ? { bySessionId } : {}) };
  const rows = await db
    .update(sessionActivity)
    .set({
      approvalStatus: reason,
      body: sql`${sessionActivity.body} || jsonb_build_object('retired', ${JSON.stringify(note)}::jsonb)`,
    })
    .where(
      and(
        inArray(sessionActivity.id, [...activityIds]),
        eq(sessionActivity.approvalStatus, 'proposed'),
      ),
    )
    .returning({ sessionId: sessionActivity.sessionId });
  return rows.map((row) => row.sessionId);
}

/**
 * Close sessions left in `awaiting_approval` with nothing pending, except Lattice-delegated ones,
 * which their delegation reconciler settles.
 */
async function closeEmptySessions(
  sessionIds: readonly string[],
  reason: RetiredReason,
  now: Date,
): Promise<string[]> {
  if (sessionIds.length === 0) return [];
  const pending = db
    .select({ one: sql`1` })
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.sessionId, agentSession.id),
        eq(sessionActivity.approvalStatus, 'proposed'),
      ),
    );
  const delegated = db
    .select({ one: sql`1` })
    .from(agentDelegation)
    .where(
      and(eq(agentDelegation.sessionId, agentSession.id), eq(agentDelegation.status, 'proposed')),
    );
  const closed = await db
    .update(agentSession)
    .set({
      status: 'canceled',
      currentStep: CLOSED_STEP[reason],
      currentStepAt: now,
      endedAt: now,
    })
    .where(
      and(
        inArray(agentSession.id, [...new Set(sessionIds)]),
        eq(agentSession.status, 'awaiting_approval'),
        notExists(pending),
        notExists(delegated),
      ),
    )
    .returning({ id: agentSession.id });
  return closed.map((row) => row.id);
}

/**
 * Supersede and expire undecided Athena proposals, then close sessions left with nothing to decide.
 *
 * @param now - The clock.
 * @returns how many proposals were superseded and expired, and how many sessions closed.
 */
export async function retireStaleProposals(
  now: Date = new Date(),
): Promise<ProposalRetirementResult> {
  const superseded = supersededProposals(await pendingTaskProposals());
  const byWinner = new Map<string, string[]>();
  for (const [activityId, { bySessionId }] of superseded) {
    byWinner.set(bySessionId, [...(byWinner.get(bySessionId) ?? []), activityId]);
  }
  const supersededSessions: string[] = [];
  for (const [bySessionId, activityIds] of byWinner) {
    supersededSessions.push(...(await retire(activityIds, 'superseded', now, bySessionId)));
  }

  const stale = await db
    .select({ id: sessionActivity.id })
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.type, 'action'),
        eq(sessionActivity.approvalStatus, 'proposed'),
        lt(sessionActivity.createdAt, new Date(now.getTime() - PROPOSAL_EXPIRY_MS)),
      ),
    );
  const expiredSessions = await retire(
    stale.map((row) => row.id),
    'expired',
    now,
  );

  const closed = [
    ...(await closeEmptySessions(supersededSessions, 'superseded', now)),
    ...(await closeEmptySessions(expiredSessions, 'expired', now)),
  ];
  if (closed.length > 0) await finishOpenSessionExecutions(closed);
  return {
    superseded: supersededSessions.length,
    expired: expiredSessions.length,
    sessionsClosed: closed.length,
  };
}
