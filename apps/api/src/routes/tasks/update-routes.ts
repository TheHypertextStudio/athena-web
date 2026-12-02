/**
 * `@docket/api` — Task update route (`PATCH /:id`).
 */
import { TaskOut, TaskUpdate } from '@docket/work/task-model';
import { Hono } from 'hono';

import type { AppEnv } from '../../context';
import { labelsForSubject, resolveLabelSet } from '../../lib/labels';
import { ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { assertTaskWindowOrdered } from '../../lib/task-window';
import { zJson, zParam } from '../../lib/validate';
import { idParam, loadTask, resolveStateTransition, toOut } from '../task-helpers';

import {
  applyTaskPatchInTx,
  buildTaskRowPatch,
  publishTaskPatchEffects,
  validateTaskPatchRefs,
} from './update-helpers';

/** Chained task update sub-router mounted on the tasks router. */
export const taskUpdateRoutes = new Hono<AppEnv>().patch(
  '/:id',
  apiDoc({
    tag: 'Tasks',
    summary: 'Update a task',
    capability: 'contribute',
    response: TaskOut,
    description: `Update selected task fields. Omitted fields remain unchanged, and an empty body returns the task unchanged. Every referenced resource must be visible to the caller and belong to the same organization. A selected cycle must also belong to the task's team. A \`milestoneId\` must belong to the task's project; changing \`projectId\` without sending \`milestoneId\` clears a milestone that belongs to another project.

Changing \`assigneeId\` or \`delegateId\` requires \`assign\`; other changes require \`contribute\`. Set \`parentTaskId\` to make the task a subtask, or set it to null to move the task to the top level. A task cannot become its own parent or a child of one of its descendants. Docket checks the hierarchy while applying the change, so concurrent updates cannot create a cycle. When \`cycleCadenceRevision\` is present, a stale value returns 409 \`cadence_changed\` before Docket moves the task.

\`state\` must match a key in the team's \`workflowStates\`. Docket manages \`completedAt\` and \`canceledAt\` from that state. State and assignment changes add matching activity events. Use \`POST /:id/state\` when changing only the state.`,
  }),
  zParam(idParam),
  zJson(TaskUpdate),
  async (c) => {
    const ctx = c.get('actorCtx');
    const { orgId } = ctx;
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const before = await validateTaskPatchRefs(ctx, id, body);

    // The pre-image, read exactly once: it feeds both the state-transition resolve below and
    // the activity ledger's before/after diff, so recording history costs no extra read.
    // resolveStateTransition validates + derives timestamps; bypassing it would corrupt progress.
    const statePatch =
      body.state !== undefined
        ? await resolveStateTransition(orgId, before.teamId, body.state, before)
        : undefined;
    const patch = await buildTaskRowPatch(before, body, statePatch);

    // A labels-only body has an empty column patch but is not a no-op.
    const patchLabels =
      body.labels === undefined
        ? undefined
        : await resolveLabelSet(orgId, body.labels, { teamId: before.teamId });
    const patchRelatedTaskIds =
      body.relatedTaskIds === undefined ? undefined : [...body.relatedTaskIds].sort();

    // An empty body is a no-op. A labels-only or related-tasks-only request still needs the
    // same transaction as a row patch, because its joins are part of one task mutation.
    if (
      Object.keys(patch).length === 0 &&
      patchLabels === undefined &&
      patchRelatedTaskIds === undefined
    ) {
      const current = await loadTask(orgId, id);
      return ok(c, TaskOut, toOut(current, await labelsForSubject('task', orgId, id)));
    }

    // Date validity, second layer: the DTO checked the days this request carries against each
    // other; this checks them against the days already stored.
    assertTaskWindowOrdered(before, patch);

    const committed = await applyTaskPatchInTx({
      ctx,
      id,
      before,
      body,
      patch,
      statePatch,
      patchLabels,
      patchRelatedTaskIds,
    });
    await publishTaskPatchEffects({ ctx, before, body, statePatch, committed });

    return ok(
      c,
      TaskOut,
      toOut(committed.row, await labelsForSubject('task', orgId, committed.row.id)),
    );
  },
);
