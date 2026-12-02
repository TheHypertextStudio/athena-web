/**
 * `time/commands/metadata` — typed contexts, allocation splits, and Hub-owned categories for
 * `time/commands`.
 *
 * Depends on {@link ./shared}, `time/access`, and `time/read-models`. Contexts and allocations
 * remain intentionally independent so linking a reference never alters reportable credit.
 */
import { db, timeAllocation, timeCategory, timeContext } from '@docket/db';
import type {
  TimeAllocationReplace,
  TimeCategoryCreate,
  TimeContextCreate,
} from '../../contracts/time';
import { and, eq } from 'drizzle-orm';

import { NotFoundError } from '../../error';
import {
  assertOwnedTimeCategory,
  resolveTimeHubId,
  validateTimeAllocationTarget,
  validateTimeContext,
} from '../access';
import { toTimeCategoryOut } from '../read-models';
import {
  assertMutableRecord,
  getOwnedRecord,
  toTimeRecordOut,
  type TimeCategoryInput,
  type TimeRecordInput,
} from './shared';

async function insertContext(
  recordId: string,
  userId: string,
  input: TimeContextCreate,
): Promise<void> {
  const organizationId = await validateTimeContext(userId, input);
  await db.insert(timeContext).values({
    timeRecordId: recordId,
    role: input.role,
    entityKind: input.entityRef.kind,
    sourceSystem: input.entityRef.source,
    externalId: input.entityRef.externalId,
    titleSnapshot: input.entityRef.title,
    urlSnapshot: input.entityRef.url,
    docketEntityId: input.entityRef.docketEntityId,
    organizationId,
    createdByUserId: userId,
  });
}

/**
 * Attach a validated typed context to a record owned by the caller's Hub.
 *
 * Context and allocation remain intentionally separate so attaching references never changes
 * reportable rollup splits.
 *
 * @param userId - The caller, whose Hub bounds ownership.
 * @param id - Target time record id.
 * @param input - Context link payload.
 * @returns The hydrated time record including the new context.
 * @throws {NotFoundError} When no matching record exists under the caller's Hub.
 */
export async function addTimeContext(
  userId: string,
  id: string,
  input: TimeContextCreate,
): Promise<TimeRecordInput> {
  const hubId = await resolveTimeHubId(userId);
  const record = await getOwnedRecord(id, hubId);
  await insertContext(id, userId, input);
  return toTimeRecordOut(record, userId);
}

/**
 * Delete a context from a record owned by the caller's Hub.
 *
 * @param userId - The caller, whose Hub bounds ownership.
 * @param recordId - Parent time record id.
 * @param contextId - Context row id to delete.
 * @returns The hydrated time record without the deleted context.
 * @throws {NotFoundError} When the record or context does not exist under the caller's Hub.
 */
export async function removeTimeContext(
  userId: string,
  recordId: string,
  contextId: string,
): Promise<TimeRecordInput> {
  const hubId = await resolveTimeHubId(userId);
  const record = await getOwnedRecord(recordId, hubId);
  const deleted = await db
    .delete(timeContext)
    .where(and(eq(timeContext.id, contextId), eq(timeContext.timeRecordId, recordId)))
    .returning({ id: timeContext.id });
  if (!deleted[0]) throw new NotFoundError('Time context not found');
  return toTimeRecordOut(record, userId);
}

/**
 * Replace an allocation set atomically after Zod has validated its 100% basis-points invariant.
 *
 * @param userId - The caller, whose Hub bounds ownership.
 * @param id - Target time record id.
 * @param input - Replacement allocation split rows.
 * @returns The hydrated time record with the updated allocations.
 * @throws {NotFoundError} When no matching record exists under the caller's Hub.
 * @throws {ConflictError} When the record has already been submitted or superseded.
 */
export async function replaceTimeAllocations(
  userId: string,
  id: string,
  input: TimeAllocationReplace,
): Promise<TimeRecordInput> {
  const hubId = await resolveTimeHubId(userId);
  const record = await getOwnedRecord(id, hubId);
  assertMutableRecord(record);
  const allocations = await Promise.all(
    input.allocations.map(async (allocation) => ({
      ...allocation,
      organizationId: await validateTimeAllocationTarget(userId, hubId, allocation),
    })),
  );
  await db.transaction(async (tx) => {
    await tx.delete(timeAllocation).where(eq(timeAllocation.timeRecordId, id));
    if (allocations.length > 0) {
      await tx.insert(timeAllocation).values(
        allocations.map((allocation) => ({
          timeRecordId: id,
          targetKind: allocation.targetKind,
          targetId: allocation.targetId,
          organizationId: allocation.organizationId,
          basisPoints: allocation.basisPoints,
        })),
      );
    }
  });
  return toTimeRecordOut(record, userId);
}

/**
 * Create one Hub-owned category, validating an optional parent remains in the same Hub.
 *
 * @param userId - The caller, whose Hub owns the category.
 * @param input - Category creation payload.
 * @returns The serialized time category.
 */
export async function createTimeCategory(
  userId: string,
  input: TimeCategoryCreate,
): Promise<TimeCategoryInput> {
  const hubId = await resolveTimeHubId(userId);
  if (input.parentId) await assertOwnedTimeCategory(input.parentId, hubId);
  const [created] = await db
    .insert(timeCategory)
    .values({
      hubId,
      name: input.name,
      color: input.color ?? null,
      parentId: input.parentId ?? null,
      sort: input.sort ?? 0,
    })
    .returning();
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!created) throw new Error('time category insert returned no row');
  return toTimeCategoryOut(created);
}
