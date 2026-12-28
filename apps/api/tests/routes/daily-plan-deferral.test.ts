/** Deferring: Docket picks the day, repeated deferral asks for a reason, and Undo restores it. */
import { addDays, instantAt, localDateString } from '@docket/planning/zoned-time';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import type dailyPlanDeferRouter from '../../src/routes/daily-plan-defer';
import {
  appWithSession,
  fakeSession,
  getDb,
  seedBaseOrg,
  seedStatuses,
  seedUserWithHub,
} from '../support/routes-harness';

let schema: typeof DbModule;
let defer: typeof dailyPlanDeferRouter;

beforeAll(async () => {
  schema = await getDb();
  defer = (await import('../../src/routes/daily-plan-defer')).default;
});

/** A Monday far enough ahead that no test date has passed. */
const MONDAY = '2035-01-08';
const TIMEZONE = 'America/Los_Angeles';
const headers = { 'content-type': 'application/json' };

interface Planner {
  userId: string;
  hubId: string;
  orgId: string;
  actorId: string;
  taskIds: string[];
  app: ReturnType<typeof appWithSession>;
}

interface DeferReason {
  kind: string;
  note?: string;
}

interface DeferBody {
  organizationId?: string;
  targetDate?: string;
  reason?: DeferReason;
}

interface DeferFriction {
  level: string;
  heavyDays: number;
}

interface DeferOut {
  targetDate: string;
  planItemId: string;
  friction: DeferFriction;
}

/** A person with a workspace and `count` tasks estimated at `estimateMinutes`. */
async function seedPlanner(name: string, count: number, estimateMinutes = 60): Promise<Planner> {
  const userId = await seedUserWithHub(schema.db, schema, name);
  const { orgId, teamId } = await seedBaseOrg(schema.db, schema);
  const [member] = await schema.db
    .insert(schema.actor)
    .values({ organizationId: orgId, kind: 'human', displayName: name, userId })
    .returning({ id: schema.actor.id });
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
        estimateMinutes,
      })),
    )
    .returning({ id: schema.task.id });
  const [hubRow] = await schema.db
    .select({ id: schema.hub.id })
    .from(schema.hub)
    .where(eq(schema.hub.userId, userId));
  if (!hubRow || !member) throw new Error('Planner seed failed');
  await schema.db.insert(schema.grant).values({
    organizationId: orgId,
    subjectKind: 'actor',
    subjectId: member.id,
    resourceKind: 'organization',
    resourceId: orgId,
    capabilities: ['view', 'comment', 'contribute'],
    cascades: true,
  });
  return {
    userId,
    hubId: hubRow.id,
    orgId,
    actorId: member.id,
    taskIds: rows.map((row) => row.id),
    app: appWithSession(defer, fakeSession(userId)),
  };
}

/** Save the given weekdays as working days, from nine for `hours` hours. */
async function saveHours(p: Planner, weekdays: number[], hours: number): Promise<void> {
  await schema.db.insert(schema.schedulingPreference).values({
    hubId: p.hubId,
    timezone: TIMEZONE,
    windows: weekdays.map((weekday) => ({
      weekday,
      startMinute: 9 * 60,
      endMinute: (9 + hours) * 60,
      kind: 'desk' as const,
      label: null,
    })),
  });
}

async function plan(p: Planner, date: string, taskIds: string[]): Promise<void> {
  await schema.db.insert(schema.dailyPlanItem).values(
    taskIds.map((refTaskId, sort) => ({
      hubId: p.hubId,
      date,
      refOrganizationId: p.orgId,
      refTaskId,
      sort,
    })),
  );
}

async function planned(p: Planner, date: string): Promise<string[]> {
  const rows = await schema.db
    .select({ id: schema.dailyPlanItem.refTaskId })
    .from(schema.dailyPlanItem)
    .where(and(eq(schema.dailyPlanItem.hubId, p.hubId), eq(schema.dailyPlanItem.date, date)));
  return rows.map((row) => row.id);
}

async function request(p: Planner, date: string, taskId: string, body: DeferBody = {}) {
  return p.app.request(`/day/${date}/defer`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ taskId, organizationId: p.orgId, ...body }),
  });
}

async function deferOk(p: Planner, date: string, taskId: string, body: DeferBody = {}) {
  const response = await request(p, date, taskId, body);
  expect(response.status).toBe(200);
  return (await response.json()) as DeferOut;
}

async function undo(p: Planner, date: string, taskId: string): Promise<number> {
  const path = `/day/${date}/deferrals/${taskId}`;
  return (await p.app.request(path, { method: 'DELETE' })).status;
}

async function commentsOn(taskId: string) {
  return schema.db
    .select({ body: schema.comment.body, authorId: schema.comment.authorId })
    .from(schema.comment)
    .where(eq(schema.comment.subjectId, taskId));
}

describe('where deferred work goes', () => {
  it('fills each workday of a week before moving on, and skips the weekend', async () => {
    const p = await seedPlanner('Weekly', 8);
    // One hour a day, so every day holds exactly one of the one-hour tasks.
    await saveHours(p, [1, 2, 3, 4, 5], 1);
    await plan(p, MONDAY, p.taskIds);
    const days: string[] = [];
    for (const taskId of p.taskIds.slice(0, 6)) {
      days.push((await deferOk(p, MONDAY, taskId)).targetDate);
    }
    expect(days).toEqual([
      '2035-01-09',
      '2035-01-10',
      '2035-01-11',
      '2035-01-12',
      '2035-01-15',
      '2035-01-16',
    ]);
    expect(await planned(p, MONDAY)).toEqual(p.taskIds.slice(6));
    expect(await planned(p, '2035-01-09')).toEqual([p.taskIds[0]]);
  });

  it('skips a day whose calendar leaves too little room', async () => {
    const p = await seedPlanner('Meetings', 1);
    await saveHours(p, [1, 2, 3, 4, 5], 2);
    const [layer] = await schema.db
      .insert(schema.calendarLayer)
      .values({ userId: p.userId, sourceKind: 'native_blocks', title: 'Docket' })
      .returning({ id: schema.calendarLayer.id });
    if (!layer) throw new Error('Layer seed failed');
    await schema.db.insert(schema.calendarItem).values({
      userId: p.userId,
      layerId: layer.id,
      kind: 'native_event',
      title: 'Offsite',
      startsAt: instantAt('2035-01-09', 9 * 60 + 30, TIMEZONE),
      endsAt: instantAt('2035-01-09', 11 * 60, TIMEZONE),
    });
    await plan(p, MONDAY, p.taskIds);
    expect((await deferOk(p, MONDAY, p.taskIds[0] ?? '')).targetDate).toBe('2035-01-10');
  });

  it('uses Monday to Friday when no working hours are saved', async () => {
    const p = await seedPlanner('Unset', 1);
    const friday = addDays(MONDAY, 4);
    await plan(p, friday, p.taskIds);
    expect((await deferOk(p, friday, p.taskIds[0] ?? '')).targetDate).toBe(addDays(MONDAY, 7));
  });

  it('uses the roomiest day for work longer than any day', async () => {
    const p = await seedPlanner('Long', 1, 600);
    await saveHours(p, [1, 2, 3, 4, 5], 2);
    await plan(p, MONDAY, p.taskIds);
    expect((await deferOk(p, MONDAY, p.taskIds[0] ?? '')).targetDate).toBe('2035-01-09');
  });

  it('never moves unfinished work from an earlier day to a day that has passed', async () => {
    const p = await seedPlanner('Late', 1);
    const past = '2024-03-04';
    await plan(p, past, p.taskIds);
    const { targetDate } = await deferOk(p, past, p.taskIds[0] ?? '');
    expect(targetDate >= localDateString(new Date(), 'UTC')).toBe(true);
  });
});

describe('repeated deferral', () => {
  it('asks for a reason on the third day a task is deferred and posts it on the task', async () => {
    const p = await seedPlanner('Habit', 1);
    const [taskId] = p.taskIds as [string];
    await plan(p, MONDAY, [taskId]);
    const second = (await deferOk(p, MONDAY, taskId)).targetDate;
    const third = (await deferOk(p, second, taskId)).targetDate;

    const refused = await request(p, third, taskId);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'defer_reason_required' });
    expect(await planned(p, third)).toEqual([taskId]);
    expect(await commentsOn(taskId)).toEqual([]);

    const moved = await deferOk(p, third, taskId, {
      reason: { kind: 'blocked', note: 'Waiting on the vendor.' },
    });
    expect(moved).toMatchObject({
      targetDate: '2035-01-11',
      friction: { level: 'reason_required' },
    });
    expect(await commentsOn(taskId)).toEqual([
      {
        body: 'Deferred to Thursday, January 11. Blocked. Waiting on the vendor.',
        authorId: p.actorId,
      },
    ]);
  });

  it('still lets a client that names the day finish the move', async () => {
    const p = await seedPlanner('Explicit', 1);
    const [taskId] = p.taskIds as [string];
    let last: DeferOut | null = null;
    for (const offset of [0, 1, 2]) {
      const date = addDays(MONDAY, offset);
      last = await deferOk(p, date, taskId, { targetDate: addDays(date, 1) });
    }
    expect(last?.friction.level).toBe('reason_required');
  });

  it('requires words with the Other reason', async () => {
    const p = await seedPlanner('Other', 1);
    const [taskId] = p.taskIds as [string];
    expect((await request(p, MONDAY, taskId, { reason: { kind: 'other' } })).status).toBe(422);
  });

  it('warns once a third day in five loses more than 30% of its work, and not before', async () => {
    const p = await seedPlanner('Pattern', 15);
    const levels: string[] = [];
    for (const offset of [0, 1, 2]) {
      const date = addDays(MONDAY, offset);
      const day = p.taskIds.slice(offset * 5, offset * 5 + 5);
      await plan(p, date, day);
      for (const taskId of day.slice(0, 2)) {
        const { friction } = await deferOk(p, date, taskId, { targetDate: addDays(MONDAY, 21) });
        levels.push(`${friction.level} ${String(friction.heavyDays)}`);
      }
    }
    // One of five is 20%; the second deferral of a day makes it 40%.
    expect(levels).toEqual(['none 0', 'none 1', 'none 1', 'none 2', 'none 2', 'warn 3']);
  });
});

describe('undoing a deferral', () => {
  it('puts the task back in its place and forgets the deferral', async () => {
    const p = await seedPlanner('Undo', 3);
    const [, taskId] = p.taskIds as [string, string];
    await plan(p, MONDAY, p.taskIds);
    const { targetDate } = await deferOk(p, MONDAY, taskId);
    expect(await undo(p, MONDAY, taskId)).toBe(204);

    const rows = await schema.db
      .select({ date: schema.dailyPlanItem.date, sort: schema.dailyPlanItem.sort })
      .from(schema.dailyPlanItem)
      .where(eq(schema.dailyPlanItem.refTaskId, taskId));
    expect(rows).toEqual([{ date: MONDAY, sort: 1 }]);
    expect(await planned(p, targetDate)).toEqual([]);
    const events = await schema.db
      .select()
      .from(schema.planningEvent)
      .where(eq(schema.planningEvent.hubId, p.hubId));
    expect(events).toEqual([]);
    expect(await undo(p, MONDAY, taskId)).toBe(404);
  });

  it("does not reach another person's deferral", async () => {
    const owner = await seedPlanner('Mine', 1);
    const other = await seedPlanner('Theirs', 1);
    const [taskId] = owner.taskIds as [string];
    await plan(owner, MONDAY, [taskId]);
    await deferOk(owner, MONDAY, taskId);
    expect(await undo(other, MONDAY, taskId)).toBe(404);
  });
});
