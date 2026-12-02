/**
 * `@docket/api` — Task expansion routes (`POST /:id/expand` and `POST /:id/expand/undo`).
 */
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../../context';
import { ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { zJson, zParam } from '../../lib/validate';
import { capabilityGuard } from '../../permissions/capability-guard';
import { productCapabilityGuard } from '../../product-capability';
import { idParam } from '../task-helpers';

import { loadTaskDetail, TaskExpansionOut } from './detail-loader';
import { applyTaskExpansion } from './expansion-apply';
import { prepareTaskExpansion } from './expansion-prepare';
import { undoTaskExpansion } from './expansion-undo';

/** Chained task expansion and undo sub-router mounted on the tasks router. */
export const taskExpansionRoutes = new Hono<AppEnv>()
  .post(
    '/:id/expand',
    capabilityGuard('contribute'),
    productCapabilityGuard('athena'),
    apiDoc({
      tag: 'Tasks',
      summary: 'Expand a task description',
      capability: 'contribute',
      response: TaskExpansionOut,
      description:
        'Improve one existing task description in place. The task’s saved template guides structure, while written text and existing values remain authoritative. The response carries one opaque undo token when the expansion changed work.',
    }),
    zParam(idParam),
    zJson(z.object({}).strict()),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const prepared = await prepareTaskExpansion({
        orgId,
        actorId,
        userId: c.get('session')?.user.id ?? null,
        taskId: id,
      });
      const { updated, undoToken } = await applyTaskExpansion({
        orgId,
        actorId,
        taskId: id,
        prepared,
      });
      return ok(c, TaskExpansionOut, {
        task: await loadTaskDetail(orgId, actorId, updated.id, updated),
        undoToken,
      });
    },
  )
  .post(
    '/:id/expand/undo',
    capabilityGuard('contribute'),
    productCapabilityGuard('athena'),
    apiDoc({
      tag: 'Tasks',
      summary: 'Undo a task expansion',
      capability: 'contribute',
      response: TaskExpansionOut,
      description:
        'Reverse one task-description expansion when the caller owns its unused undo token and no tracked work changed afterward.',
    }),
    zParam(idParam),
    zJson(z.object({ undoToken: z.string().min(1) }).strict()),
    async (c) => {
      const caller = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const { undoToken } = c.req.valid('json');
      const restored = await undoTaskExpansion({ caller, taskId: id, undoToken });
      return ok(c, TaskExpansionOut, {
        task: await loadTaskDetail(caller.orgId, caller.actorId, id, restored),
        undoToken: null,
      });
    },
  );
