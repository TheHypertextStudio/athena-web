/** `@docket/api` — tests for `GET /v1/orgs/:orgId/work-graph`. */
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { WorkGraphOut, WorkGraphRead } from '@docket/work/work-graph-contract';

import type workGraphRouter from '../../src/routes/work-graph';
import { appWithActor, getDb, one, seedBaseOrg } from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let router!: typeof workGraphRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  router = (await import('../../src/routes/work-graph')).default;
});

/** A launch with two projects, where one waits on the other and one blocker is private. */
async function seedLaunch() {
  const org = await seedBaseOrg(db, schema);
  const { orgId, teamId, statusId } = org;
  const own = { organizationId: orgId };
  const active = { status: 'active', statusId: statusId('initiative', 'active') };
  const launch = one(
    await db
      .insert(schema.initiative)
      .values({ ...own, name: 'Launch', ...active })
      .returning(),
  );
  const addProject = async (name: string) =>
    one(
      await db
        .insert(schema.project)
        .values({ ...own, name, status: 'planned', statusId: statusId('project', 'planned') })
        .returning(),
    );
  const app = await addProject('App');
  const office = await addProject('Office');
  await db
    .insert(schema.initiativeProject)
    .values({ ...own, initiativeId: launch.id, projectId: app.id });
  const addTask = async (
    title: string,
    projectId: string,
    patch: Partial<typeof schema.task.$inferInsert> = {},
  ) =>
    one(
      await db
        .insert(schema.task)
        .values({
          ...own,
          title,
          teamId,
          projectId,
          state: 'todo',
          statusId: statusId('task', 'todo'),
          ...patch,
        })
        .returning(),
    );
  const sign = await addTask('Sign the app', app.id);
  const notes = await addTask('Write notes', app.id, { parentTaskId: sign.id });
  const secretWait = await addTask('Announce', app.id);
  const cert = await addTask('Buy certificate', office.id);
  const secret = await addTask('Sign contract', office.id, { visibility: 'private' });
  const done = await addTask('Pick a name', app.id, {
    state: 'done',
    statusId: statusId('task', 'done'),
    completedAt: new Date(),
  });
  const block = (blockingTaskId: string, blockedTaskId: string) =>
    db.insert(schema.taskDependency).values({ ...own, blockingTaskId, blockedTaskId });
  await block(cert.id, sign.id);
  await block(secret.id, secretWait.id);
  await block(done.id, cert.id);
  return { ...org, launch, app, office, sign, notes, secretWait, cert, secret, done };
}

async function read(orgId: string, actorId: string, query = ''): Promise<WorkGraphOut> {
  const res = await appWithActor(router, orgId, ['view'], actorId).request(`/${query}`);
  expect(res.status).toBe(200);
  return WorkGraphOut.parse(await res.json());
}

const titles = (graph: WorkGraphOut) => graph.tasks.map((item) => item.title).sort();

describe('work graph', () => {
  it('returns open visible work with its containers and templates', async () => {
    const s = await seedLaunch();
    const graph = await read(s.orgId, s.humanActorId);
    expect(titles(graph)).toEqual(['Announce', 'Buy certificate', 'Sign the app', 'Write notes']);
    expect(graph.initiatives.map((item) => item.name)).toEqual(['Launch']);
    const app = graph.projects.find((item) => item.id === s.app.id);
    expect(app).toMatchObject({
      initiativeIds: [s.launch.id],
      taskCount: 4,
      completedTaskCount: 1,
    });
    const typeIds = new Set(graph.workTypes.map((type) => type.id));
    expect(graph.tasks.every((item) => typeIds.has(item.workTypeId))).toBe(true);
  });

  it('marks a task blocked by its own, a parent’s, or a hidden blocker, and never names the hidden one', async () => {
    const s = await seedLaunch();
    const graph = await read(s.orgId, s.humanActorId);
    const blocked = graph.tasks.filter((item) => item.blocked).map((item) => item.title);
    expect(blocked.sort()).toEqual(['Announce', 'Sign the app', 'Write notes']);
    expect(JSON.stringify(graph)).not.toContain('Sign contract');
    expect(JSON.stringify(graph)).not.toContain(s.secret.id);
  });

  it('keeps a blocker from another project when narrowed to one project', async () => {
    const s = await seedLaunch();
    const graph = await read(s.orgId, s.humanActorId, `?scopeKind=project&scopeId=${s.app.id}`);
    const outside = graph.tasks.filter((item) => item.outside);
    expect(outside.map((item) => item.title)).toEqual(['Buy certificate']);
    expect(graph.dependencies).toEqual([
      { kind: 'task', blockingId: s.cert.id, blockedId: s.sign.id },
    ]);
  });

  it('includes finished tasks only when asked', async () => {
    const s = await seedLaunch();
    const graph = await read(s.orgId, s.humanActorId, '?closed=true');
    expect(titles(graph)).toContain('Pick a name');
  });

  it('says whether the person may change dependencies', async () => {
    const s = await seedLaunch();
    const ask = async (capability: string, query = '') => {
      const app = appWithActor(router, s.orgId, [capability], s.humanActorId);
      return WorkGraphRead.parse(await (await app.request(`/${query}`)).json()).canContribute;
    };
    expect(await ask('view')).toBe(false);
    expect(await ask('contribute')).toBe(true);
    expect(await ask('manage', `?scopeKind=project&scopeId=${s.app.id}`)).toBe(true);
  });

  it('answers 404 for a scope that is missing or malformed and 422 for half a scope', async () => {
    const s = await seedLaunch();
    const app = appWithActor(router, s.orgId, ['view'], s.humanActorId);
    expect((await app.request(`/?scopeKind=program&scopeId=${s.app.id}`)).status).toBe(404);
    expect((await app.request('/?scopeKind=project&scopeId=nope')).status).toBe(404);
    expect((await app.request('/?scopeKind=project')).status).toBe(422);
  });

  it('shows a project under the initiative a person chose, and keeps the other links', async () => {
    const s = await seedLaunch();
    const growth = one(
      await db
        .insert(schema.initiative)
        .values({
          organizationId: s.orgId,
          name: 'Growth',
          status: 'active',
          statusId: s.statusId('initiative', 'active'),
        })
        .returning(),
    );
    await db
      .insert(schema.initiativeProject)
      .values({ organizationId: s.orgId, initiativeId: growth.id, projectId: s.app.id });
    const choose = (initiativeId: string | null, capability = 'contribute', projectId = s.app.id) =>
      appWithActor(router, s.orgId, [capability], s.humanActorId).request(
        `/projects/${projectId}/main-initiative`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ initiativeId }),
        },
      );
    const linked = async () =>
      (await read(s.orgId, s.humanActorId)).projects.find((item) => item.id === s.app.id)
        ?.initiativeIds;

    expect((await choose(growth.id)).status).toBe(200);
    expect(await linked()).toEqual([growth.id, s.launch.id]);
    expect((await choose(s.launch.id)).status).toBe(200);
    expect(await linked()).toEqual([s.launch.id, growth.id]);
    expect((await choose(null)).status).toBe(200);
    expect(await linked()).toHaveLength(2);

    expect((await choose(growth.id, 'view')).status).toBe(403);
    expect((await choose(growth.id, 'contribute', s.office.id)).status).toBe(404);
  });
});
