/**
 * `time/commands/shared` — shared types, record-ownership primitives, envelope sync, and timer event
 * announcements used across the `time/commands` submodules.
 *
 * This leaf module contains no dependencies on sibling `time/commands/*` modules so the command
 * graph remains strictly acyclic.
 */
import { db, timeInterval, timeRecord } from '@docket/db';
import type { TimeRecordCreate, TimeRecordOut } from '../../contracts/time';
import { and, eq, isNull } from 'drizzle-orm';
import type { z } from 'zod';

import { ConflictError, NotFoundError } from '../../error';
import { deferAfterResponse } from '../../lib/after-response';
import { finishTaskTimerStart, prepareTaskTimerStart } from '../../lib/task-state';
import { emitTimerEvent } from '../../routes/event-emit';
import { reconcileSlackFocus } from '../../services/slack/focus-sync';
import { hydrateTimeRecords, type toTimeCategoryOut } from '../read-models';
import { resolveTargetOrganization, type resolveTaskAnchor } from '../task-anchor';

/** Persisted `time_record` table row. */
export type TimeRecordRow = typeof timeRecord.$inferSelect;

/** Serialized output input shape accepted by `TimeRecordOut`. */
export type TimeRecordInput = z.input<typeof TimeRecordOut>;

/** Input payload shape accepted by `createTimeRecord`. */
export type TimeRecordCreateInput = z.input<typeof TimeRecordCreate>;

/** Serialized category shape returned by `toTimeCategoryOut`. */
export type TimeCategoryInput = ReturnType<typeof toTimeCategoryOut>;

/** Drizzle transaction handle passed into transactional command helpers. */
export type TimeTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Database executor accepting either the root pool or an active transaction. */
export type TimeDbExecutor = typeof db | TimeTx;

/** Resolved task anchor returned by `resolveTaskAnchor`. */
export type TaskAnchor = Awaited<ReturnType<typeof resolveTaskAnchor>>;

/** Prepared task-status transition state captured inside a timer start transaction. */
export type TaskTimerStartState = Awaited<ReturnType<typeof prepareTaskTimerStart>>;

/** Lifecycle event kinds emitted when a human timer transitions state. */
export type TimerEventKind =
  'timer_started' | 'timer_paused' | 'timer_resumed' | 'timer_switched' | 'timer_stopped';

/** Context options required to announce a timer lifecycle transition. */
export interface AnnounceTimerOptions {
  /** Tracking user id. */
  readonly userId: string;
  /** Defaults to the record's own workspace, or the caller's personal one when unanchored. */
  readonly organizationId?: string;
  /** Workspace actor id when anchored, or `null` when unanchored or implicit. */
  readonly actorId: string | null;
  /** Timestamp when the lifecycle transition occurred. */
  readonly occurredAt: Date;
  /** Previously active time record id when a switch closed another timer. */
  readonly previousTimeRecordId?: string | null;
}

/** Label used in event feeds for an unanchored session before the person names it. */
export const UNNAMED_SESSION_LABEL = 'Untitled session';

/**
 * Load a record under its Hub boundary or hide it as not found.
 *
 * @param id - Target time record id.
 * @param hubId - Caller's personal Hub id.
 * @returns The owned `time_record` row.
 * @throws {NotFoundError} When no matching record exists under the caller's Hub.
 */
export async function getOwnedRecord(id: string, hubId: string): Promise<TimeRecordRow> {
  const rows = await db
    .select()
    .from(timeRecord)
    .where(and(eq(timeRecord.id, id), eq(timeRecord.hubId, hubId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new NotFoundError('Time record not found');
  return row;
}

/**
 * Guard against mutating a record that has already been submitted or superseded.
 *
 * @param record - Record to inspect.
 * @throws {ConflictError} When the record status is `submitted` or `superseded`.
 */
export function assertMutableRecord(record: TimeRecordRow): void {
  if (record.status === 'submitted' || record.status === 'superseded') {
    throw new ConflictError('This time record can no longer be changed', 'time_entry_locked');
  }
}

/**
 * Hydrate one record through the shared read model, applying the current user's context policy.
 *
 * @param record - Persisted time record row.
 * @param userId - Caller user id.
 * @param now - Reference timestamp for open-interval duration calculation.
 * @returns Hydrated `TimeRecordOut` input object.
 * @throws {NotFoundError} Defensive guard if hydration yields no entry.
 */
export async function toTimeRecordOut(
  record: TimeRecordRow,
  userId: string,
  now = new Date(),
): Promise<TimeRecordInput> {
  const [hydrated] = await hydrateTimeRecords([record], userId, now);
  // `hydrateTimeRecords` maps its input array 1:1 to its output array; passing exactly one record
  // always yields exactly one hydrated record back.
  /* v8 ignore next -- @preserve defensive: hydrateTimeRecords always returns one row per input */
  if (!hydrated) throw new NotFoundError('Time record not found');
  return hydrated;
}

/**
 * Refresh a record's envelope (`startedAt` / `endedAt`) from its non-superseded exact intervals.
 *
 * @param recordId - Time record id whose bounds should be recomputed.
 * @param now - Fallback end timestamp for any still-open interval.
 * @param executor - Database pool or active transaction handle.
 */
export async function refreshRecordEnvelope(
  recordId: string,
  now: Date,
  // Defaults to the pool, but a caller already inside a transaction MUST pass its handle: an outer
  // read cannot see that transaction's own interval writes, so the envelope would be computed from
  // the pre-transaction rows.
  executor: TimeDbExecutor = db,
): Promise<void> {
  const intervals = await executor
    .select()
    .from(timeInterval)
    .where(and(eq(timeInterval.timeRecordId, recordId), isNull(timeInterval.supersededById)));
  // Every call site runs immediately after mutating this record's intervals (adding, closing, or
  // reopening one), so a non-superseded interval always exists by the time this query runs.
  /* v8 ignore next -- @preserve defensive: caller always leaves at least one live interval */
  if (intervals.length === 0) return;
  const starts = intervals.map((interval) => interval.startedAt.getTime());
  const ends = intervals.map((interval) => (interval.endedAt ?? now).getTime());
  await executor
    .update(timeRecord)
    .set({ startedAt: new Date(Math.min(...starts)), endedAt: new Date(Math.max(...ends)) })
    .where(eq(timeRecord.id, recordId));
}

/**
 * Prepare a task-status transition inside the timer transaction for an existing, actor-backed task.
 *
 * @param tx - Active database transaction.
 * @param anchor - Resolved task anchor, or `null` when unanchored.
 * @returns Prepared state to finalize after commit, or `null` when no transition applies.
 */
export async function prepareAnchorTimerStart(
  tx: TimeTx,
  anchor: TaskAnchor,
): Promise<TaskTimerStartState | null> {
  if (!anchor || anchor.created || !anchor.actorId) return null;
  return prepareTaskTimerStart(tx, {
    organizationId: anchor.organizationId,
    taskId: anchor.taskId,
    actorId: anchor.actorId,
  });
}

/**
 * Finalize a prepared task-status transition after its ledger transaction commits.
 *
 * @param anchor - Resolved task anchor, or `null`.
 * @param state - State returned by {@link prepareAnchorTimerStart}.
 */
export async function finishAnchorTimerStart(
  anchor: TaskAnchor,
  state: TaskTimerStartState | null,
): Promise<void> {
  if (!state || !anchor?.actorId) return;
  await finishTaskTimerStart({ actorId: anchor.actorId }, state);
}

/**
 * Announce one timer transition on the shared event bus.
 *
 * Emission runs after the write and outside its transaction so a bus hiccup never rolls back
 * tracked time. Reported `elapsedMs` is human effort rather than wall-clock span.
 *
 * @param kind - Lifecycle event type.
 * @param record - Hydrated time record after the write.
 * @param options - Attribution and timing options for the event.
 */
export async function announceTimer(
  kind: TimerEventKind,
  record: TimeRecordInput,
  options: AnnounceTimerOptions,
): Promise<void> {
  const label = record.title.trim() || UNNAMED_SESSION_LABEL;
  const organizationId =
    options.organizationId ??
    record.organizationId ??
    (await resolveTargetOrganization(db, options.userId, undefined));
  await emitTimerEvent({
    organizationId,
    kind,
    userId: options.userId,
    actorId: options.actorId,
    occurredAt: options.occurredAt,
    // No subject means no `tracked`; `emitTimerEvent` then makes the record itself the subject
    // rather than the task, which is exactly what an unnamed session is about.
    ...(record.taskId
      ? { tracked: { type: 'task' as const, id: record.taskId, title: label } }
      : {}),
    timeRecordId: record.id,
    previousTimeRecordId: options.previousTimeRecordId ?? null,
    elapsedMs: record.measures.humanEffortMs,
    trackedLabel: label,
  });
  // Every timer change passes through here, so this is where Slack status follows it.
  deferAfterResponse('slack-focus-status', () => reconcileSlackFocus(options.userId));
}
