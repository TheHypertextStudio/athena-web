/**
 * `@docket/api` — pure planning and single-entity applier for external work items.
 *
 * @remarks
 * {@link planWorkItemReconcile} decides the pull direction using the LWW + echo-guard anchor
 * (`externalUpdatedAt`), while {@link applyWorkItem} executes inserts, updates, and tombstones
 * inside a transaction holding the per-org people advisory lock.
 */
import { and, eq, sql } from 'drizzle-orm';
import { db, task } from '@docket/db';
import type { ExternalPriority, ExternalWorkItem } from '@docket/integrations';

import { ConflictError } from '../../error';
import { preserveSourceAssignee } from '../../lib/identity/source-people';
import { recordCreatedRow } from '../../lib/provenance/record-created';
import {
  applySubtaskCompletionPolicyForParents,
  finishTaskStateTransition,
  type TaskStateMutation,
  writeTaskStateTransition,
} from '../../lib/task-state';
import { type ResolvedStatus } from '../../lib/work-status';

import { lifecycleStamps, toDate } from '../integration-work-item-values';

import { isDirty, resolveStatus } from './helpers';
import type {
  GraphApplyContext,
  LocalWorkItemTimestamps,
  PlanWorkItemReconcileOptions,
  WorkItemPullAction,
} from './types';

interface WorkItemColumns {
  title: string;
  description: string | null;
  teamId: string;
  state: string;
  statusId: string;
  priority: ExternalPriority;
  assigneeId: string | null;
  projectId: string | null;
  cycleId: string | null;
  estimate: number | null;
  dueDate: Date | null;
  externalUrl: string;
  externalListId: string;
  completedAt: Date | null;
  canceledAt: Date | null;
  externalUpdatedAt: Date;
  updatedAt: Date;
}

/**
 * Decide which way one snapshot work item flows in the pull pass — the pure heart of
 * work-item reconciliation, a twin of `planTaskReconcile`'s LWW skeleton.
 *
 * @remarks
 * Unlike the gtasks twin there is no `pushDelete`: a work item is never deleted, and a locally
 * canceled task simply pushes the team's canceled-category status. The push directions therefore
 * collapse to `noop` here (the local row stays dirty and the separate push phase drains it), so
 * this function only ever decides the *pull* side. `writeBack` gates whether a dirty local is
 * even allowed to win: a read-only mirror always yields to a newer provider.
 *
 * @param local - The local linked task's timestamps, or `undefined` when the provider has one
 *   we don't.
 * @param remote - The pulled work item, or `undefined` when this integration has a linked task
 *   the snapshot didn't return.
 * @param opts - `writeBack` enables the local-dirty-wins branch.
 */
export function planWorkItemReconcile(
  local: LocalWorkItemTimestamps | undefined,
  remote: ExternalWorkItem | undefined,
  opts: PlanWorkItemReconcileOptions,
): WorkItemPullAction {
  if (!local) return remote && !remote.removed ? 'insert' : 'noop';
  // Absence never destroys local work — a scoped/incremental pull most likely just filtered it.
  if (!remote) return 'noop';

  const remoteMs = Date.parse(remote.updatedAt);
  const anchorMs = local.externalUpdatedAt?.getTime();
  const remoteNewer = anchorMs === undefined || remoteMs > anchorMs;
  if (!remoteNewer) return 'noop';

  // A dirty local edit wins LWW (pushed in phase 7) unless the remote item was tombstoned.
  const dirty = opts.writeBack && isDirty(local.updatedAt, local.externalUpdatedAt);
  if (dirty && !remote.removed) return 'noop';

  return remote.removed ? 'archive' : 'pull';
}

/**
 * Upsert one external work item into a linked task with LWW conflict handling.
 *
 * @remarks
 * The item's Docket team is the mapped team of its `externalTeamId`; an item on an unmapped team
 * is skipped entirely. State resolves against that team's Task statuses by category; priority is
 * 1:1 with the task enum; assignee, project, and cycle resolve via the identity/provenance maps
 * (each unmatched ⇒ null, never a fallback). Completion/cancel timestamps follow the item's own
 * `completedAt`/`canceledAt`, falling back to the anchor for a completed/canceled state with no
 * explicit stamp. Records into {@link GraphApplyContext.taskIdByExternal} (for parent + label
 * linkage) whether the item was inserted, pulled, archived, or a no-op — every mapped item that
 * has a Docket row is tracked. Parent linkage and label joins are applied in the second pass.
 */
export async function applyWorkItem(ctx: GraphApplyContext, item: ExternalWorkItem): Promise<void> {
  const teamId = ctx.resolveTeam(item.externalTeamId);
  if (teamId === undefined) {
    ctx.result.tasks.skipped += 1;
    return;
  }
  const existing = ctx.existingTasksByExternal.get(item.externalId);
  const local = existing
    ? { updatedAt: existing.updatedAt, externalUpdatedAt: existing.externalUpdatedAt }
    : undefined;
  const action = planWorkItemReconcile(local, item, { writeBack: ctx.writeBack });

  if (existing) ctx.taskIdByExternal.set(item.externalId, existing.id);

  if (action === 'insert') {
    const id = await insertLinkedItem(ctx, item, teamId);
    ctx.taskIdByExternal.set(item.externalId, id);
    ctx.result.tasks.created += 1;
    return;
  }
  if (action === 'pull' && existing) {
    await applyItemFields(ctx, existing.id, item, teamId);
    ctx.result.tasks.updated += 1;
    return;
  }
  if (action === 'archive' && existing) {
    await archiveLinkedItem(ctx.orgId, existing.id, item, ctx.statesByTeam.get(teamId) ?? []);
    ctx.result.tasks.removed += 1;
    return;
  }
  ctx.result.tasks.skipped += 1;
}

/** The provider-sourced column set shared by insert and pull (echo-guarded stamps included). */
function itemColumns(
  ctx: GraphApplyContext,
  item: ExternalWorkItem,
  teamId: string,
): WorkItemColumns {
  const anchor = new Date(item.updatedAt);
  const status = resolveStatus(ctx.statesByTeam.get(teamId) ?? [], item.stateType);
  const assigneeId = item.assigneeExternalId
    ? (ctx.identityMap.get(item.assigneeExternalId) ?? null)
    : null;
  const projectId = item.projectExternalId
    ? (ctx.projectIdByExternal.get(item.projectExternalId) ?? null)
    : null;
  const cycleId = item.cycleExternalId
    ? (ctx.cycleIdByExternal.get(item.cycleExternalId) ?? null)
    : null;
  const { completedAt, canceledAt } = lifecycleStamps(item, anchor);
  return {
    title: item.title,
    description: item.description ?? null,
    teamId,
    state: status.key,
    statusId: status.id,
    priority: item.priority,
    assigneeId,
    projectId,
    cycleId,
    estimate: item.estimate === undefined ? null : Math.round(item.estimate),
    dueDate: toDate(item.dueDate),
    externalUrl: item.url,
    externalListId: item.externalTeamId,
    completedAt,
    canceledAt,
    externalUpdatedAt: anchor,
    updatedAt: anchor,
  };
}

/** Insert a work item as a new linked task, born clean (updatedAt == externalUpdatedAt). */
async function insertLinkedItem(
  ctx: GraphApplyContext,
  item: ExternalWorkItem,
  teamId: string,
): Promise<string> {
  const cols = itemColumns(ctx, item, teamId);
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`people:${ctx.orgId}`}, 0))`,
    );
    const [row] = await tx
      .insert(task)
      .values({
        organizationId: ctx.orgId,
        source: 'linked',
        sourceIntegrationId: ctx.integrationId,
        externalId: item.externalId,
        sourceSyncMode: 'mirror',
        createdBy: ctx.actorId,
        ...cols,
      })
      .returning();
    /* v8 ignore next -- @preserve defensive: insert always returns a row */
    if (!row) throw new Error('linked task insert returned no row');
    await recordCreatedRow('task', row, 'sync_create', { executor: tx });
    await preserveSourceAssignee(
      ctx.orgId,
      ctx.integrationId,
      row.id,
      item.assigneeExternalId ?? null,
      tx,
    );
    return row.id;
  });
}

/** Publish task-state cascades only after the provider row write has committed. */
async function finishHierarchyCascades(cascades: readonly TaskStateMutation[]): Promise<void> {
  for (const cascade of cascades) {
    await finishTaskStateTransition({ actorId: null }, cascade);
  }
}

/** Apply a newer provider item's fields onto an existing linked task and restamp the anchors. */
async function applyItemFields(
  ctx: GraphApplyContext,
  taskId: string,
  item: ExternalWorkItem,
  teamId: string,
): Promise<void> {
  const { state, statusId, completedAt, canceledAt, ...patch } = itemColumns(ctx, item, teamId);
  const cascades = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`people:${ctx.orgId}`}, 0))`,
    );
    const before = await tx
      .select()
      .from(task)
      .where(and(eq(task.id, taskId), eq(task.organizationId, ctx.orgId)))
      .for('update')
      .limit(1);
    const current = before[0];
    if (!current || planWorkItemReconcile(current, item, { writeBack: ctx.writeBack }) !== 'pull') {
      return [];
    }
    await tx.update(task).set(patch).where(eq(task.id, taskId)).returning();
    const mutation = await writeTaskStateTransition(tx, {
      before: current,
      statusId,
      state,
      completedAt,
      canceledAt,
      updatedAt: patch.updatedAt,
    });
    await preserveSourceAssignee(
      ctx.orgId,
      ctx.integrationId,
      taskId,
      item.assigneeExternalId ?? null,
      tx,
    );
    if (!mutation) return [];
    return [
      mutation,
      ...(await applySubtaskCompletionPolicyForParents(tx, ctx.orgId, [
        current.parentTaskId,
        mutation.after.parentTaskId,
      ])),
    ];
  });
  const [mutation, ...hierarchyCascades] = cascades;
  if (mutation) await finishTaskStateTransition({ actorId: null }, mutation);
  await finishHierarchyCascades(hierarchyCascades);
}

/**
 * Archive a linked task whose provider item was tombstoned (canceled status + stamp).
 *
 * @remarks
 * Resolves the team's canceled-category status (falling back to the set's last status), throwing
 * a descriptive mapping error on an EMPTY set rather than stamping a silent `'canceled'` literal
 * no workspace defines.
 */
async function archiveLinkedItem(
  orgId: string,
  taskId: string,
  item: ExternalWorkItem,
  statuses: readonly ResolvedStatus[],
): Promise<void> {
  const anchor = new Date(item.updatedAt);
  const canceled =
    statuses.find((status) => status.category === 'canceled') ?? statuses[statuses.length - 1];
  if (canceled === undefined) {
    throw new ConflictError(
      'Team has no statuses to archive a tombstoned work item into',
      'no_statuses',
    );
  }
  const cascades = await db.transaction(async (tx) => {
    const before = await tx
      .select()
      .from(task)
      .where(and(eq(task.id, taskId), eq(task.organizationId, orgId)))
      .for('update')
      .limit(1);
    const current = before[0];
    if (!current) return [];
    const mutation = await writeTaskStateTransition(tx, {
      before: current,
      statusId: canceled.id,
      state: canceled.key,
      completedAt: null,
      canceledAt: anchor,
    });
    if (!mutation) return [];
    const hierarchyCascades = await applySubtaskCompletionPolicyForParents(tx, orgId, [
      current.parentTaskId,
      mutation.after.parentTaskId,
    ]);
    await tx
      .update(task)
      .set({
        archivedAt: anchor,
        externalUpdatedAt: anchor,
        updatedAt: anchor,
      })
      .where(eq(task.id, taskId))
      .returning();
    return [mutation, ...hierarchyCascades];
  });
  const [mutation, ...hierarchyCascades] = cascades;
  if (mutation) await finishTaskStateTransition({ actorId: null }, mutation);
  await finishHierarchyCascades(hierarchyCascades);
}
