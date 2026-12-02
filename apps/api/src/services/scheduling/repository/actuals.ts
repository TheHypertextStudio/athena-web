/**
 * `@docket/api` — Time Ledger actuals indexing for the scheduling duration model.
 *
 * Reads closed and submitted `time_record` intervals and joins tracked tasks back to shaped
 * calendar items so the planner can estimate session durations per task and per work shape.
 * Imports leaf helpers from `./shared`.
 */
import type { Database } from '@docket/db';
import { calendarItem, calendarItemTaskLink, timeInterval, timeRecord } from '@docket/db';
import type { WorkShape } from '@docket/planning/scheduling-contract';
import { and, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';

import type { ActualsIndex } from '../duration-model';
import { asWorkShape } from './shared';

/** Raw interval row joined from `time_record` and `time_interval`. */
interface TimeIntervalRow {
  readonly recordId: string;
  readonly taskId: string | null;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
}

/** Per-record summed duration and owning task id. */
interface RecordDuration {
  readonly taskId: string;
  minutes: number;
}

/** Map each tracked task to the work shape it has most recently been blocked as. */
async function loadShapeByTask(
  db: Database,
  taskIds: readonly string[],
): Promise<Map<string, WorkShape>> {
  const out = new Map<string, WorkShape>();
  if (taskIds.length === 0) return out;
  const rows = await db
    .select({
      taskId: calendarItemTaskLink.taskId,
      shape: calendarItem.workShape,
      createdAt: calendarItem.createdAt,
    })
    .from(calendarItemTaskLink)
    .innerJoin(calendarItem, eq(calendarItem.id, calendarItemTaskLink.calendarItemId))
    .where(
      and(isNotNull(calendarItem.workShape), inArray(calendarItemTaskLink.taskId, [...taskIds])),
    )
    .orderBy(sql`${calendarItem.createdAt} desc`);
  for (const row of rows) {
    const shape = asWorkShape(row.shape);
    if (shape === null) continue;
    if (!out.has(row.taskId)) out.set(row.taskId, shape);
  }
  return out;
}

/** Sum closed interval durations per `time_record`, dropping zero-minute or unanchored rows. */
function aggregateRecordMinutes(rows: readonly TimeIntervalRow[]): Map<string, RecordDuration> {
  const perRecord = new Map<string, RecordDuration>();
  for (const row of rows) {
    /* v8 ignore next -- @preserve defensive: the query above filters isNotNull(timeInterval.endedAt) */
    if (row.endedAt === null) continue;
    // The query is already restricted to terminal records, and `time_record_closed_requires_anchor`
    // makes a terminal record without a task impossible. This states that invariant to the type
    // system rather than asserting past it.
    /* v8 ignore next -- @preserve defensive: a closed record always carries an anchor */
    if (row.taskId === null) continue;
    const minutes = Math.round((row.endedAt.getTime() - row.startedAt.getTime()) / 60_000);
    if (minutes <= 0) continue;
    const existing = perRecord.get(row.recordId);
    if (existing) existing.minutes += minutes;
    else perRecord.set(row.recordId, { taskId: row.taskId, minutes });
  }
  return perRecord;
}

/** Group per-record durations by task id. */
function groupDurationsByTask(
  perRecord: ReadonlyMap<string, RecordDuration>,
): Map<string, { minutes: number[] }> {
  const byTaskId = new Map<string, { minutes: number[] }>();
  for (const { taskId, minutes } of perRecord.values()) {
    const bucket = byTaskId.get(taskId);
    if (bucket) bucket.minutes.push(minutes);
    else byTaskId.set(taskId, { minutes: [minutes] });
  }
  return byTaskId;
}

/** Aggregate per-task sample lists into per-shape sample lists using each task's latest shape. */
function groupDurationsByShape(
  byTaskId: ReadonlyMap<string, { minutes: number[] }>,
  shapeByTask: ReadonlyMap<string, WorkShape>,
): Map<WorkShape, { minutes: number[] }> {
  const byShape = new Map<WorkShape, { minutes: number[] }>();
  for (const [taskId, samples] of byTaskId) {
    const shape = shapeByTask.get(taskId);
    if (shape === undefined) continue;
    const bucket = byShape.get(shape);
    if (bucket) bucket.minutes.push(...samples.minutes);
    else byShape.set(shape, { minutes: [...samples.minutes] });
  }
  return byShape;
}

/**
 * Read what the Time Ledger measured, indexed the way the duration model wants it.
 *
 * @remarks
 * A "session" is one `time_record` — the person's own semantic unit of work — and its length is
 * the sum of its intervals. Records that are still open contribute nothing: an unfinished
 * session has no length yet, and counting one would systematically under-estimate every
 * estimate that used it.
 *
 * The by-shape index is built by joining a record's task back to any calendar block that carried
 * a work shape, which is what lets "how long does a filming session actually take" be answerable
 * even for a commitment that has never been tracked under its own task.
 *
 * @param db - The database client.
 * @param hubId - The owning Hub.
 * @param since - Only consider records that started at or after this instant.
 * @returns the measured index.
 */
export async function loadActuals(db: Database, hubId: string, since: Date): Promise<ActualsIndex> {
  const rows = await db
    .select({
      recordId: timeRecord.id,
      taskId: timeRecord.taskId,
      startedAt: timeInterval.startedAt,
      endedAt: timeInterval.endedAt,
    })
    .from(timeRecord)
    .innerJoin(timeInterval, eq(timeInterval.timeRecordId, timeRecord.id))
    .where(
      and(
        eq(timeRecord.hubId, hubId),
        inArray(timeRecord.status, ['closed', 'submitted']),
        gte(timeRecord.createdAt, since),
        isNotNull(timeInterval.endedAt),
      ),
    );

  const perRecord = aggregateRecordMinutes(rows);
  const byTaskId = groupDurationsByTask(perRecord);
  const shapeByTask = await loadShapeByTask(db, [...byTaskId.keys()]);
  const byShape = groupDurationsByShape(byTaskId, shapeByTask);

  return { byTaskId, byShape };
}
