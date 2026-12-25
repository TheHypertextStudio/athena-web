/** Defer one planned task to a later day, or undo that. */
import { db, hub } from '@docket/db';
import { localDateString } from '@docket/planning/zoned-time';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { AuthError, ConflictError, NotFoundError, ValidationError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam } from '../lib/validate';
import { resolveResourceAccess, resourceAccessKey } from '../permissions/resource-access';
import { findDeferralDay } from '../services/deferral-day';
import { loadDeferralFriction } from '../services/deferral-history';
import { loadSchedulingPreferences } from '../services/scheduling/repository';
import { DeferralReason, deferTask, undoTaskDeferral } from '../services/task-deferral';

const param = z.object({ date: z.iso.date() });
const deferralParam = param.extend({ taskId: z.string().min(1) });
const input = z.object({
  taskId: z.string().min(1),
  organizationId: z.string().min(1),
  targetDate: z.iso
    .date()
    .optional()
    .describe('The later day the task moves to. Leave it out to use the next workday with room.'),
  reason: DeferralReason.optional().describe(
    'Why the task is moving. Posted on the task as a comment.',
  ),
});
const output = z.object({
  taskId: z.string(),
  date: z.iso.date(),
  targetDate: z.iso.date().describe('The day the task moved to.'),
  planItemId: z.string().describe('The plan item on the target day.'),
  friction: z.object({
    level: z.enum(['none', 'warn', 'reason_required']),
    heavyDays: z
      .number()
      .int()
      .nonnegative()
      .describe('Of the last five days, how many deferred more than 30% of their work.'),
  }),
});

/** The caller's Hub, or a 404 when they have none. */
async function requireHub(userId: string): Promise<string> {
  const [person] = await db.select({ id: hub.id }).from(hub).where(eq(hub.userId, userId)).limit(1);
  if (!person) throw new NotFoundError('Hub not found');
  return person.id;
}

/** Move work to a later day, recording the deferral; and bring it back. */
const dailyPlanDeferRouter = new Hono<AppEnv>()
  .post(
    '/day/:date/defer',
    apiDoc({
      tag: 'DailyPlan',
      summary: 'Defer planned work to a later day',
      response: output,
      description: `Put a visible task on a later day and record that it was deferred from this one. Leave out \`targetDate\` to move it to the next workday with room for its planned minutes, which also takes it off this day unless the day's plan is accepted. With \`targetDate\` the day is unchanged and the client saves its draft without the task.

\`friction\` says what the deferral asks of the person using the configurable defaults in \`domains/planning/src/deferral.ts\` (pending decision D6). \`warn\` means more than 30% of the work was deferred on at least three of the last five days. From a task's third deferral a request without \`targetDate\` needs a \`reason\`, and returns **409 (\`defer_reason_required\`)** without one. The reason is posted on the task as a comment when the caller can contribute to it. Deferrals feed the private planning stats at \`GET /v1/me/planning/stats\`.`,
    }),
    zParam(param),
    zJson(input),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const userId = session.user.id;
      const { date } = c.req.valid('param');
      const body = c.req.valid('json');
      if (body.targetDate !== undefined && body.targetDate <= date) {
        throw new ValidationError([{ path: ['targetDate'], message: 'Choose a later date' }]);
      }
      const hubId = await requireHub(userId);
      const { taskId, organizationId } = body;
      const ref = { id: taskId, organizationId, kind: 'task' as const };
      const access = await resolveResourceAccess(userId, [ref]);
      if (!access.get(resourceAccessKey(ref))?.canView) throw new NotFoundError('Task not found');

      const friction = await loadDeferralFriction({ hubId, date, taskId });
      const chosenHere = body.targetDate === undefined;
      if (chosenHere && friction.level === 'reason_required' && !body.reason) {
        throw new ConflictError('This deferral needs a reason', 'defer_reason_required');
      }
      const { timezone } = await loadSchedulingPreferences(db, hubId);
      const targetDate =
        body.targetDate ??
        (await findDeferralDay({
          userId,
          hubId,
          timezone,
          date,
          today: localDateString(new Date(), timezone),
          taskId,
        }));
      const planItemId = await deferTask({
        userId,
        hubId,
        date,
        taskId,
        organizationId,
        targetDate,
        clearSource: chosenHere,
        reason: body.reason ?? null,
      });
      return ok(c, output, { taskId, date, targetDate, planItemId, friction });
    },
  )
  .delete(
    '/day/:date/deferrals/:taskId',
    apiDoc({
      tag: 'DailyPlan',
      summary: 'Undo a deferral',
      status: 204,
      description:
        'Bring a task back to the day it was deferred from and forget the deferral. A timebox it had is not restored, and a reason already posted on the task stays. On a day with a saved draft the client adds the task back to the draft. Returns 404 when the task was not deferred from that day.',
    }),
    zParam(deferralParam),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { date, taskId } = c.req.valid('param');
      const hubId = await requireHub(session.user.id);
      await undoTaskDeferral({ userId: session.user.id, hubId, date, taskId });
      return c.body(null, 204);
    },
  );

export default dailyPlanDeferRouter;
