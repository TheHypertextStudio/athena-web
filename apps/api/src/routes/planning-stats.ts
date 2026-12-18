/** The caller's private planning usage data. */
import { db, hub } from '@docket/db';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { AuthError, NotFoundError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zQuery } from '../lib/validate';
import { PlanningStats, loadPlanningStats } from '../services/planning-events';
import { loadSchedulingPreferences } from '../services/scheduling/repository';

const query = z.object({
  days: z.coerce.number().int().min(1).max(90).default(14),
});

/** Per-day planned, completed and deferred counts, and tasks deferred more than once. */
const planningStatsRouter = new Hono<AppEnv>().get(
  '/stats',
  apiDoc({
    tag: 'DailyPlan',
    summary: 'Read planning usage stats',
    response: PlanningStats,
    description:
      "Return the caller's own planned, completed and deferred counts for each of the last `days` days (default 14, at most 90), ending today in their Hub timezone, plus the tasks deferred on two or more of those days. Only the caller can read this; workspace admins cannot.",
  }),
  zQuery(query),
  async (c) => {
    const session = c.get('session');
    if (!session?.user) throw new AuthError();
    const { days } = c.req.valid('query');
    const [person] = await db
      .select({ id: hub.id })
      .from(hub)
      .where(eq(hub.userId, session.user.id))
      .limit(1);
    if (!person) throw new NotFoundError('Hub not found');
    const { timezone } = await loadSchedulingPreferences(db, person.id);
    return ok(
      c,
      PlanningStats,
      await loadPlanningStats({ userId: session.user.id, hubId: person.id, timezone, days }),
    );
  },
);

export default planningStatsRouter;
