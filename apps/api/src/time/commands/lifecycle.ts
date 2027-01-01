/**
 * `time/commands/lifecycle` — human timer state transitions (`startTimeRecord`, `pauseTimeRecord`,
 * and `stopTimeRecord`) for `time/commands`.
 *
 * Depends on {@link ./shared} and {@link ./segments}, plus `time/access`, `time/task-anchor`, and
 * `time/timer-join`.
 */
import { db, timeInterval, timeRecord } from '@docket/db';
import type { TimeRecordStop } from '../../contracts/time';
import { and, eq, isNull } from 'drizzle-orm';

import { ConflictError, NotFoundError } from '../../error';
import { resolveTimeHubId } from '../access';
import {
  anchorExistingRecord,
  readTaskAnchor,
  requireTrackingName,
  resolveTaskAnchor,
} from '../task-anchor';
import { shouldJoinSegment } from '../timer-join';
import {
  closeOpenHumanSegments,
  hasActiveHumanInterval,
  latestSegmentForRecord,
  resumeJoinedSegment,
} from './segments';
import {
  announceTimer,
  assertMutableRecord,
  finishAnchorTimerStart,
  getOwnedRecord,
  prepareAnchorTimerStart,
  refreshRecordEnvelope,
  toTimeRecordOut,
  type TaskAnchor,
  type TaskTimerStartState,
  type TimeRecordInput,
  type TimeRecordRow,
  type TimeTx,
} from './shared';

interface StartRecordTxParams {
  readonly id: string;
  readonly hubId: string;
  readonly userId: string;
  readonly record: TimeRecordRow;
  readonly anchor: TaskAnchor;
  readonly now: Date;
}

interface StartRecordOutcome {
  readonly record: TimeRecordRow;
  readonly switchedFrom: string[];
  readonly taskTimerStart: TaskTimerStartState | null;
}

interface StopRecordTxParams {
  readonly id: string;
  readonly userId: string;
  readonly record: TimeRecordRow;
  readonly title: string | undefined;
  readonly now: Date;
}

async function executeStartRecordTx(
  tx: TimeTx,
  params: StartRecordTxParams,
): Promise<StartRecordOutcome> {
  const { anchor, hubId, id, now, record, userId } = params;
  const taskTimerStart = await prepareAnchorTimerStart(tx, anchor);
  const switchedFrom = await closeOpenHumanSegments(tx, hubId, userId, now);
  await tx.insert(timeInterval).values({
    timeRecordId: id,
    hubId,
    taskId: record.taskId,
    actorKind: 'human',
    userId,
    mode: 'human_active',
    source: 'user_timer',
    startedAt: now,
  });
  const [resumed] = await tx
    .update(timeRecord)
    .set({
      status: 'open',
      // The column is nullable at the type level, but every insert in `create.ts` always sets
      // it and no update ever clears it, so a record reachable here always already has one.
      /* v8 ignore next -- @preserve defensive: startedAt is always set once a record exists */
      startedAt: record.startedAt ?? now,
      endedAt: null,
      closedAt: null,
    })
    .where(eq(timeRecord.id, id))
    .returning();
  // `id` was already confirmed to exist under this Hub by `getOwnedRecord`, and no route deletes
  // a time record.
  /* v8 ignore next -- @preserve defensive: insert/update always returns a row */
  if (!resumed) throw new NotFoundError('Time record not found');
  return { record: resumed, switchedFrom, taskTimerStart };
}

/**
 * Start or resume a paused record, atomically switching away from any other user tracker.
 *
 * Applies the sub-minute continuation rule before the closed-record guard so a session stopped
 * moments earlier reopens its segment rather than fragmenting history.
 *
 * @param userId - The tracking user.
 * @param id - Target time record id.
 * @returns The hydrated active time record.
 * @throws {NotFoundError} When the record does not exist under the caller's Hub.
 * @throws {ConflictError} When the record is submitted, superseded, or closed past the join window.
 */
export async function startTimeRecord(userId: string, id: string): Promise<TimeRecordInput> {
  const hubId = await resolveTimeHubId(userId);
  const record = await getOwnedRecord(id, hubId);
  assertMutableRecord(record);
  // A personal duration fact survives a revoked grant, but starting new work on the linked task
  // does not. Check before looking for a join candidate or closing another active timer.
  const anchor = record.taskId ? await resolveTaskAnchor(userId, { taskId: record.taskId }) : null;
  const now = new Date();
  if (await hasActiveHumanInterval(id, userId)) {
    return toTimeRecordOut(record, userId, now);
  }
  // Checked BEFORE the closed-record guard deliberately: a session stopped forty seconds ago and
  // restarted is the interruption the continuation rule exists for.
  const candidate = await latestSegmentForRecord(id);
  if (candidate && shouldJoinSegment(candidate, record.taskId, now)) {
    const joined = await resumeJoinedSegment({ userId, hubId, candidate, now, anchor });
    if (joined) return joined;
  }
  if (record.status === 'closed') {
    throw new ConflictError('Closed time records cannot be resumed', 'time_entry_closed');
  }
  const outcome = await db.transaction((tx) =>
    executeStartRecordTx(tx, { id, hubId, userId, record, anchor, now }),
  );
  await finishAnchorTimerStart(anchor, outcome.taskTimerStart);
  const hydrated = await toTimeRecordOut(outcome.record, userId, now);
  const previous = outcome.switchedFrom.find((entry) => entry !== id) ?? null;
  await announceTimer(previous ? 'timer_switched' : 'timer_resumed', hydrated, {
    userId,
    actorId: null,
    occurredAt: now,
    previousTimeRecordId: previous,
  });
  return hydrated;
}

/**
 * Close the caller's active human interval while keeping the record resumable.
 *
 * @param userId - The tracking user.
 * @param id - Target time record id.
 * @returns The hydrated paused time record.
 * @throws {NotFoundError} When the record does not exist under the caller's Hub.
 * @throws {ConflictError} When the record has no active human interval for this user.
 */
export async function pauseTimeRecord(userId: string, id: string): Promise<TimeRecordInput> {
  const hubId = await resolveTimeHubId(userId);
  await getOwnedRecord(id, hubId);
  const now = new Date();
  const closed = await db
    .update(timeInterval)
    .set({ endedAt: now, closedAt: now })
    .where(
      and(
        eq(timeInterval.timeRecordId, id),
        eq(timeInterval.userId, userId),
        eq(timeInterval.mode, 'human_active'),
        isNull(timeInterval.endedAt),
      ),
    )
    .returning();
  if (!closed[0])
    throw new ConflictError('Time record is not actively tracking', 'time_entry_closed');
  const [updated] = await db
    .update(timeRecord)
    .set({ status: 'paused' })
    .where(eq(timeRecord.id, id))
    .returning();
  /* v8 ignore next -- @preserve defensive: insert/update always returns a row */
  if (!updated) throw new NotFoundError('Time record not found');
  await refreshRecordEnvelope(id, now);
  const hydrated = await toTimeRecordOut(updated, userId, now);
  await announceTimer('timer_paused', hydrated, { userId, actorId: null, occurredAt: now });
  return hydrated;
}

async function validateStopSubject(record: TimeRecordRow, input: TimeRecordStop): Promise<void> {
  if (record.taskId) {
    const existing = await readTaskAnchor(record.taskId);
    requireTrackingName(record.title, 'title');
    requireTrackingName(existing?.title, 'title');
    return;
  }
  requireTrackingName(input.title, 'title');
}

async function executeStopRecordTx(
  tx: TimeTx,
  params: StopRecordTxParams,
): Promise<TimeRecordRow | undefined> {
  const { id, now, record, title, userId } = params;
  if (!record.taskId) {
    await anchorExistingRecord(tx, userId, id, title ?? '', undefined);
  }
  await tx
    .update(timeInterval)
    .set({ endedAt: now, closedAt: now })
    .where(
      and(
        eq(timeInterval.timeRecordId, id),
        eq(timeInterval.userId, userId),
        eq(timeInterval.mode, 'human_active'),
        isNull(timeInterval.endedAt),
      ),
    );
  await refreshRecordEnvelope(id, now, tx);
  const [closed] = await tx
    .update(timeRecord)
    .set({ status: 'closed', closedAt: now, endedAt: now })
    .where(eq(timeRecord.id, id))
    .returning();
  return closed;
}

/**
 * Stop the caller's record and close its human tracker.
 *
 * Unanchored records must supply `input.title` so they anchor to a task in the same transaction
 * before closing; already-anchored records ignore `input.title`.
 *
 * @param userId - The tracking user.
 * @param id - Target time record id.
 * @param input - Optional stop payload supplying a subject title for unanchored sessions.
 * @returns The hydrated closed time record.
 * @throws {NotFoundError} When the record does not exist under the caller's Hub.
 * @throws {ConflictError} When the record is already submitted or superseded.
 * @throws {ValidationError} When stopping an unanchored record without a non-empty title.
 */
export async function stopTimeRecord(
  userId: string,
  id: string,
  input: TimeRecordStop = {},
): Promise<TimeRecordInput> {
  const hubId = await resolveTimeHubId(userId);
  const record = await getOwnedRecord(id, hubId);
  assertMutableRecord(record);
  await validateStopSubject(record, input);
  const now = new Date();
  const updated = await db.transaction((tx) =>
    executeStopRecordTx(tx, { id, userId, record, title: input.title, now }),
  );
  /* v8 ignore next -- @preserve defensive: insert/update always returns a row */
  if (!updated) throw new NotFoundError('Time record not found');
  const hydrated = await toTimeRecordOut(updated, userId, now);
  await announceTimer('timer_stopped', hydrated, { userId, actorId: null, occurredAt: now });
  return hydrated;
}
