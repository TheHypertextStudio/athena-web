/** Organization-scoped transactional object commands and conflict-safe receipt replay. */
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import {
  ObjectCommandReplayAccessIn,
  ObjectCommandReplayAccessResult,
  ObjectCommandRequest,
  ObjectCommandResult,
} from '../contracts/object-command';
import type { AppEnv } from '../context';
import { PayloadTooLargeError } from '../error';
import { MAX_OBJECT_COMMAND_BYTES } from '../lib/http-limits';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import * as taskState from '../lib/task-state';
import { zJson } from '../lib/validate';

import { executeForward } from './object-commands/forward';
import { executeReplay } from './object-commands/replay';
import { checkReplayAccess } from './object-commands/replay-access';
import { ownedValidation, scheduleCommandEffects } from './object-commands/shared';

/** POST endpoints for replay access checks and transactional object commands. */
const objectCommands = new Hono<AppEnv>()
  .post(
    '/replay-access',
    bodyLimit({
      maxSize: MAX_OBJECT_COMMAND_BYTES,
      onError: () => {
        throw new PayloadTooLargeError(MAX_OBJECT_COMMAND_BYTES);
      },
    }),
    apiDoc({
      tag: 'Objects',
      summary: 'Check current access to replay an object command',
      response: ObjectCommandReplayAccessResult,
      description:
        'Check whether the signed-in actor may undo or redo every change in a prior command receipt. The response reports access without changing any Task, Project, relation, timer, or receipt. Use this immediately before showing an undo or redo action because access can change after the original command.',
    }),
    zJson(ObjectCommandReplayAccessIn),
    async (c) => {
      const { direction, receipt } = c.req.valid('json');
      const { orgId, actorId } = c.get('actorCtx');
      return ok(
        c,
        ObjectCommandReplayAccessResult,
        await checkReplayAccess(orgId, actorId, direction, receipt),
      );
    },
  )
  .post(
    '/',
    bodyLimit({
      maxSize: MAX_OBJECT_COMMAND_BYTES,
      onError: () => {
        throw new PayloadTooLargeError(MAX_OBJECT_COMMAND_BYTES);
      },
    }),
    apiDoc({
      tag: 'Objects',
      summary: 'Apply, undo, or redo an object command',
      response: ObjectCommandResult,
      description:
        'Apply one bulk Task or Project edit, or replay a receipt returned by an earlier command. All requested object and relation changes succeed together or none are stored. The response includes the resulting objects and a receipt that can be sent back for undo or redo. `Idempotency-Key` must equal `commandId`; retry the same request with the same values after a lost response. Reusing either value for different work fails. Undo and redo fail when the targeted values no longer match the receipt, which prevents overwriting later edits. Changes may also stop active Task timers and queue follow-up notifications or integration work.',
    }),
    zJson(ObjectCommandRequest),
    async (c) => {
      const request = c.req.valid('json');
      const key = c.req.header('Idempotency-Key');
      if (key !== request.commandId)
        throw ownedValidation('Idempotency-Key must match commandId', ['commandId']);
      const { orgId, actorId } = c.get('actorCtx');
      const idempotencyClaim = c.get('idempotencyClaim');
      const execution =
        'direction' in request
          ? await executeReplay(orgId, actorId, request, idempotencyClaim)
          : await executeForward(orgId, actorId, request, idempotencyClaim);
      if (idempotencyClaim) c.set('idempotencyCompleted', true);
      await taskState.emitCompletedTaskTimerStops(execution.effects.timerStops);
      scheduleCommandEffects();
      return ok(c, ObjectCommandResult, execution.result);
    },
  );

export default objectCommands;
