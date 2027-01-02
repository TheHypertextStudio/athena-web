/**
 * `time/commands/records` — direct record reads, metadata edits, historical interval additions,
 * manual interval repairs, and record removal for `time/commands`.
 *
 * Depends on {@link ./shared} plus `time/access` and `time/task-anchor`.
 */
import { db, timeInterval, timeRecord } from '@docket/db';
import type {
  TimeIntervalCreate,
  TimeIntervalRepair,
  TimeRecordUpdate,
} from '../../contracts/time';
import { and, eq, isNull } from 'drizzle-orm';

import { ConflictError, NotFoundError } from '../../error';
import { assertOwnedTimeCategory, resolveTimeHubId } from '../access';
import { anchorExistingRecord } from '../task-anchor';
import {
  assertMutableRecord,
  getOwnedRecord,
  refreshRecordEnvelope,
  toTimeRecordOut,
  type TimeRecordInput,
  type TimeRecordRow,
  type TimeTx,
} from './shared';
import { announceActiveWorkChanged } from '../../mcp/active-work-notify';

type TimeIntervalRow = typeof timeInterval.$inferSelect;

interface RepairIntervalTxParams {
  readonly recordId: string;
  readonly intervalId: string;
  readonly hubId: string;
  readonly interval: TimeIntervalRow;
  readonly input: TimeIntervalRepair;
  readonly now: Date;
}

/**
 * Read one Time Record the caller owns.
 *
 * @param userId - The caller, whose Hub bounds what is visible.
 * @param id - The record to read.
 * @returns The hydrated record.
 * @throws {NotFoundError} When no such record exists under the caller's Hub.
 */
export async function getTimeRecord(userId: string, id: string): Promise<TimeRecordInput> {
  const hubId = await resolveTimeHubId(userId);
  return toTimeRecordOut(await getOwnedRecord(id, hubId), userId);
}

/**
 * Edit only the semantic, user-controlled fields of a record.
 *
 * Naming an unanchored record anchors it to a new task in the same transaction so the session
 * begins contributing to rollups immediately rather than remaining a bare label.
 *
 * @param userId - The caller, whose Hub bounds ownership.
 * @param id - Target time record id.
 * @param input - Partial update payload (`title`, `outcomeNote`, `categoryId`).
 * @returns The hydrated updated time record.
 * @throws {NotFoundError} When no matching record exists under the caller's Hub.
 */
export async function updateTimeRecord(
  userId: string,
  id: string,
  input: TimeRecordUpdate,
): Promise<TimeRecordInput> {
  const hubId = await resolveTimeHubId(userId);
  const record = await getOwnedRecord(id, hubId);
  if (input.categoryId !== undefined) await assertOwnedTimeCategory(input.categoryId, hubId);
  const anchoring = !record.taskId && input.title !== undefined;
  const updated = await db.transaction(async (tx) => {
    if (anchoring) {
      await anchorExistingRecord(tx, userId, id, input.title ?? '', undefined);
    }
    const [row] = await tx
      .update(timeRecord)
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.outcomeNote !== undefined ? { outcomeNote: input.outcomeNote } : {}),
        ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
      })
      .where(and(eq(timeRecord.id, id), eq(timeRecord.hubId, hubId)))
      .returning();
    return row;
  });
  /* v8 ignore next -- @preserve defensive: insert/update always returns a row */
  if (!updated) throw new NotFoundError('Time record not found');
  if (updated.status === 'open' || updated.status === 'paused') {
    await announceActiveWorkChanged(userId);
  }
  return toTimeRecordOut(updated, userId);
}

/**
 * Add one explicitly manual or reconstructed exact interval to a mutable record.
 *
 * @param userId - The caller, whose Hub bounds ownership.
 * @param id - Target time record id.
 * @param input - Exact bounds and interval source.
 * @returns The hydrated time record with refreshed envelope bounds.
 * @throws {NotFoundError} When no matching record exists under the caller's Hub.
 * @throws {ConflictError} When the record is submitted or superseded.
 */
export async function addHistoricalInterval(
  userId: string,
  id: string,
  input: TimeIntervalCreate,
): Promise<TimeRecordInput> {
  const hubId = await resolveTimeHubId(userId);
  const record = await getOwnedRecord(id, hubId);
  assertMutableRecord(record);
  const now = new Date();
  await db.insert(timeInterval).values({
    timeRecordId: id,
    hubId,
    taskId: record.taskId,
    actorKind: 'human',
    userId,
    mode: 'human_active',
    source: input.source,
    startedAt: new Date(input.startsAt),
    endedAt: new Date(input.endsAt),
    closedAt: now,
  });
  await refreshRecordEnvelope(id, now);
  const [updated] = await db
    .update(timeRecord)
    .set({ status: record.status === 'open' ? 'open' : 'closed' })
    .where(eq(timeRecord.id, id))
    .returning();
  /* v8 ignore next -- @preserve defensive: insert/update always returns a row */
  if (!updated) throw new NotFoundError('Time record not found');
  return toTimeRecordOut(updated, userId, now);
}

async function loadRepairableInterval(
  recordId: string,
  intervalId: string,
  hubId: string,
): Promise<TimeIntervalRow> {
  const rows = await db
    .select()
    .from(timeInterval)
    .where(
      and(
        eq(timeInterval.id, intervalId),
        eq(timeInterval.timeRecordId, recordId),
        eq(timeInterval.hubId, hubId),
        isNull(timeInterval.supersededById),
      ),
    )
    .limit(1);
  const interval = rows[0];
  if (!interval) throw new NotFoundError('Time interval not found');
  if (
    interval.actorKind !== 'human' ||
    interval.endedAt === null ||
    (interval.source !== 'manual_entry' && interval.source !== 'reconstructed_entry')
  ) {
    throw new ConflictError('Only completed manual time can be repaired', 'time_entry_locked');
  }
  return interval;
}

async function replaceRepairIntervalTx(
  tx: TimeTx,
  params: RepairIntervalTxParams,
): Promise<TimeRecordRow | undefined> {
  const { hubId, input, interval, intervalId, now, recordId } = params;
  const [replacement] = await tx
    .insert(timeInterval)
    .values({
      timeRecordId: recordId,
      hubId,
      taskId: interval.taskId,
      actorKind: interval.actorKind,
      userId: interval.userId,
      agentExecutionId: interval.agentExecutionId,
      mode: interval.mode,
      source: interval.source,
      startedAt: new Date(input.startsAt),
      endedAt: new Date(input.endsAt),
      closedAt: now,
    })
    .returning();
  /* v8 ignore next -- @preserve interval insert always returns its row */
  if (!replacement) throw new NotFoundError('Time interval not found');
  await tx
    .update(timeInterval)
    .set({ supersededById: replacement.id })
    .where(eq(timeInterval.id, intervalId));
  await refreshRecordEnvelope(recordId, now, tx);
  const [row] = await tx
    .update(timeRecord)
    .set({ status: 'closed', closedAt: now })
    .where(and(eq(timeRecord.id, recordId), eq(timeRecord.hubId, hubId)))
    .returning();
  return row;
}

/**
 * Replace one closed manual interval while retaining the original timing fact for audit history.
 *
 * @param userId - The caller, whose Hub bounds ownership.
 * @param recordId - Parent time record id.
 * @param intervalId - Target interval id to supersede.
 * @param input - Replacement bounds.
 * @returns The hydrated time record after repair.
 * @throws {NotFoundError} When the record or active interval does not exist under the Hub.
 * @throws {ConflictError} When the record or interval is not completed manual/reconstructed time.
 */
export async function repairHistoricalInterval(
  userId: string,
  recordId: string,
  intervalId: string,
  input: TimeIntervalRepair,
): Promise<TimeRecordInput> {
  const hubId = await resolveTimeHubId(userId);
  const record = await getOwnedRecord(recordId, hubId);
  if (
    record.status !== 'closed' ||
    (record.captureSource !== 'manual' && record.captureSource !== 'reconstructed')
  ) {
    throw new ConflictError('Only closed manual time can be repaired', 'time_entry_locked');
  }
  const interval = await loadRepairableInterval(recordId, intervalId, hubId);
  const now = new Date();
  const updated = await db.transaction((tx) =>
    replaceRepairIntervalTx(tx, { recordId, intervalId, hubId, interval, input, now }),
  );
  /* v8 ignore next -- @preserve update follows a successful owned-record read */
  if (!updated) throw new NotFoundError('Time record not found');
  return toTimeRecordOut(updated, userId, now);
}

/**
 * Remove an unsubmitted manual record from personal reflection without erasing its audit row.
 *
 * @param userId - The caller, whose Hub bounds ownership.
 * @param id - Target time record id.
 * @returns The hydrated superseded time record.
 * @throws {NotFoundError} When no matching record exists under the caller's Hub.
 * @throws {ConflictError} When the record is not closed manual/reconstructed time.
 */
export async function removeTimeRecord(userId: string, id: string): Promise<TimeRecordInput> {
  const hubId = await resolveTimeHubId(userId);
  const record = await getOwnedRecord(id, hubId);
  if (
    record.status !== 'closed' ||
    (record.captureSource !== 'manual' && record.captureSource !== 'reconstructed')
  ) {
    throw new ConflictError('Only closed manual time can be removed', 'time_entry_locked');
  }
  const now = new Date();
  const [updated] = await db
    .update(timeRecord)
    .set({ status: 'superseded', closedAt: now })
    .where(and(eq(timeRecord.id, id), eq(timeRecord.hubId, hubId)))
    .returning();
  /* v8 ignore next -- @preserve update follows a successful owned-record read */
  if (!updated) throw new NotFoundError('Time record not found');
  return toTimeRecordOut(updated, userId, now);
}
