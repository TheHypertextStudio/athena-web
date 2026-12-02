/**
 * `time/commands/segments` — human interval queries, atomic timer handoff, and sub-minute segment
 * continuation for `time/commands`.
 *
 * Depends only on {@link ./shared} and sibling `time/*` leaf modules so higher-level lifecycle and
 * creation modules can compose these operations without cycles.
 */
import { db, timeInterval, timeRecord } from '@docket/db';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';

import type { JoinCandidate } from '../timer-join';
import {
  announceTimer,
  finishAnchorTimerStart,
  prepareAnchorTimerStart,
  toTimeRecordOut,
  type TaskAnchor,
  type TaskTimerStartState,
  type TimeRecordInput,
  type TimeRecordRow,
  type TimeTx,
} from './shared';

/** Parameters required to attempt reopening a recently ended human segment. */
export interface ResumeJoinedSegmentInput {
  /** Tracking user id. */
  readonly userId: string;
  /** Caller's personal Hub id. */
  readonly hubId: string;
  /** Most recent non-superseded segment eligible for sub-minute continuation. */
  readonly candidate: JoinCandidate;
  /** Current timestamp at resume/start. */
  readonly now: Date;
  /** Resolved task anchor, or `null` for an unanchored session. */
  readonly anchor: TaskAnchor;
}

interface JoinedSegmentOutcome {
  readonly record: TimeRecordRow;
  readonly switchedFrom: string[];
  readonly taskTimerStart: TaskTimerStartState | null;
}

/** A joined segment disappeared after selection, so its surrounding transaction must roll back. */
class JoinedSegmentUnavailableError extends Error {}

/**
 * Load the caller's most recent non-superseded human segment across all records in their Hub.
 *
 * @param hubId - Caller's personal Hub id.
 * @param userId - Tracking user id.
 * @returns The latest segment candidate, or `null` when none exists.
 */
export async function latestHumanSegment(
  hubId: string,
  userId: string,
): Promise<JoinCandidate | null> {
  const rows = await db
    .select({
      id: timeInterval.id,
      taskId: timeInterval.taskId,
      endedAt: timeInterval.endedAt,
      timeRecordId: timeInterval.timeRecordId,
    })
    .from(timeInterval)
    .where(
      and(
        eq(timeInterval.hubId, hubId),
        eq(timeInterval.userId, userId),
        eq(timeInterval.mode, 'human_active'),
        isNull(timeInterval.supersededById),
      ),
    )
    .orderBy(desc(timeInterval.startedAt))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Load the most recent non-superseded human segment on a single time record.
 *
 * @param recordId - Target time record id.
 * @returns The latest segment candidate, or `null` defensively.
 */
export async function latestSegmentForRecord(recordId: string): Promise<JoinCandidate | null> {
  const rows = await db
    .select({ id: timeInterval.id, taskId: timeInterval.taskId, endedAt: timeInterval.endedAt })
    .from(timeInterval)
    .where(
      and(
        eq(timeInterval.timeRecordId, recordId),
        eq(timeInterval.mode, 'human_active'),
        isNull(timeInterval.supersededById),
      ),
    )
    .orderBy(desc(timeInterval.startedAt))
    .limit(1);
  // A record's creation transaction always inserts its first `human_active` interval (see
  // `createTimeRecord`), and no route ever hard-deletes an interval — only supersedes it in place.
  // A record reachable here (past `getOwnedRecord`) therefore always has at least one row.
  /* v8 ignore next -- @preserve defensive: every owned record has at least one human_active interval */
  return rows[0] ?? null;
}

/**
 * Check whether the caller already has an open `human_active` interval on this record.
 *
 * @param recordId - Target time record id.
 * @param userId - Tracking user id.
 * @returns `true` if an open human interval exists for this user and record.
 */
export async function hasActiveHumanInterval(recordId: string, userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: timeInterval.id })
    .from(timeInterval)
    .where(
      and(
        eq(timeInterval.timeRecordId, recordId),
        eq(timeInterval.userId, userId),
        eq(timeInterval.mode, 'human_active'),
        isNull(timeInterval.endedAt),
      ),
    )
    .limit(1);
  return Boolean(rows[0]);
}

/**
 * Close every open human segment for one user inside a transaction, returning switched record ids.
 *
 * Exactly one human segment may be open per Hub, so beginning anything new hands off atomically
 * from whatever was running in the same transaction.
 *
 * @param tx - Active database transaction.
 * @param hubId - Caller's personal Hub id.
 * @param userId - Tracking user id.
 * @param now - Timestamp applied to `endedAt` and `closedAt`.
 * @returns Distinct record ids whose active human intervals were closed.
 */
export async function closeOpenHumanSegments(
  tx: TimeTx,
  hubId: string,
  userId: string,
  now: Date,
): Promise<string[]> {
  const active = await tx
    .select({ recordId: timeInterval.timeRecordId })
    .from(timeInterval)
    .where(
      and(
        eq(timeInterval.hubId, hubId),
        eq(timeInterval.userId, userId),
        eq(timeInterval.mode, 'human_active'),
        isNull(timeInterval.endedAt),
      ),
    );
  const recordIds = [...new Set(active.map((entry) => entry.recordId))];
  if (recordIds.length === 0) return [];
  await tx
    .update(timeInterval)
    .set({ endedAt: now, closedAt: now })
    .where(
      and(
        eq(timeInterval.hubId, hubId),
        eq(timeInterval.userId, userId),
        eq(timeInterval.mode, 'human_active'),
        isNull(timeInterval.endedAt),
      ),
    );
  await tx.update(timeRecord).set({ status: 'paused' }).where(inArray(timeRecord.id, recordIds));
  return recordIds;
}

async function reopenJoinedSegmentTx(
  tx: TimeTx,
  params: ResumeJoinedSegmentInput,
): Promise<JoinedSegmentOutcome> {
  const taskTimerStart = await prepareAnchorTimerStart(tx, params.anchor);
  const switchedFrom = await closeOpenHumanSegments(tx, params.hubId, params.userId, params.now);
  const reopened = await tx
    .update(timeInterval)
    .set({ endedAt: null, closedAt: null })
    .where(and(eq(timeInterval.id, params.candidate.id), isNull(timeInterval.supersededById)))
    .returning({ recordId: timeInterval.timeRecordId });
  const recordId = reopened[0]?.recordId;
  if (!recordId) throw new JoinedSegmentUnavailableError();
  const [record] = await tx
    .update(timeRecord)
    .set({ status: 'open', endedAt: null, closedAt: null })
    .where(eq(timeRecord.id, recordId))
    .returning();
  if (!record) throw new JoinedSegmentUnavailableError();
  return { record, switchedFrom, taskTimerStart };
}

/**
 * Reopen a segment that ended moments ago so a brief interruption leaves no seam.
 *
 * Returns `null` when another writer closed the window first (a concurrent start), so the caller
 * falls through to the ordinary start/create path instead of silently doing nothing.
 *
 * @param params - Segment continuation parameters.
 * @returns The reopened, hydrated time record, or `null` if the candidate became unavailable.
 */
export async function resumeJoinedSegment(
  params: ResumeJoinedSegmentInput,
): Promise<TimeRecordInput | null> {
  let outcome: JoinedSegmentOutcome;
  try {
    outcome = await db.transaction((tx) => reopenJoinedSegmentTx(tx, params));
  } catch (error) {
    if (error instanceof JoinedSegmentUnavailableError) return null;
    throw error;
  }
  await finishAnchorTimerStart(params.anchor, outcome.taskTimerStart);
  const hydrated = await toTimeRecordOut(outcome.record, params.userId, params.now);
  const previous = outcome.switchedFrom.find((id) => id !== hydrated.id) ?? null;
  await announceTimer(previous ? 'timer_switched' : 'timer_resumed', hydrated, {
    userId: params.userId,
    actorId: null,
    occurredAt: params.now,
    previousTimeRecordId: previous,
  });
  return hydrated;
}
