/** Planning usage data: every deferral, removal, carryover and completion is recorded privately. */
import { addDays, localDateString } from '@docket/planning/zoned-time';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import type dailyPlanRouter from '../../src/routes/daily-plan';
import type dailyPlanDeferRouter from '../../src/routes/daily-plan-defer';
import type dailyPlanReviewRouter from '../../src/routes/daily-plan-review';
import type planningStatsRouter from '../../src/routes/planning-stats';
import type { loadSchedulingPreferences as LoadPreferences } from '../../src/services/scheduling/repository';
import {
  appWithSession,
  fakeSession,
  getDb,
  seedBaseOrg,
  seedStatuses,
  seedUserWithHub,
} from '../support/routes-harness';

let schema: typeof DbModule;
let dailyPlan: typeof dailyPlanRouter;
let defer: typeof dailyPlanDeferRouter;
let review: typeof dailyPlanReviewRouter;
let stats: typeof planningStatsRouter;
let loadSchedulingPreferences: typeof LoadPreferences;

beforeAll(async () => {
  schema = await getDb();
  dailyPlan = (await import('../../src/routes/daily-plan')).default;
  defer = (await import('../../src/routes/daily-plan-defer')).default;
  review = (await import('../../src/routes/daily-plan-review')).default;
  stats = (await import('../../src/routes/planning-stats')).default;
  loadSchedulingPreferences = (await import('../../src/services/scheduling/repository'))
    .loadSchedulingPreferences;
});

const headers = { 'content-type': 'application/json' };

interface Planner {
  userId: string;
  hubId: string;
  orgId: string;
  taskIds: string[];
  today: string;
  plan: ReturnType<typeof appWithSession>;
  defer: ReturnType<typeof appWithSession>;
  review: ReturnType<typeof appWithSession>;
  stats: ReturnType<typeof appWithSession>;
}

/** A person with a Hub, a workspace, and `count` visible tasks. */
async function seedPlanner(name: string, count: number): Promise<Planner> {
  const userId = await seedUserWithHub(schema.db, schema, name);
  const { orgId, teamId } = await seedBaseOrg(schema.db, schema);
  await schema.db
    .insert(schema.actor)
    .values({ organizationId: orgId, kind: 'human', displayName: name, userId });
  const statusId = await seedStatuses(schema.db, schema, orgId);
  const rows = await schema.db
    .insert(schema.task)
    .values(
      Array.from({ length: count }, (_, index) => ({
        organizationId: orgId,
        teamId,
        title: `${name} task ${String(index + 1)}`,
        state: 'todo' as const,
        statusId: statusId('task', 'todo'),
        visibility: 'public' as const,
      })),
    )
    .returning({ id: schema.task.id });
  const [hubRow] = await schema.db
    .select({ id: schema.hub.id })
    .from(schema.hub)
    .where(eq(schema.hub.userId, userId));
  if (!hubRow) throw new Error('Hub missing');
  const { timezone } = await loadSchedulingPreferences(schema.db, hubRow.id);
  const session = fakeSession(userId);
  return {
    userId,
    hubId: hubRow.id,
    orgId,
    taskIds: rows.map((row) => row.id),
    today: localDateString(new Date(), timezone),
    plan: appWithSession(dailyPlan, session),
    defer: appWithSession(defer, session),
    review: appWithSession(review, session),
    stats: appWithSession(stats, session),
  };
}

/** Save a draft selecting `taskIds` for `date`. */
async function saveDraft(p: Planner, date: string, taskIds: string[]): Promise<Response> {
  return p.plan.request(`/day/${date}/draft`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      draft: {
        date,
        finishAt: `${date}T22:00:00.000Z`,
        mainTaskId: null,
        tasks: taskIds.map((taskId, sort) => ({
          taskId,
          organizationId: p.orgId,
          plannedMinutes: 30,
          sort,
        })),
        sessions: [],
      },
      resumeStep: 'plan_today',
    }),
  });
}

async function deferTask(p: Planner, date: string, taskId: string, targetDate: string) {
  return p.defer.request(`/day/${date}/defer`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ taskId, organizationId: p.orgId, targetDate }),
  });
}

async function events(p: Planner) {
  return schema.db
    .select()
    .from(schema.planningEvent)
    .where(eq(schema.planningEvent.hubId, p.hubId));
}

interface PlanningDayStat {
  date: string;
  planned: number;
  completed: number;
  deferred: number;
}

interface RepeatedlyDeferredTask {
  taskId: string;
  title: string | null;
  deferrals: number;
  dates: string[];
}

interface StatsBody {
  days: PlanningDayStat[];
  repeatedlyDeferred: RepeatedlyDeferredTask[];
}

async function readStats(p: Planner, days = 7): Promise<StatsBody> {
  const response = await p.stats.request(`/stats?days=${String(days)}`);
  expect(response.status).toBe(200);
  return (await response.json()) as StatsBody;
}

describe('planning usage data', () => {
  it('counts two deferrals out of five planned items on the day', async () => {
    const p = await seedPlanner('Deferrer', 5);
    expect((await saveDraft(p, p.today, p.taskIds)).status).toBe(200);
    expect((await p.plan.request(`/day/${p.today}/confirm`, { method: 'POST' })).status).toBe(200);

    const tomorrow = addDays(p.today, 1);
    for (const taskId of p.taskIds.slice(0, 2)) {
      const response = await deferTask(p, p.today, taskId, tomorrow);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ taskId, targetDate: tomorrow });
    }
    // The client saves its draft without the deferred work; that is the same deferral.
    expect((await saveDraft(p, p.today, p.taskIds.slice(2))).status).toBe(200);

    const day = (await readStats(p)).days.find((entry) => entry.date === p.today);
    expect(day).toEqual({ date: p.today, planned: 5, completed: 0, deferred: 2 });
    const kinds = (await events(p)).map((event) => event.kind).sort();
    expect(kinds).toEqual(['deferred', 'deferred']);
    const items = await schema.db
      .select()
      .from(schema.dailyPlanItem)
      .where(eq(schema.dailyPlanItem.date, tomorrow));
    expect(items.filter((item) => item.hubId === p.hubId)).toHaveLength(2);
  });

  it('lists a task deferred on three days as repeatedly deferred', async () => {
    const p = await seedPlanner('Repeat', 2);
    const [target, once] = p.taskIds as [string, string];
    for (const offset of [-2, -1, 0]) {
      const date = addDays(p.today, offset);
      expect((await deferTask(p, date, target, addDays(date, 1))).status).toBe(200);
    }
    expect((await deferTask(p, p.today, once, addDays(p.today, 1))).status).toBe(200);
    // Deferring the same task twice to the same day still adds it there once.
    expect((await deferTask(p, p.today, once, addDays(p.today, 1))).status).toBe(200);

    const body = await readStats(p);
    expect(body.repeatedlyDeferred).toEqual([
      {
        taskId: target,
        organizationId: p.orgId,
        title: 'Repeat task 1',
        deferrals: 3,
        dates: [addDays(p.today, -2), addDays(p.today, -1), p.today],
      },
    ]);
    expect(body.days).toHaveLength(7);
  });

  it('records a removal when a draft drops a task that was not deferred', async () => {
    const p = await seedPlanner('Remover', 2);
    await saveDraft(p, p.today, p.taskIds);
    await saveDraft(p, p.today, p.taskIds.slice(1));
    const recorded = await events(p);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      kind: 'removed',
      taskId: p.taskIds[0],
      date: p.today,
      userId: p.userId,
      destinationDate: null,
    });
  });

  it('records a completion when a plan item is marked done, once', async () => {
    const p = await seedPlanner('Finisher', 1);
    const created = await p.plan.request('/', {
      method: 'POST',
      headers,
      body: JSON.stringify({ refTaskId: p.taskIds[0], refOrganizationId: p.orgId, date: p.today }),
    });
    const { id } = (await created.json()) as { id: string };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await p.plan.request(`/${id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status: 'done' }),
      });
    }
    expect((await events(p)).map((event) => event.kind)).toEqual(['completed']);
    expect((await readStats(p)).days.at(-1)).toMatchObject({ planned: 1, completed: 1 });
  });

  it('records review decisions as deferrals and carryovers against the earlier day', async () => {
    const p = await seedPlanner('Reviewer', 2);
    const yesterday = addDays(p.today, -1);
    const items = await schema.db
      .insert(schema.dailyPlanItem)
      .values(
        p.taskIds.map((taskId) => ({
          hubId: p.hubId,
          date: yesterday,
          refOrganizationId: p.orgId,
          refTaskId: taskId,
        })),
      )
      .returning({ id: schema.dailyPlanItem.id, refTaskId: schema.dailyPlanItem.refTaskId });
    const later = addDays(p.today, 3);
    const response = await p.review.request(`/day/${p.today}/review`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        decisions: [
          { planItemId: items[0]?.id, action: 'another', targetDate: later },
          { planItemId: items[1]?.id, action: 'today' },
        ],
      }),
    });
    expect(response.status).toBe(200);
    const recorded = await events(p);
    expect(
      recorded.map(({ kind, date, destinationDate }) => ({ kind, date, destinationDate })),
    ).toEqual(
      expect.arrayContaining([
        { kind: 'deferred', date: yesterday, destinationDate: later },
        { kind: 'carried_over', date: yesterday, destinationDate: p.today },
      ]),
    );
  });

  it('keeps stats private to the person and rejects invalid deferrals', async () => {
    const owner = await seedPlanner('Owner', 1);
    const other = await seedPlanner('Other', 1);
    const [ownerTask] = owner.taskIds as [string];
    await deferTask(owner, owner.today, ownerTask, addDays(owner.today, 1));

    const otherStats = await readStats(other);
    expect(otherStats.days.every((day) => day.deferred === 0 && day.planned === 0)).toBe(true);
    expect((await deferTask(other, other.today, ownerTask, addDays(other.today, 1))).status).toBe(
      404,
    );
    expect((await deferTask(owner, owner.today, ownerTask, owner.today)).status).toBe(422);
    expect((await events(other)).length).toBe(0);
  });

  it('persists added, reopened, and timeboxed plan_day edit events without skewing stats', async () => {
    const p = await seedPlanner('Editor', 1);
    const [taskId] = p.taskIds as [string];
    const { recordEditEvent } = await import('../../src/mcp/plan-patterns');
    const base = { hubId: p.hubId, userId: p.userId, orgId: p.orgId, date: p.today };

    await recordEditEvent({ ...base, edit: { action: 'add', taskId } });
    await recordEditEvent({
      ...base,
      edit: {
        action: 'timebox',
        taskId,
        startsAt: `${p.today}T14:00:00.000Z`,
        endsAt: `${p.today}T15:00:00.000Z`,
      },
    });
    await recordEditEvent({ ...base, edit: { action: 'reopen', taskId } });
    await recordEditEvent({ ...base, edit: { action: 'reorder', taskId, sort: 0 } });

    expect((await events(p)).map((event) => event.kind).sort()).toEqual([
      'added',
      'reopened',
      'timeboxed',
    ]);
    const day = (await readStats(p)).days.find((entry) => entry.date === p.today);
    expect(day).toEqual({ date: p.today, planned: 1, completed: 0, deferred: 0 });
  });
});
