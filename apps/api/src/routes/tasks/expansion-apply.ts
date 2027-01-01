/**
 * `@docket/api` — Transactional commit and post-commit effects for task expansion.
 *
 * Re-locks all affected tasks under SERIALIZABLE isolation, detects mid-flight
 * edits, inserts subtasks and edges, records undoable change sets and audit
 * events, and emits search/activity side effects after commit.
 */
import type { TaskExpansionResult } from '@docket/athena/task-expansion';
import { type db, task, taskDependency, taskLabel, taskRelatedTask } from '@docket/db';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import { ConflictError, NotFoundError } from '../../error';
import { guardsInOrder } from '../../lib/guards-in-order';
import { replaceLabels, type LabelRefRow, type ResolvedLabel } from '../../lib/labels';
import { insertAuditEvents } from '../../lib/provenance/audit-events';
import { originFor } from '../../lib/provenance/context';
import { serializableTx } from '../../lib/serializable-tx';
import { announceTaskChanges, taskActivityRows } from '../../lib/task-audit';
import {
  applySubtaskCompletionPolicyForParents,
  finishTaskStateTransition,
  type TaskStateMutation,
} from '../../lib/task-state';
import { assertTaskWindowOrdered, dayOf } from '../../lib/task-window';
import { landingStatus } from '../../lib/work-status';
import {
  recordChangeSetInTransaction,
  trackedFields,
  type RecordedChange,
} from '../../mcp/change-set';
import { labelSetChange } from '../../mcp/change-set-labels';
import { assertTaskCapability, wouldCreateCycle, type TaskRow } from '../task-helpers';
import { assertTaskAssignmentEdit } from '../task-person-edit';
import { relatedTaskPair } from '../task-related-replace';

import { enqueueTaskSearchIndex } from './detail-loader';
import { buildExpansionActivityChanges, type ExpansionActivityChange } from './expansion-activity';
import type { PreparedTaskExpansion } from './expansion-prepare';

type TaskTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type ExpansionDependency = TaskExpansionResult['dependencies'][number];

/** Input to {@link applyTaskExpansion}. */
export interface ApplyTaskExpansionInput {
  readonly orgId: string;
  readonly actorId: string;
  readonly taskId: string;
  readonly prepared: PreparedTaskExpansion;
}

/** Committed task expansion output used to build the HTTP response. */
export interface AppliedTaskExpansion {
  readonly updated: TaskRow;
  readonly undoToken: string | null;
}

interface InsertExpansionSubtasksInput {
  readonly orgId: string;
  readonly actorId: string;
  readonly lockedBefore: TaskRow;
  readonly expansion: TaskExpansionResult;
  readonly changes: RecordedChange[];
}

interface InsertExpansionEdgesInput {
  readonly orgId: string;
  readonly actorId: string;
  readonly lockedBefore: TaskRow;
  readonly lockedTasks: readonly TaskRow[];
  readonly expansion: TaskExpansionResult;
  readonly changes: RecordedChange[];
}

interface InsertedExpansionEdges {
  readonly insertedDependencies: ExpansionDependency[];
  readonly insertedRelatedTaskIds: string[];
}

interface RecordExpansionProvenanceInput {
  readonly orgId: string;
  readonly actorId: string;
  readonly lockedBefore: TaskRow;
  readonly updated: TaskRow;
  readonly finalUpdated: TaskRow;
  readonly labels: readonly LabelRefRow[];
  readonly expandedLabels: readonly ResolvedLabel[] | undefined;
  readonly createdSubtasks: readonly TaskRow[];
  readonly lockedTasks: readonly TaskRow[];
  readonly insertedDependencies: readonly ExpansionDependency[];
  readonly insertedRelatedTaskIds: readonly string[];
  readonly resourceUrls: readonly string[];
  readonly changes: RecordedChange[];
}

interface ExpansionCommitResult {
  readonly updated: TaskRow;
  readonly createdSubtasks: readonly TaskRow[];
  readonly undoToken: string | null;
  readonly cascades: readonly TaskStateMutation[];
  readonly activityChanges: ExpansionActivityChange[];
}

function taskSnapshotValues(row: TaskRow): readonly unknown[] {
  return [
    row.description,
    row.title,
    row.priority,
    row.assigneeId,
    row.projectId,
    dayOf(row.startDate),
    dayOf(row.dueDate),
    row.estimateMinutes,
    row.templateId,
    row.teamId,
    row.statusId,
    row.state,
  ];
}

async function lockAndVerifyExpansionSnapshot(
  tx: TaskTransaction,
  input: ApplyTaskExpansionInput,
): Promise<{ readonly lockedBefore: TaskRow; readonly lockedTasks: TaskRow[] }> {
  const { orgId, actorId, taskId, prepared } = input;
  const { before, labels, expansion, endpointIds } = prepared;
  // Lock every task this expansion can connect in one sorted query. A relation must not
  // outlive an archive or permission change that commits while the provider is running.
  const lockedTaskIds = [...new Set([taskId, ...endpointIds])].sort();
  const lockedTasks = await tx
    .select()
    .from(task)
    .where(
      and(eq(task.organizationId, orgId), isNull(task.archivedAt), inArray(task.id, lockedTaskIds)),
    )
    .orderBy(asc(task.id))
    .for('update');
  if (lockedTasks.length !== lockedTaskIds.length) throw new NotFoundError('Task not found');
  const lockedBefore = lockedTasks.find((candidate) => candidate.id === taskId);
  if (!lockedBefore) throw new NotFoundError('Task not found');
  await assertTaskCapability(orgId, actorId, lockedBefore, 'contribute', tx);

  const afterValues = taskSnapshotValues(lockedBefore);
  const beforeValues = taskSnapshotValues(before);
  if (afterValues.some((value, index) => value !== beforeValues[index])) {
    throw new ConflictError('Task changed while expansion was running', 'changed_elsewhere');
  }

  const lockedLabels = await tx
    .select({ labelId: taskLabel.labelId })
    .from(taskLabel)
    .where(and(eq(taskLabel.organizationId, orgId), eq(taskLabel.taskId, lockedBefore.id)))
    .orderBy(asc(taskLabel.labelId))
    .for('update');
  const snapshotLabelIds = labels.map((candidate) => candidate.id).sort();
  if (
    lockedLabels.length !== snapshotLabelIds.length ||
    lockedLabels.some((candidate, index) => candidate.labelId !== snapshotLabelIds[index])
  ) {
    throw new ConflictError('Task changed while expansion was running', 'changed_elsewhere');
  }
  if (expansion.patch.assigneeId !== undefined) {
    await assertTaskAssignmentEdit(orgId, actorId, lockedBefore, tx);
  }
  return { lockedBefore, lockedTasks };
}

function buildExpansionPatch(lockedBefore: TaskRow, expansion: TaskExpansionResult) {
  const { patch } = expansion;
  return {
    ...(expansion.description !== (lockedBefore.description ?? '')
      ? { description: expansion.description }
      : {}),
    ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
    ...(patch.assigneeId !== undefined ? { assigneeId: patch.assigneeId } : {}),
    ...(patch.projectId !== undefined ? { projectId: patch.projectId, programId: null } : {}),
    ...(patch.startDate !== undefined ? { startDate: new Date(patch.startDate) } : {}),
    ...(patch.dueDate !== undefined ? { dueDate: new Date(patch.dueDate) } : {}),
    ...(patch.estimateMinutes !== undefined ? { estimateMinutes: patch.estimateMinutes } : {}),
  };
}

async function insertExpansionSubtasks(
  tx: TaskTransaction,
  input: InsertExpansionSubtasksInput,
): Promise<TaskRow[]> {
  const { orgId, actorId, lockedBefore, expansion, changes } = input;
  if (expansion.subtasks.length === 0) return [];
  const childStatus = await landingStatus(orgId, 'task', lockedBefore.teamId, tx);
  const createdSubtasks: TaskRow[] = [];
  for (const child of expansion.subtasks) {
    const [createdChild] = await tx
      .insert(task)
      .values({
        organizationId: orgId,
        title: child.title,
        description: child.description,
        teamId: lockedBefore.teamId,
        statusId: childStatus.id,
        state: childStatus.key,
        projectId: lockedBefore.projectId,
        programId: lockedBefore.projectId ? null : lockedBefore.programId,
        parentTaskId: lockedBefore.id,
        source: 'native',
        createdBy: actorId,
      })
      .returning();
    if (!createdChild) throw new Error('task expansion child insert returned no row');
    createdSubtasks.push(createdChild);
    changes.push({
      kind: 'task',
      id: createdChild.id,
      op: 'create',
      after: trackedFields('task', createdChild),
    });
  }
  return createdSubtasks;
}

async function insertExpansionEdges(
  tx: TaskTransaction,
  input: InsertExpansionEdgesInput,
): Promise<InsertedExpansionEdges> {
  const { orgId, actorId, lockedBefore, lockedTasks, expansion, changes } = input;
  // Recheck every locked endpoint inside this write transaction immediately before an
  // edge can be inserted. The pre-provider check only avoids unnecessary model work.
  await guardsInOrder(
    lockedTasks.map((endpoint) => assertTaskCapability(orgId, actorId, endpoint, 'contribute', tx)),
  );

  const insertedDependencies: ExpansionDependency[] = [];
  for (const dependency of expansion.dependencies) {
    if (await wouldCreateCycle(tx, orgId, dependency.blockingTaskId, dependency.blockedTaskId)) {
      continue;
    }
    const inserted = await tx
      .insert(taskDependency)
      .values({ organizationId: orgId, ...dependency })
      .onConflictDoNothing()
      .returning({ blockingTaskId: taskDependency.blockingTaskId });
    if (inserted.length > 0) {
      insertedDependencies.push(dependency);
      changes.push({
        kind: 'blocks',
        from: dependency.blockingTaskId,
        to: dependency.blockedTaskId,
        linked: true,
      });
    }
  }

  const insertedRelatedTaskIds: string[] = [];
  for (const relatedTaskId of expansion.relatedTaskIds) {
    const pair = relatedTaskPair(lockedBefore.id, relatedTaskId);
    const inserted = await tx
      .insert(taskRelatedTask)
      .values({ organizationId: orgId, ...pair })
      .onConflictDoNothing()
      .returning({ taskId: taskRelatedTask.taskId });
    if (inserted.length > 0) {
      insertedRelatedTaskIds.push(relatedTaskId);
      changes.push({
        kind: 'related_task',
        from: pair.taskId,
        to: pair.relatedTaskId,
        linked: true,
      });
    }
  }

  return { insertedDependencies, insertedRelatedTaskIds };
}

async function recordExpansionProvenance(
  tx: TaskTransaction,
  input: RecordExpansionProvenanceInput,
): Promise<{
  readonly undoToken: string | null;
  readonly activityChanges: ExpansionActivityChange[];
}> {
  const { orgId, actorId, lockedBefore, updated, finalUpdated, changes } = input;
  if (finalUpdated !== lockedBefore) {
    changes.unshift({
      kind: 'task',
      id: finalUpdated.id,
      op: 'update',
      before: trackedFields('task', lockedBefore),
      after: trackedFields('task', finalUpdated),
    });
  }
  const undoToken = await recordChangeSetInTransaction(tx, {
    orgId,
    actorId,
    origin: originFor('task_description_expansion'),
    summary: `Expanded "${updated.title}"`,
    changes,
  });
  const activityChanges = await buildExpansionActivityChanges({
    orgId,
    lockedBefore,
    updated,
    labels: input.labels,
    expandedLabels: input.expandedLabels,
    createdSubtasks: input.createdSubtasks,
    lockedTasks: input.lockedTasks,
    insertedDependencies: input.insertedDependencies,
    insertedRelatedTaskIds: input.insertedRelatedTaskIds,
    resourceUrls: input.resourceUrls,
    undoToken,
  });
  if (activityChanges.length > 0) {
    await insertAuditEvents(
      tx,
      'task_description_expansion',
      taskActivityRows({
        organizationId: orgId,
        taskId: updated.id,
        title: updated.title,
        actorId,
        changes: activityChanges,
      }),
    );
  }
  return { undoToken, activityChanges };
}

async function commitExpansionInTx(
  tx: TaskTransaction,
  input: ApplyTaskExpansionInput,
): Promise<ExpansionCommitResult> {
  const { orgId, actorId, taskId, prepared } = input;
  const { labels, expansion, expandedLabels } = prepared;
  const { lockedBefore, lockedTasks } = await lockAndVerifyExpansionSnapshot(tx, input);

  const patch = buildExpansionPatch(lockedBefore, expansion);
  assertTaskWindowOrdered(lockedBefore, patch);
  const updated =
    Object.keys(patch).length === 0
      ? lockedBefore
      : (
          await tx
            .update(task)
            .set(patch)
            .where(and(eq(task.id, taskId), eq(task.organizationId, orgId)))
            .returning()
        )[0];
  if (!updated) throw new NotFoundError('Task not found');

  const changes: RecordedChange[] = [];
  if (expandedLabels !== undefined) {
    await replaceLabels(tx, 'task', lockedBefore.id, orgId, expandedLabels);
    changes.push(
      labelSetChange(
        'task',
        lockedBefore.id,
        labels.map((item) => item.id),
        expandedLabels.map((item) => item.id),
      ),
    );
  }

  const createdSubtasks = await insertExpansionSubtasks(tx, {
    orgId,
    actorId,
    lockedBefore,
    expansion,
    changes,
  });
  const { insertedDependencies, insertedRelatedTaskIds } = await insertExpansionEdges(tx, {
    orgId,
    actorId,
    lockedBefore,
    lockedTasks,
    expansion,
    changes,
  });

  const cascades = await applySubtaskCompletionPolicyForParents(tx, orgId, [lockedBefore.id]);
  const finalUpdated =
    cascades.find((cascade) => cascade.after.id === updated.id)?.after ?? updated;
  const { undoToken, activityChanges } = await recordExpansionProvenance(tx, {
    orgId,
    actorId,
    lockedBefore,
    updated,
    finalUpdated,
    labels,
    expandedLabels,
    createdSubtasks,
    lockedTasks,
    insertedDependencies,
    insertedRelatedTaskIds,
    resourceUrls: expansion.resourceUrls,
    changes,
  });
  return { updated: finalUpdated, createdSubtasks, undoToken, cascades, activityChanges };
}

/**
 * Commit a prepared task expansion inside a serializable transaction and publish side effects.
 *
 * @param input - Caller context, target task id, and prepared expansion data.
 * @returns The updated task row and the opaque undo token (when changes were recorded).
 */
export async function applyTaskExpansion(
  input: ApplyTaskExpansionInput,
): Promise<AppliedTaskExpansion> {
  const result = await serializableTx((tx) => commitExpansionInTx(tx, input));
  const { orgId, actorId } = input;
  await announceTaskChanges({
    organizationId: orgId,
    taskId: result.updated.id,
    title: result.updated.title,
    actorId,
    changes: result.activityChanges,
  });
  await enqueueTaskSearchIndex(orgId, result.updated.id);
  for (const child of result.createdSubtasks) await enqueueTaskSearchIndex(orgId, child.id);
  for (const cascade of result.cascades) {
    await finishTaskStateTransition({ actorId: null }, cascade);
  }
  return { updated: result.updated, undoToken: result.undoToken };
}
