/** Defer one planned task to a later day and record the deferral. */
import { dailyPlanItem, db, hub } from '@docket/db';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { AuthError, NotFoundError, ValidationError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam } from '../lib/validate';
import { resolveResourceAccess, resourceAccessKey } from '../permissions/resource-access';
import { recordPlanningEvents } from '../services/planning-events';

const param = z.object({ date: z.iso.date() });
const input = z.object({
  taskId: z.string().min(1),
  organizationId: z.string().min(1),
  targetDate: z.iso.date().describe('The later day the task moves to.'),
});
const output = z.object({
  taskId: z.string(),
  date: z.iso.date(),
  targetDate: z.iso.date(),
  planItemId: z.string().describe('The plan item on the target day.'),
});

/** Add the task to the target day, once, and record the deferral in the same transaction. */
const dailyPlanDeferRouter = new Hono<AppEnv>().post(
  '/day/:date/defer',
  apiDoc({
    tag: 'DailyPlan',
    summary: 'Defer planned work to a later day',
    response: output,
    description:
      'Put a visible task on a later day and record that it was deferred from this one. The draft and accepted plan for this day are unchanged; the client saves its draft without the task. Deferrals feed the private planning stats at `GET /v1/me/planning/stats`.',
  }),
  zParam(param),
  zJson(input),
  async (c) => {
    const session = c.get('session');
    if (!session?.user) throw new AuthError();
    const userId = session.user.id;
    const { date } = c.req.valid('param');
    const body = c.req.valid('json');
    if (body.targetDate <= date) {
      throw new ValidationError([{ path: ['targetDate'], message: 'Choose a later date' }]);
    }
    const [person] = await db
      .select({ id: hub.id })
      .from(hub)
      .where(eq(hub.userId, userId))
      .limit(1);
    if (!person) throw new NotFoundError('Hub not found');
    const ref = { id: body.taskId, organizationId: body.organizationId, kind: 'task' as const };
    const access = await resolveResourceAccess(userId, [ref]);
    if (!access.get(resourceAccessKey(ref))?.canView) throw new NotFoundError('Task not found');

    const planItemId = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: dailyPlanItem.id })
        .from(dailyPlanItem)
        .where(
          and(
            eq(dailyPlanItem.hubId, person.id),
            eq(dailyPlanItem.date, body.targetDate),
            eq(dailyPlanItem.refTaskId, body.taskId),
          ),
        )
        .limit(1);
      const target =
        existing ??
        (
          await tx
            .insert(dailyPlanItem)
            .values({
              hubId: person.id,
              date: body.targetDate,
              refOrganizationId: body.organizationId,
              refTaskId: body.taskId,
            })
            .returning({ id: dailyPlanItem.id })
        )[0];
      /* v8 ignore next -- @preserve defensive: insert always returns a row */
      if (!target) throw new Error('daily plan item insert returned no row');
      await recordPlanningEvents(tx, [
        {
          hubId: person.id,
          userId,
          date,
          taskId: body.taskId,
          organizationId: body.organizationId,
          kind: 'deferred',
          destinationDate: body.targetDate,
        },
      ]);
      return target.id;
    });
    return ok(c, output, { taskId: body.taskId, date, targetDate: body.targetDate, planItemId });
  },
);

export default dailyPlanDeferRouter;
