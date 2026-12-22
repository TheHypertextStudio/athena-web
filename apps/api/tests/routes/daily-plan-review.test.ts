/** Reviewing unfinished earlier work: which decisions are refused, and what they leave alone. */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import type dailyPlanReviewRouter from '../../src/routes/daily-plan-review';
import {
  addMember,
  appWithSession,
  fakeSession,
  getDb,
  one,
  seedBaseOrg,
  seedTask,
  seedUserWithHub,
} from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let router!: typeof dailyPlanReviewRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  router = (await import('../../src/routes/daily-plan-review')).default;
});

const TODAY = '2026-09-22';
const YESTERDAY = '2026-09-21';
const TOMORROW = '2026-09-23';

/** A person with one task planned on `date`. */
async function planned(date: string) {
  const org = await seedBaseOrg(db, schema);
  const userId = await seedUserWithHub(db, schema, 'Planner');
  await addMember(db, schema, org.orgId, userId, 'owner');
  const task = await seedTask(db, schema, org.statusId, {
    organizationId: org.orgId,
    teamId: org.teamId,
    title: 'Renew the domain',
    state: 'todo',
  });
  const hub = one(await db.select().from(schema.hub).where(eq(schema.hub.userId, userId)));
  const item = one(
    await db
      .insert(schema.dailyPlanItem)
      .values({ hubId: hub.id, date, refOrganizationId: org.orgId, refTaskId: task.id })
      .returning({ id: schema.dailyPlanItem.id }),
  );
  return { userId, hubId: hub.id, itemId: item.id };
}

/** Save review decisions from today. */
function review(userId: string | null, decisions: unknown[]): Response | Promise<Response> {
  const app = appWithSession(router, userId === null ? null : fakeSession(userId));
  return app.request(`/day/${TODAY}/review`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decisions }),
  });
}

/** The days the person has something planned on. */
async function days(hubId: string): Promise<string[]> {
  const rows = await db
    .select({ date: schema.dailyPlanItem.date })
    .from(schema.dailyPlanItem)
    .where(eq(schema.dailyPlanItem.hubId, hubId));
  return rows.map((row) => row.date).sort();
}

describe('reviewing unfinished earlier work', () => {
  it('plans the task on the chosen day once, however often it is reviewed', async () => {
    const { userId, hubId, itemId } = await planned(YESTERDAY);
    const choice = { planItemId: itemId, action: 'another', targetDate: TOMORROW };

    expect(await (await review(userId, [choice])).json()).toEqual({ reviewed: 1 });
    expect((await review(userId, [choice])).status).toBe(200);

    expect(await days(hubId)).toEqual([YESTERDAY, TOMORROW]);
  });

  it('refuses a day that is not later, and the same item twice', async () => {
    const { userId, hubId, itemId } = await planned(YESTERDAY);
    const another = { planItemId: itemId, action: 'another' };

    expect((await review(userId, [{ ...another, targetDate: TODAY }])).status).toBe(422);
    expect((await review(userId, [another])).status).toBe(422);
    const twice = { planItemId: itemId, action: 'backlog' };
    expect((await review(userId, [twice, twice])).status).toBe(422);

    expect(await days(hubId)).toEqual([YESTERDAY]);
  });

  it('refuses work planned for today, and another person’s work', async () => {
    const current = await planned(TODAY);
    const earlier = await planned(YESTERDAY);
    const drop = (planItemId: string) => [{ planItemId, action: 'backlog' }];

    expect((await review(current.userId, drop(current.itemId))).status).toBe(404);
    expect((await review(current.userId, drop(earlier.itemId))).status).toBe(404);
  });

  it('refuses a task the person can no longer see', async () => {
    const { userId, itemId } = await planned(YESTERDAY);
    await db.delete(schema.actor).where(eq(schema.actor.userId, userId));

    const res = await review(userId, [{ planItemId: itemId, action: 'backlog' }]);

    expect(res.status).toBe(404);
  });

  it('needs a signed-in person, and does nothing when there is nothing to review', async () => {
    const { userId } = await planned(YESTERDAY);
    expect((await review(null, [])).status).toBe(401);
    expect(await (await review(userId, [])).json()).toEqual({ reviewed: 0 });
  });
});
