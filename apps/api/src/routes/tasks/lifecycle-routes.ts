/**
 * `@docket/api` — Task lifecycle routes (`POST /`, `POST /reparent`, `DELETE /:id`).
 *
 * Handles idempotent task creation, atomic hierarchy reparenting, and soft archiving.
 */
import { db, task } from '@docket/db';
import {
  TaskArchived,
  TaskCreate,
  TaskOut,
  TaskReparentBatchIn,
  TaskReparentBatchOut,
} from '@docket/work/task-model';
import { and, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';

import type { AppEnv } from '../../context';
import { NotFoundError } from '../../error';
import {
  captureIdempotencyBody,
  completeIdempotencyInTransaction,
  idempotencyFor,
} from '../../lib/idempotency';
import { labelsForSubject } from '../../lib/labels';
import { created, ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { originFor } from '../../lib/provenance/context';
import { recordTaskReparents, settleTaskArchive } from '../../lib/provenance/task-change-sets';
import { serializableTx } from '../../lib/serializable-tx';
import { finishTaskStateTransition } from '../../lib/task-state';
import { zJson, zParam } from '../../lib/validate';
import { deferWorkCreationEffects } from '../../lib/work-creation/effects';
import { createWorkInTransaction } from '../../lib/work-creation/service';
import { capabilityGuard } from '../../permissions/capability-guard';
import { reparentTasks } from '../../services/task-hierarchy';
import {
  assertTaskCapability,
  buildTaskViewFilter,
  idParam,
  loadTask,
  toOut,
} from '../task-helpers';

import { enqueueTaskSearchIndex } from './detail-loader';

/** Chained task creation, reparent, and archive sub-router mounted on the tasks router. */
export const taskLifecycleRoutes = new Hono<AppEnv>()
  .post(
    '/',
    capabilityGuard('contribute'),
    apiDoc({
      status: 201,
      tag: 'Tasks',
      summary: 'Create a task',
      capability: 'contribute',
      response: TaskOut,
      description: `Create a task in the organization. \`teamId\` is required, and the task uses that team's workflow. Every supplied reference, including \`assigneeId\`, \`projectId\`, \`cycleId\`, \`milestoneId\`, and \`parentTaskId\`, must identify a resource in the same organization. A cycle must also belong to the selected team. Invalid or inaccessible references return 404; a cycle from another team returns 409 \`cadence_changed\`.

When \`state\` is omitted, Docket uses the team's first workflow state. When the selected state is completed or canceled, Docket sets the matching terminal timestamp. \`priority\` defaults to \`none\`.

The new task appears in the organization's activity stream. An assigned task also produces an assignment event. Creating a task with \`assigneeId\` requires \`contribute\`; changing an existing task's assignee requires \`assign\`.

An optional \`Idempotency-Key\` is retained for 48 hours. Reuse it with the identical request after an uncertain response to recover the original task instead of creating a second one. A replay returns the task's current state and requires that the caller can still see it.`,
      extra: {
        'x-docket-idempotency': 'atomic-receipt',
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: false,
            description:
              'Reuse the same key and identical request after an uncertain result; retained for 48 hours.',
            schema: { type: 'string', minLength: 1 },
          },
        ],
      },
    }),
    captureIdempotencyBody,
    zJson(TaskCreate),
    async (c, next) => {
      await next();
      if (c.res.headers.get('Idempotency-Replayed') !== 'true') return;
      const { orgId, actorId } = c.get('actorCtx');
      const replayed = TaskOut.parse(await c.res.clone().json());
      const row = await loadTask(orgId, replayed.id);
      const canView = await buildTaskViewFilter(orgId, actorId);
      if (!canView(row)) throw new NotFoundError('Task not found');
      return created(c, TaskOut, toOut(row, await labelsForSubject('task', orgId, row.id)));
    },
    idempotencyFor('atomic-receipt'),
    async (c) => {
      const caller = c.get('actorCtx');
      const claim = c.get('idempotencyClaim');
      const command = {
        caller,
        kind: 'task' as const,
        body: c.req.valid('json'),
        invocation: { origin: originFor('create_task') },
      };
      const { result, body } = await serializableTx(async (tx) => {
        const createdWork = await createWorkInTransaction(tx, command);
        if (createdWork.root.kind !== 'task') {
          throw new Error('Work creation returned the wrong kind');
        }
        const taskBody = toOut(
          createdWork.root.row,
          await labelsForSubject('task', caller.orgId, createdWork.root.id, tx),
        );
        if (claim) {
          await completeIdempotencyInTransaction(tx, claim, {
            organizationId: caller.orgId,
            responseStatus: 201,
            responseBody: taskBody,
            responseHeaders: { 'content-type': 'application/json' },
          });
        }
        return { result: createdWork, body: taskBody };
      });
      if (claim) c.set('idempotencyCompleted', true);
      deferWorkCreationEffects(result.effects);
      return created(c, TaskOut, body);
    },
  )
  .post(
    '/reparent',
    capabilityGuard('contribute'),
    apiDoc({
      tag: 'Tasks',
      summary: 'Reparent tasks atomically',
      capability: 'contribute',
      response: TaskReparentBatchOut,
      description: `Assign one or more active tasks to new hierarchy parents as one atomic operation. Every subject and non-null parent must be an active task in the caller's organization; missing, archived, and cross-organization ids all return 404 without committing any assignment. The complete proposed hierarchy must remain acyclic or the whole request returns 409.

When \`preserveSelectedSubtrees\` is true, a selected task whose ancestor is also selected remains attached to that ancestor, so dragging a selected hierarchy moves the selected roots without flattening it. The response contains only committed roots and includes each previous parent assignment; clients can submit those values back with preservation disabled to implement an exact Undo. Requires \`contribute\`.`,
    }),
    zJson(TaskReparentBatchIn),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const result = await reparentTasks({
        organizationId: orgId,
        actorId,
        ...c.req.valid('json'),
      });
      await recordTaskReparents(orgId, actorId, result.moves);
      return ok(c, TaskReparentBatchOut, result);
    },
  )
  .delete(
    '/:id',
    apiDoc({
      tag: 'Tasks',
      summary: 'Archive a task',
      capability: 'contribute',
      response: TaskArchived,
      description: `Archive a task without deleting its history. Archived tasks no longer appear in active task lists, subtask lists, or the task graph. Requires \`contribute\`.

Archiving an already archived, inaccessible, or unknown task returns 404, so a repeated request does not return the first result. Child tasks and dependencies remain intact. Returns a {@link TaskArchived} acknowledgement with the task ID and archive time.`,
    }),
    zParam(idParam),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const target = await loadTask(orgId, id);
      await assertTaskCapability(orgId, actorId, target, 'contribute');
      const archivedAt = new Date();
      const result = await db.transaction(async (tx) => {
        const updated = await tx
          .update(task)
          .set({ archivedAt })
          .where(and(eq(task.id, id), eq(task.organizationId, orgId), isNull(task.archivedAt)))
          .returning();
        const row = updated[0];
        if (!row) throw new NotFoundError('Task not found');
        return settleTaskArchive(tx, { orgId, actorId, row });
      });
      const { row } = result;
      await enqueueTaskSearchIndex(orgId, row.id, 'delete');
      for (const cascade of result.cascades) {
        await finishTaskStateTransition({ actorId: null }, cascade);
      }
      return ok(c, TaskArchived, {
        id: row.id,
        /* v8 ignore next -- @preserve defensive: archivedAt was just set above */
        archivedAt: (row.archivedAt ?? archivedAt).toISOString(),
      });
    },
  );
