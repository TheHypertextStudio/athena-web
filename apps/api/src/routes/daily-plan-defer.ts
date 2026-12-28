/** Defer one planned task to a later day, or undo that. */
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { AuthError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam } from '../lib/validate';
import { deferDayTask, resolveHubId, undoDayDeferral } from '../services/daily-plan/service';
import { DeferralReason } from '../services/task-deferral';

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
      const hubId = await resolveHubId(userId);
      const result = await deferDayTask({
        userId,
        hubId,
        date,
        taskId: body.taskId,
        organizationId: body.organizationId,
        targetDate: body.targetDate,
        reason: body.reason,
      });
      return ok(c, output, result);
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
      const hubId = await resolveHubId(session.user.id);
      await undoDayDeferral({ userId: session.user.id, hubId, date, taskId });
      return c.body(null, 204);
    },
  );

export default dailyPlanDeferRouter;
