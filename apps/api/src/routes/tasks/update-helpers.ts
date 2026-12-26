/**
 * `@docket/api` — Validation, patch construction, transaction execution, and
 * post-commit side effects for `PATCH /tasks/:id`.
 */
import { actor, type db, program, project, task } from '@docket/db';
import type { TaskUpdate } from '@docket/work/task-model';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { z } from 'zod';

import type { ActorCtx } from '../../context';
import { NotFoundError, ValidationError } from '../../error';
import { deferAfterResponse } from '../../lib/after-response';
import type { ResolvedLabel } from '../../lib/labels';
import { recordTaskPatch, replaceTaskLabelSet } from '../../lib/provenance/task-change-sets';
import { serializableTx } from '../../lib/serializable-tx';
import { diffTaskFields, recordTaskChanges, resolveTaskChangeLabels } from '../../lib/task-audit';
import {
  applySubtaskCompletionPolicyForParents,
  type CompletedTaskTimerStop,
  type TaskStateMutation,
} from '../../lib/task-state';
import { sameTaskTerminalState } from '../../lib/task-terminal-instants';
import { explicitBlueprintDatePatch } from '../../lib/work-template-blueprints/date-ownership';
import {
  applyBlueprintReflow,
  finishBlueprintReflow,
  prepareBlueprintReflow,
} from '../../lib/work-template-blueprints/reflow';
import { assertTaskTemplate } from '../../lib/work-creation/ordinary-references';
import { assertTeamCycle, planTaskReparents } from '../../services/task-hierarchy';
import { emitEvent } from '../event-emit';
import {
  assertMilestoneInOrg,
  assertRefInOrg,
  assertTaskCapability,
  loadTask,
  releasedMilestonePatch,
  type resolveStateTransition,
  type TaskRow,
} from '../task-helpers';
import { detachTaskAssigneeEdit } from '../task-person-edit';
import { replaceRelatedTasks } from '../task-related-replace';
import { closePatchTimers, finishTaskPatch } from '../task-update-effects';

type TaskTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type TaskUpdateInput = z.infer<typeof TaskUpdate>;
type ResolvedStatePatch = Awaited<ReturnType<typeof resolveStateTransition>>;
type BlueprintReflowResult = Awaited<ReturnType<typeof applyBlueprintReflow>>;
type RelatedActivity = Awaited<ReturnType<typeof replaceRelatedTasks>>;
type TaskInsertPatch = Omit<Partial<typeof task.$inferInsert>, 'startDate' | 'dueDate'> & {
  startDate?: Date | null;
  dueDate?: Date | null;
};

const DIRECT_PATCH_FIELDS = [
  'title',
  'description',
  'summary',
  'priority',
  'assigneeId',
  'delegateId',
  'projectId',
  'programId',
  'parentTaskId',
  'templateId',
  'milestoneId',
  'cycleId',
  'estimate',
  'estimateMinutes',
] as const;

/** Input to {@link applyTaskPatchInTx}. */
export interface ApplyTaskPatchInput {
  readonly ctx: ActorCtx;
  readonly id: string;
  readonly before: TaskRow;
  readonly body: TaskUpdateInput;
  readonly patch: TaskInsertPatch;
  readonly statePatch: ResolvedStatePatch | undefined;
  readonly patchLabels: readonly ResolvedLabel[] | undefined;
  readonly patchRelatedTaskIds: readonly string[] | undefined;
}

/** Committed result returned from {@link applyTaskPatchInTx}. */
export interface AppliedTaskPatch {
  readonly row: TaskRow;
  readonly cascades: readonly TaskStateMutation[];
  readonly relatedActivity: RelatedActivity;
  readonly timerStops: readonly CompletedTaskTimerStop[];
  readonly blueprintResult: BlueprintReflowResult;
}

/** Input to {@link publishTaskPatchEffects}. */
export interface PublishTaskPatchEffectsInput {
  readonly ctx: ActorCtx;
  readonly before: TaskRow;
  readonly body: TaskUpdateInput;
  readonly statePatch: ResolvedStatePatch | undefined;
  readonly committed: AppliedTaskPatch;
}

async function validateParentAndRelatedLinks(
  orgId: string,
  actorId: string,
  id: string,
  body: TaskUpdateInput,
): Promise<void> {
  // Reparent (RESTful: `parentTaskId` is a property of the task). Validate the new parent is a
  // real in-org task and not the task itself; the acyclic guard runs in the write tx below.
  const newParentId = body.parentTaskId ?? null;
  if (newParentId !== null) {
    if (newParentId === id) {
      throw new ValidationError([
        { message: 'A task cannot be its own parent', path: ['parentTaskId'] },
      ]);
    }
    const parent = await loadTask(orgId, newParentId);
    await assertTaskCapability(orgId, actorId, parent, 'contribute');
  }

  if (body.relatedTaskIds?.some((relatedTaskId) => relatedTaskId === id)) {
    throw new ValidationError([
      { message: 'A task cannot be related to itself', path: ['relatedTaskIds'] },
    ]);
  }
}

/**
 * Authorize the caller against the target task and validate every referenced entity.
 *
 * @param ctx - Caller identity and org context.
 * @param id - Target task id.
 * @param body - Validated PATCH payload.
 * @returns The pre-mutation task row.
 */
export async function validateTaskPatchRefs(
  ctx: ActorCtx,
  id: string,
  body: TaskUpdateInput,
): Promise<TaskRow> {
  const { orgId, actorId } = ctx;
  // Load and authorize the target before resolving any mutation references. The grant cascade
  // is the authority for an existing task; `actorCtx.capabilities` remains only for
  // org-scoped creation, where there is no task target yet.
  const before = await loadTask(orgId, id);
  await assertTaskCapability(orgId, actorId, before, 'contribute');

  // Changing assignee/delegate requires `assign` capability (permissions §2).
  if (body.assigneeId !== undefined || body.delegateId !== undefined) {
    await assertTaskCapability(orgId, actorId, before, 'assign');
  }

  // Tenant isolation: every re-pointed reference must live in the caller's org.
  await assertRefInOrg(actor, orgId, body.assigneeId, 'Assignee not found');
  await assertRefInOrg(actor, orgId, body.delegateId, 'Delegate not found');
  await assertRefInOrg(project, orgId, body.projectId, 'Project not found');
  await assertRefInOrg(program, orgId, body.programId, 'Program not found');
  await assertTaskTemplate(orgId, actorId, body.templateId);

  // Effective project for milestone scoping: the incoming `projectId` when the patch
  // re-points the task, otherwise its current one — loaded lazily, only when a
  // non-null `milestoneId` is actually being set and the patch doesn't already carry
  // a `projectId` to check against.
  const effectiveProjectId =
    body.milestoneId == null
      ? undefined
      : body.projectId !== undefined
        ? body.projectId
        : before.projectId;
  await assertMilestoneInOrg(orgId, body.milestoneId, effectiveProjectId);
  await validateParentAndRelatedLinks(orgId, actorId, id, body);
  return before;
}

function copyDefinedDirectFields(target: TaskInsertPatch, source: TaskUpdateInput): void {
  const entries = DIRECT_PATCH_FIELDS.flatMap((field) => {
    const value = source[field];
    return value !== undefined ? ([[field, value]] as const) : [];
  });
  Object.assign(target, Object.fromEntries(entries));
}

function normalizeTaskProgramSource(
  patch: TaskInsertPatch,
  current: Pick<TaskRow, 'projectId'>,
): TaskInsertPatch {
  if (patch.projectId != null) {
    return { ...patch, programId: null };
  }
  if (patch.programId != null && patch.projectId === undefined && current.projectId !== null) {
    return { ...patch, projectId: null, milestoneId: null };
  }
  return patch;
}

/**
 * Construct the sparse column patch for a task update, including released milestones and dates.
 *
 * @param before - Pre-mutation task row.
 * @param body - Validated PATCH payload.
 * @param statePatch - Resolved workflow state transition, if `state` is changing.
 * @returns Column values to apply to the task row.
 */
export async function buildTaskRowPatch(
  before: TaskRow,
  body: TaskUpdateInput,
  statePatch: ResolvedStatePatch | undefined,
): Promise<TaskInsertPatch> {
  // Re-filing a task under another project releases a milestone that belongs to the old
  // one, unless this same request names the milestone to use instead.
  const patch: TaskInsertPatch = {
    ...(await releasedMilestonePatch(before.milestoneId, body)),
  };
  copyDefinedDirectFields(patch, body);
  if (statePatch !== undefined) {
    patch.statusId = statePatch.statusId;
    patch.state = statePatch.state;
    patch.completedAt = statePatch.completedAt;
    patch.canceledAt = statePatch.canceledAt;
    patch.autoCompletedBySubtasks = false;
  }
  if (body.startDate !== undefined) {
    patch.startDate = body.startDate ? new Date(body.startDate) : null;
  }
  if (body.dueDate !== undefined) {
    patch.dueDate = body.dueDate ? new Date(body.dueDate) : null;
  }
  return normalizeTaskProgramSource(patch, before);
}

async function lockAndAuthorizePatchTarget(
  tx: TaskTransaction,
  input: ApplyTaskPatchInput,
): Promise<TaskRow> {
  const { ctx, id, body, patchRelatedTaskIds } = input;
  const { orgId, actorId } = ctx;
  // Both sides of a replacement are locked before reading its edge snapshot. The same
  // canonical order for `A → B` and `B → A` prevents each request from holding one endpoint
  // while waiting on the other, and makes the unique canonical-pair insert serializable.
  const lockTaskIds = [id, ...(patchRelatedTaskIds ?? [])].sort();
  const lockedTasks = await tx
    .select()
    .from(task)
    .where(
      and(eq(task.organizationId, orgId), isNull(task.archivedAt), inArray(task.id, lockTaskIds)),
    )
    .orderBy(asc(task.id))
    .for('update');
  if (lockedTasks.length !== lockTaskIds.length) throw new NotFoundError('Task not found');
  const current = lockedTasks.find((candidate) => candidate.id === id);
  if (!current) throw new NotFoundError('Task not found');

  await assertTaskCapability(orgId, actorId, current, 'contribute', tx);
  if (body.assigneeId !== undefined || body.delegateId !== undefined) {
    await assertTaskCapability(orgId, actorId, current, 'assign', tx);
  }
  await detachTaskAssigneeEdit(orgId, id, body.assigneeId, tx);

  const newParentId = body.parentTaskId ?? null;
  if (newParentId !== null) {
    const activeTasks = await tx
      .select({ id: task.id, parentTaskId: task.parentTaskId })
      .from(task)
      .where(and(eq(task.organizationId, orgId), isNull(task.archivedAt)));
    planTaskReparents(activeTasks, [{ taskId: id, parentTaskId: newParentId }], false);
  }
  return current;
}

/**
 * Execute the task update, relation replacements, cascades, and provenance inside SERIALIZABLE tx.
 *
 * @param input - Validated patch inputs.
 * @returns Committed task row and derived side-effect metadata.
 */
export async function applyTaskPatchInTx(input: ApplyTaskPatchInput): Promise<AppliedTaskPatch> {
  const { ctx, id, before, body, patch, statePatch, patchLabels, patchRelatedTaskIds } = input;
  const { orgId, actorId } = ctx;
  const where = and(eq(task.id, id), eq(task.organizationId, orgId), isNull(task.archivedAt));

  // The row, its replacement labels, and its undirected links form one mutation. Running
  // every non-empty PATCH at SERIALIZABLE also preserves the hierarchy's existing concurrent
  // reparenting guarantee. Related-link replacement reads its own snapshot, so a link added
  // after that snapshot cannot be deleted without being authorized on a retry.
  return serializableTx(async (tx) => {
    const blueprint = await prepareBlueprintReflow(tx, ctx, { kind: 'task', id }, body);
    await assertTeamCycle(tx, orgId, body.cycleId, before.teamId, body.cycleCadenceRevision);
    const current = await lockAndAuthorizePatchTarget(tx, input);

    const ownedPatch = normalizeTaskProgramSource(
      { ...patch, ...explicitBlueprintDatePatch(current, body) },
      current,
    );
    const updated =
      Object.keys(ownedPatch).length === 0
        ? current
        : (await tx.update(task).set(ownedPatch).where(where).returning())[0];
    if (!updated) throw new NotFoundError('Task not found');

    const timerStops = await closePatchTimers(tx, actorId, statePatch, current, updated);
    const relatedActivity = await replaceRelatedTasks(tx, {
      orgId,
      actorId,
      taskId: id,
      relatedTaskIds: patchRelatedTaskIds,
    });
    const labels = await replaceTaskLabelSet(tx, orgId, id, patchLabels);
    const parentTaskIds = [
      ...(statePatch === undefined ? [] : [updated.parentTaskId]),
      ...(body.parentTaskId === undefined ? [] : [current.parentTaskId, updated.parentTaskId]),
    ];
    const cascades = await applySubtaskCompletionPolicyForParents(tx, orgId, parentTaskIds);
    const blueprintResult = await applyBlueprintReflow(
      tx,
      blueprint,
      cascades.map((mutation) => mutation.after.id),
    );
    await recordTaskPatch(tx, {
      orgId,
      actorId,
      before: current,
      after: updated,
      cascades,
      related: relatedActivity,
      labels,
      derived: blueprintResult.changes,
    });
    return { row: updated, cascades, relatedActivity, timerStops, blueprintResult };
  });
}

/**
 * Publish post-commit stream events, activity ledger entries, search indexing, and cascades.
 *
 * @param input - Committed patch result and pre-mutation context.
 */
export async function publishTaskPatchEffects(input: PublishTaskPatchEffectsInput): Promise<void> {
  const { ctx, before, body, statePatch, committed } = input;
  const { orgId, actorId } = ctx;
  const { row, cascades, relatedActivity, timerStops, blueprintResult } = committed;

  await finishBlueprintReflow(orgId, blueprintResult);

  // Stream: a state transition (completed when it landed terminal) and/or a reassignment.
  const subject = { type: 'task', id: row.id, title: row.title };
  // Stamped now and written after the response: the caller reads neither event back.
  const occurredAt = new Date();
  if (!sameTaskTerminalState(before, row)) {
    deferAfterResponse('task-state-event', () =>
      emitEvent({
        organizationId: orgId,
        kind: row.completedAt ? 'completed' : 'status_change',
        actorId,
        occurredAt,
        title: row.title,
        subject,
        detail: { schema: 'docket.state_change', fromState: before.state, toState: row.state },
      }),
    );
  }
  if (body.assigneeId) {
    deferAfterResponse('task-assignment-event', () =>
      emitEvent({
        organizationId: orgId,
        kind: 'assignment',
        actorId,
        occurredAt,
        title: row.title,
        subject,
      }),
    );
  }

  // Ledger: one entry per field that actually moved. The diff is computed from the pre-image
  // read above, so a field re-sent at its current value records nothing.
  await recordTaskChanges(
    {
      organizationId: orgId,
      taskId: row.id,
      title: row.title,
      actorId,
      changes: [
        ...(await resolveTaskChangeLabels(orgId, diffTaskFields(before, row))),
        ...relatedActivity.map((relatedTask) => ({
          field: 'relatedTask',
          label: 'Related task',
          from: relatedTask.linked ? null : relatedTask.title,
          to: relatedTask.linked ? relatedTask.title : null,
        })),
      ],
    },
    { announceAfterResponse: true },
  );
  for (const relatedTask of relatedActivity) {
    await recordTaskChanges(
      {
        organizationId: orgId,
        taskId: relatedTask.taskId,
        title: relatedTask.title,
        actorId,
        changes: [
          {
            field: 'relatedTask',
            label: 'Related task',
            from: relatedTask.linked ? null : row.title,
            to: relatedTask.linked ? row.title : null,
          },
        ],
      },
      { announceAfterResponse: true },
    );
  }

  await finishTaskPatch({
    orgId,
    actorId,
    row,
    completedAt: statePatch?.completedAt,
    timerStops,
    cascades,
    proseChanged: before.description !== row.description,
  });
}
