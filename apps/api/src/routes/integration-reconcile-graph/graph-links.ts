/**
 * `@docket/api` — pass-A legacy re-key healing and pass-B cross-task linkage
 * (parent hierarchy, blocking dependencies, and task-label joins).
 */
import { and, eq, inArray } from 'drizzle-orm';
import { db, task, taskDependency, taskLabel } from '@docket/db';
import type { ExternalWorkItem } from '@docket/integrations';

import { serializableTx } from '../../lib/serializable-tx';
import {
  applySubtaskCompletionPolicyForParents,
  finishTaskStateTransition,
} from '../../lib/task-state';

import { wouldCreateCycle, wouldCreateSubtaskCycle } from '../task-helpers';

import { isDirty } from './helpers';
import type { GraphApplyContext, TaskRow } from './types';

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

interface ParentLinkIntent {
  wanted: Map<string, string>;
  clearCandidates: Set<string>;
}

interface LockedParentCandidate {
  id: string;
  parentTaskId: string | null;
  updatedAt: Date;
  externalUpdatedAt: Date | null;
}

interface TaskLabelInsert {
  taskId: string;
  labelId: string;
  organizationId: string;
}

interface TaskLabelDelete {
  taskId: string;
  labelId: string;
}

interface TaskLabelDiff {
  toInsert: TaskLabelInsert[];
  toDelete: TaskLabelDelete[];
}

/**
 * Re-key legacy tasks keyed by human identifier to the item's stable UUID (pass-A healing).
 *
 * @remarks
 * Migration-era imports keyed a linked task on the human identifier (`ENG-123`) rather than the
 * provider UUID. When a snapshot item's UUID has no row but its identifier does, the identifier
 * row is re-keyed to the UUID (preserving all local state). Explicitly re-sets the row's own
 * `updatedAt` so Drizzle's `$onUpdate` never forges a phantom-dirty timestamp.
 */
export async function healLegacyReKeys(
  _ctx: GraphApplyContext,
  items: readonly ExternalWorkItem[],
  byExternal: Map<string, TaskRow>,
): Promise<void> {
  for (const item of items) {
    if (byExternal.has(item.externalId)) continue;
    const legacy = byExternal.get(item.identifier);
    if (!legacy) continue;
    await db
      .update(task)
      .set({ externalId: item.externalId, updatedAt: legacy.updatedAt })
      .where(eq(task.id, legacy.id));
    byExternal.delete(item.identifier);
    byExternal.set(item.externalId, { ...legacy, externalId: item.externalId });
  }
}

function collectParentLinkIntent(
  ctx: GraphApplyContext,
  items: readonly ExternalWorkItem[],
): ParentLinkIntent {
  const wanted = new Map<string, string>();
  const clearCandidates = new Set<string>();
  for (const item of items) {
    const childId = ctx.taskIdByExternal.get(item.externalId);
    if (!childId) continue;
    if (item.parentExternalId) {
      const parentId = ctx.taskIdByExternal.get(item.parentExternalId);
      if (parentId) wanted.set(childId, parentId);
    } else {
      clearCandidates.add(childId);
    }
  }
  return { wanted, clearCandidates };
}

async function loadOwnLinkedParents(
  tx: DbTx,
  ctx: GraphApplyContext,
  current: readonly LockedParentCandidate[],
  clearCandidates: ReadonlySet<string>,
): Promise<Set<string>> {
  const parentIdsToCheck = new Set<string>();
  for (const row of current) {
    if (clearCandidates.has(row.id) && row.parentTaskId) parentIdsToCheck.add(row.parentTaskId);
  }
  const ownLinkedParents = new Set<string>();
  if (parentIdsToCheck.size === 0) return ownLinkedParents;

  const parents = await tx
    .select({ id: task.id })
    .from(task)
    .where(
      and(
        eq(task.organizationId, ctx.orgId),
        inArray(task.id, [...parentIdsToCheck]),
        eq(task.sourceIntegrationId, ctx.integrationId),
        eq(task.source, 'linked'),
      ),
    )
    .orderBy(task.id)
    .for('update');
  for (const p of parents) ownLinkedParents.add(p.id);
  return ownLinkedParents;
}

async function applyParentUpdatesInTx(
  tx: DbTx,
  ctx: GraphApplyContext,
  current: readonly LockedParentCandidate[],
  intent: ParentLinkIntent,
  ownLinkedParents: ReadonlySet<string>,
): Promise<(string | null)[]> {
  const parentTaskIds: (string | null)[] = [];
  for (const row of current) {
    const parentId = intent.wanted.get(row.id);
    if (parentId !== undefined) {
      if (row.parentTaskId !== parentId) {
        if (await wouldCreateSubtaskCycle(tx, ctx.orgId, row.id, parentId)) continue;
        await tx
          .update(task)
          .set({ parentTaskId: parentId, updatedAt: row.updatedAt })
          .where(eq(task.id, row.id));
        parentTaskIds.push(row.parentTaskId, parentId);
      }
      continue;
    }
    const shouldClear =
      intent.clearCandidates.has(row.id) &&
      row.parentTaskId !== null &&
      ownLinkedParents.has(row.parentTaskId) &&
      !isDirty(row.updatedAt, row.externalUpdatedAt);
    if (shouldClear && row.parentTaskId !== null) {
      await tx
        .update(task)
        .set({ parentTaskId: null, updatedAt: row.updatedAt })
        .where(eq(task.id, row.id));
      parentTaskIds.push(row.parentTaskId, null);
    }
  }
  return parentTaskIds;
}

/**
 * Reconcile child→parent linkage against the snapshot: set changed parents AND clear ones removed
 * at the provider (only writing rows that actually change).
 *
 * @remarks
 * Explicitly preserves each row's `updatedAt` so linking never forges a dirty timestamp. Native
 * parents and dirty child rows are left untouched so local edits win LWW.
 */
export async function linkParents(
  ctx: GraphApplyContext,
  items: readonly ExternalWorkItem[],
): Promise<void> {
  const intent = collectParentLinkIntent(ctx, items);
  if (intent.wanted.size === 0 && intent.clearCandidates.size === 0) return;

  // Lock both ends of every requested edge in deterministic ID order to avoid deadlocks.
  const affectedIds = new Set<string>([
    ...intent.wanted.keys(),
    ...intent.wanted.values(),
    ...intent.clearCandidates,
  ]);
  const cascades = await serializableTx(async (tx) => {
    const current = await tx
      .select({
        id: task.id,
        parentTaskId: task.parentTaskId,
        updatedAt: task.updatedAt,
        externalUpdatedAt: task.externalUpdatedAt,
      })
      .from(task)
      .where(and(eq(task.organizationId, ctx.orgId), inArray(task.id, [...affectedIds])))
      .orderBy(task.id)
      .for('update');

    const ownLinkedParents = await loadOwnLinkedParents(tx, ctx, current, intent.clearCandidates);
    const parentTaskIds = await applyParentUpdatesInTx(tx, ctx, current, intent, ownLinkedParents);
    return applySubtaskCompletionPolicyForParents(tx, ctx.orgId, parentTaskIds);
  });
  for (const cascade of cascades) {
    await finishTaskStateTransition({ actorId: null }, cascade);
  }
}

function collectDesiredBlockers(
  ctx: GraphApplyContext,
  items: readonly ExternalWorkItem[],
): Map<string, Set<string>> {
  const desiredByBlockingTask = new Map<string, Set<string>>();
  for (const item of items) {
    if (item.removed || item.blockingExternalIds === undefined) continue;
    const blockingTaskId = ctx.taskIdByExternal.get(item.externalId);
    if (!blockingTaskId) continue;
    const desired = new Set<string>();
    for (const blockedExternalId of item.blockingExternalIds) {
      const blockedTaskId = ctx.taskIdByExternal.get(blockedExternalId);
      if (blockedTaskId && blockedTaskId !== blockingTaskId) desired.add(blockedTaskId);
    }
    desiredByBlockingTask.set(blockingTaskId, desired);
  }
  return desiredByBlockingTask;
}

async function syncBlockingEdgesInTx(
  tx: DbTx,
  ctx: GraphApplyContext,
  cleanBlockingTasks: ReadonlySet<string>,
  desiredByBlockingTask: ReadonlyMap<string, ReadonlySet<string>>,
): Promise<void> {
  const current = await tx
    .select({
      blockingTaskId: taskDependency.blockingTaskId,
      blockedTaskId: taskDependency.blockedTaskId,
      blockedSourceIntegrationId: task.sourceIntegrationId,
    })
    .from(taskDependency)
    .innerJoin(task, eq(taskDependency.blockedTaskId, task.id))
    .where(inArray(taskDependency.blockingTaskId, [...cleanBlockingTasks]));

  const currentOwn = new Set<string>();
  for (const edge of current) {
    if (edge.blockedSourceIntegrationId !== ctx.integrationId) continue;
    currentOwn.add(`${edge.blockingTaskId}:${edge.blockedTaskId}`);
    if (!desiredByBlockingTask.get(edge.blockingTaskId)?.has(edge.blockedTaskId)) {
      await tx
        .delete(taskDependency)
        .where(
          and(
            eq(taskDependency.blockingTaskId, edge.blockingTaskId),
            eq(taskDependency.blockedTaskId, edge.blockedTaskId),
          ),
        );
    }
  }

  for (const blockingTaskId of cleanBlockingTasks) {
    for (const blockedTaskId of desiredByBlockingTask.get(blockingTaskId) ?? []) {
      if (currentOwn.has(`${blockingTaskId}:${blockedTaskId}`)) continue;
      if (await wouldCreateCycle(tx, ctx.orgId, blockingTaskId, blockedTaskId)) continue;
      await tx
        .insert(taskDependency)
        .values({ organizationId: ctx.orgId, blockingTaskId, blockedTaskId })
        .onConflictDoNothing();
    }
  }
}

/** Reconcile Linear `blocks` relations into Docket's directed task dependency edges. */
export async function linkBlockingRelationships(
  ctx: GraphApplyContext,
  items: readonly ExternalWorkItem[],
): Promise<void> {
  const desiredByBlockingTask = collectDesiredBlockers(ctx, items);
  if (desiredByBlockingTask.size === 0) return;

  const affectedTaskIds = new Set(desiredByBlockingTask.keys());
  for (const desired of desiredByBlockingTask.values()) {
    for (const blockedTaskId of desired) affectedTaskIds.add(blockedTaskId);
  }
  await serializableTx(async (tx) => {
    const lockedTasks = await tx
      .select({
        id: task.id,
        updatedAt: task.updatedAt,
        externalUpdatedAt: task.externalUpdatedAt,
      })
      .from(task)
      .where(and(eq(task.organizationId, ctx.orgId), inArray(task.id, [...affectedTaskIds])))
      .orderBy(task.id)
      .for('update');
    const cleanBlockingTasks = new Set(
      lockedTasks
        .filter(
          (row) =>
            desiredByBlockingTask.has(row.id) && !isDirty(row.updatedAt, row.externalUpdatedAt),
        )
        .map((row) => row.id),
    );
    if (cleanBlockingTasks.size === 0) return;
    await syncBlockingEdgesInTx(tx, ctx, cleanBlockingTasks, desiredByBlockingTask);
  });
}

function collectDesiredTaskLabels(
  ctx: GraphApplyContext,
  items: readonly ExternalWorkItem[],
): Map<string, Set<string>> {
  const desiredByTask = new Map<string, Set<string>>();
  for (const item of items) {
    const taskId = ctx.taskIdByExternal.get(item.externalId);
    if (!taskId) continue;
    const desired = new Set<string>();
    for (const extId of item.labelExternalIds) {
      const labelId = ctx.labelIdByExternal.get(extId);
      if (labelId) desired.add(labelId);
    }
    desiredByTask.set(taskId, desired);
  }
  return desiredByTask;
}

function computeTaskLabelDiff(
  orgId: string,
  desiredByTask: ReadonlyMap<string, ReadonlySet<string>>,
  currentByTask: ReadonlyMap<string, ReadonlySet<string>>,
): TaskLabelDiff {
  const toInsert: { taskId: string; labelId: string; organizationId: string }[] = [];
  const toDelete: { taskId: string; labelId: string }[] = [];
  for (const [taskId, desired] of desiredByTask) {
    const have = currentByTask.get(taskId) ?? new Set<string>();
    for (const labelId of desired) {
      if (!have.has(labelId)) toInsert.push({ taskId, labelId, organizationId: orgId });
    }
    for (const labelId of have) {
      if (!desired.has(labelId)) toDelete.push({ taskId, labelId });
    }
  }
  return { toInsert, toDelete };
}

/**
 * Diff each linked task's label set against the snapshot, touching only this integration's labels.
 *
 * @remarks
 * Only labels owned by this integration are diffed — native user-added labels on a linked task
 * are never disturbed.
 */
export async function diffTaskLabels(
  ctx: GraphApplyContext,
  items: readonly ExternalWorkItem[],
): Promise<void> {
  const mirroredLabelIds = new Set(ctx.labelIdByExternal.values());
  if (mirroredLabelIds.size === 0) return;

  const desiredByTask = collectDesiredTaskLabels(ctx, items);
  if (desiredByTask.size === 0) return;

  const current = await db
    .select({ taskId: taskLabel.taskId, labelId: taskLabel.labelId })
    .from(taskLabel)
    .where(inArray(taskLabel.taskId, [...desiredByTask.keys()]));
  const currentByTask = new Map<string, Set<string>>();
  for (const link of current) {
    if (!mirroredLabelIds.has(link.labelId)) continue;
    const set = currentByTask.get(link.taskId) ?? new Set<string>();
    set.add(link.labelId);
    currentByTask.set(link.taskId, set);
  }

  const { toInsert, toDelete } = computeTaskLabelDiff(ctx.orgId, desiredByTask, currentByTask);
  if (toInsert.length > 0) await db.insert(taskLabel).values(toInsert);
  for (const del of toDelete) {
    await db
      .delete(taskLabel)
      .where(and(eq(taskLabel.taskId, del.taskId), eq(taskLabel.labelId, del.labelId)));
  }
}
