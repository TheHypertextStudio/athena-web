import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';
import type { InitiativeReadinessOut } from '@docket/work/work-screen-contract';

import type initiativesRouter from '../../src/routes/initiatives';
import {
  appWithAuthenticatedActor,
  getDb,
  seedBaseOrg,
  seedStatuses,
} from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let initiatives!: typeof initiativesRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  initiatives = (await import('../../src/routes/initiatives')).default;
});

const MISSING_ULID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

/** One workspace with an Initiative and a signed-in contributor. */
async function seedLaunch() {
  const org = await seedBaseOrg(db, schema);
  const statusId = await seedStatuses(db, schema, org.orgId);
  const [row] = await db
    .insert(schema.initiative)
    .values({
      organizationId: org.orgId,
      name: 'Launch the app',
      createdBy: org.humanActorId,
      status: 'active',
      statusId: statusId('initiative', 'active'),
    })
    .returning({ id: schema.initiative.id });
  const app = await appWithAuthenticatedActor(
    db,
    schema,
    initiatives,
    org.orgId,
    ['contribute'],
    org.humanActorId,
  );
  return { ...org, statusId, app, initiativeId: assertDefined(row).id };
}

type Launch = Awaited<ReturnType<typeof seedLaunch>>;

/** Add one Project to the Initiative. */
async function seedProject(launch: Launch, name: string, targetDate: Date | null) {
  const [row] = await db
    .insert(schema.project)
    .values({
      organizationId: launch.orgId,
      name,
      createdBy: launch.humanActorId,
      leadId: launch.humanActorId,
      status: 'active',
      statusId: launch.statusId('project', 'active'),
      targetDate,
    })
    .returning({ id: schema.project.id });
  const projectId = assertDefined(row).id;
  await db.insert(schema.initiativeProject).values({
    organizationId: launch.orgId,
    initiativeId: launch.initiativeId,
    projectId,
  });
  return projectId;
}

interface TaskSeed {
  readonly dueDate?: Date;
  readonly completedAt?: Date;
  readonly visibility?: 'public' | 'private';
}

/** Add one Task to a Project. */
async function seedTask(launch: Launch, projectId: string, title: string, seed: TaskSeed = {}) {
  const state = seed.completedAt ? 'done' : 'todo';
  await db.insert(schema.task).values({
    organizationId: launch.orgId,
    teamId: launch.teamId,
    projectId,
    title,
    createdBy: launch.humanActorId,
    state,
    statusId: launch.statusId('task', state),
    ...seed,
  });
}

/** Read the Initiative's Project standing. */
async function readiness(launch: Launch): Promise<InitiativeReadinessOut> {
  const response = await launch.app.request(`/${launch.initiativeId}/readiness`);
  expect(response.status).toBe(200);
  return (await response.json()) as InitiativeReadinessOut;
}

describe('initiative readiness', () => {
  it('orders projects by target date and names the open task due soonest', async () => {
    const launch = await seedLaunch();
    await seedProject(launch, 'Someday', null);
    const market = await seedProject(launch, 'Go-to-market', new Date('2027-03-06'));
    const build = await seedProject(launch, 'Build', new Date('2027-02-20'));
    await seedTask(launch, build, 'Agree the scope', { completedAt: new Date('2026-12-01') });
    await seedTask(launch, build, 'Undated chore');
    await seedTask(launch, build, 'Ship the beta', { dueDate: new Date('2027-02-01') });
    await seedTask(launch, build, 'Fix the crash', { dueDate: new Date('2027-01-10') });
    await seedTask(launch, market, 'Write the post', { completedAt: new Date('2026-12-02') });

    const { projects } = await readiness(launch);

    expect(projects.map((project) => project.name)).toEqual(['Build', 'Go-to-market', 'Someday']);
    expect(projects[0]).toMatchObject({
      tasks: { total: 4, completed: 1 },
      nextTask: { title: 'Fix the crash', dueDate: '2027-01-10T00:00:00.000Z' },
      lead: { actorId: launch.humanActorId },
    });
    expect(projects[1]).toMatchObject({ tasks: { total: 1, completed: 1 }, nextTask: null });
    expect(projects[2]).toMatchObject({ tasks: { total: 0, completed: 0 }, targetDate: null });
  });

  it('leaves the lead and the due date empty when a project and its next task have none', async () => {
    const launch = await seedLaunch();
    const projectId = await seedProject(launch, 'Build', null);
    await db.update(schema.project).set({ leadId: null }).where(eq(schema.project.id, projectId));
    await seedTask(launch, projectId, 'Pick a name');

    const { projects } = await readiness(launch);

    expect(projects).toMatchObject([
      { lead: null, nextTask: { title: 'Pick a name', dueDate: null } },
    ]);
  });

  it('orders projects that share a date by name, and lists nothing without projects', async () => {
    const launch = await seedLaunch();
    expect(await readiness(launch)).toEqual({ projects: [] });
    await seedProject(launch, 'Website', new Date('2027-03-06'));
    await seedProject(launch, 'Press', new Date('2027-03-06'));

    const { projects } = await readiness(launch);

    expect(projects.map((project) => project.name)).toEqual(['Press', 'Website']);
  });

  it('answers 404 for an initiative that does not exist', async () => {
    const { app } = await seedLaunch();
    expect((await app.request(`/${MISSING_ULID}/readiness`)).status).toBe(404);
  });
});

describe('initiative goal', () => {
  it('records progress toward a goal, keeps it through other edits, and clears it', async () => {
    const { app, initiativeId } = await seedLaunch();
    const patch = async (body: unknown) => {
      const response = await app.request(`/${initiativeId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: (await response.json()) as { goal: unknown } };
    };
    const goal = { current: 12_400, target: 40_000, currency: 'USD' };

    expect((await patch({ goal })).body.goal).toEqual(goal);
    expect((await patch({ name: 'Spring campaign' })).body.goal).toEqual(goal);
    expect((await patch({ goal: null })).body.goal).toBeNull();
  });

  it('refuses a goal of zero and an amount below zero', async () => {
    const { app, initiativeId } = await seedLaunch();
    for (const goal of [
      { current: 0, target: 0 },
      { current: -1, target: 100 },
    ]) {
      const response = await app.request(`/${initiativeId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ goal }),
      });
      expect(response.status).toBe(422);
    }
  });
});
