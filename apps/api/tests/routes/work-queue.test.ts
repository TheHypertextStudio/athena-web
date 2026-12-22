/** The agent work queue over REST: whose claim it is, and what submitting it does. */
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import type { AppEnv } from '../../src/context';
import type { NextWorkWithContext } from '../../src/contracts/claimed-work';
import { onError } from '../../src/error';
import { provenanceMiddleware } from '../../src/lib/provenance/rest-middleware';
import type workQueueRouter from '../../src/routes/work-queue';
import {
  appWithAuthenticatedActor,
  fakeSession,
  getDb,
  one,
  seedBaseOrg,
  seedTask,
} from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let router!: typeof workQueueRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  router = (await import('../../src/routes/work-queue')).default;
});

interface TestApp {
  request: (path: string, init: RequestInit) => Response | Promise<Response>;
}

/** A workspace whose one member may contribute, signed in to the queue. */
async function seedQueue() {
  const org = await seedBaseOrg(db, schema);
  const { orgId, humanActorId } = org;
  const app = await appWithAuthenticatedActor(
    db,
    schema,
    router,
    orgId,
    ['contribute'],
    humanActorId,
  );
  await db.insert(schema.grant).values({
    organizationId: orgId,
    subjectKind: 'actor',
    subjectId: humanActorId,
    resourceKind: 'organization',
    resourceId: orgId,
    capabilities: ['contribute'],
    effect: 'allow',
    cascades: true,
  });
  return { ...org, app };
}

type Queue = Awaited<ReturnType<typeof seedQueue>>;

/** Add a task delegated to the member, so the queue offers it to their agents. */
async function delegate(queue: Queue, title: string): Promise<string> {
  const row = await seedTask(db, schema, queue.statusId, {
    organizationId: queue.orgId,
    teamId: queue.teamId,
    title,
    state: 'todo',
    delegateId: queue.humanActorId,
  });
  return row.id;
}

/** The same workspace, called by a connected OAuth client for that member. */
async function connectedClient(queue: Queue, clientId: string): Promise<TestApp> {
  const member = one(
    await db
      .select({ userId: schema.actor.userId })
      .from(schema.actor)
      .where(eq(schema.actor.id, queue.humanActorId)),
  );
  const session = fakeSession(member.userId ?? '');
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('session', session);
    c.set(
      'principal',
      session && {
        kind: 'oauth',
        userId: session.user.id,
        user: session.user,
        clientId,
        clientName: null,
        scopes: ['work:write'],
      },
    );
    c.set('actorCtx', {
      orgId: queue.orgId,
      actorId: queue.humanActorId,
      roleId: null,
      capabilities: ['contribute'],
    });
    await next();
  });
  app.use('*', provenanceMiddleware);
  app.route('/', router);
  app.onError(onError);
  return app;
}

function post(app: TestApp, path: string, body: unknown): Response | Promise<Response> {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Ask for the next task. */
async function next(app: TestApp, body: unknown = {}): Promise<NextWorkWithContext['work']> {
  const res = await post(app, '/next', body);
  expect(res.status).toBe(200);
  return ((await res.json()) as NextWorkWithContext).work;
}

async function taskRow(id: string) {
  return one(await db.select().from(schema.task).where(eq(schema.task.id, id)));
}

describe('the work queue over REST', () => {
  it('claims a task, renews it for the same caller, and completes it', async () => {
    const queue = await seedQueue();
    const taskId = await delegate(queue, 'Book the venue');

    const claimed = await next(queue.app);
    expect(claimed).toMatchObject({ taskId, renewed: false });
    expect(await next(queue.app)).toMatchObject({ claimId: claimed?.claimId, renewed: true });

    const done = await post(queue.app, '/submit', { taskId, outcome: 'done', summary: 'Booked.' });
    expect(done.status).toBe(200);
    expect((await taskRow(taskId)).completedAt).not.toBeNull();
    expect(await next(queue.app)).toBeNull();
  });

  it('keeps each connected client on its own claim', async () => {
    const queue = await seedQueue();
    const first = await delegate(queue, 'First');
    const second = await delegate(queue, 'Second');
    const claude = await connectedClient(queue, 'claude');
    const codex = await connectedClient(queue, 'codex');

    const mine = await next(claude);
    const theirs = await next(codex);

    expect([mine?.taskId, theirs?.taskId].sort()).toEqual([first, second].sort());
    const taken = await post(codex, '/submit', {
      taskId: mine?.taskId,
      outcome: 'done',
      summary: 'Not mine to finish.',
    });
    expect(taken.status).toBeGreaterThanOrEqual(400);
    expect((await taskRow(mine?.taskId ?? '')).completedAt).toBeNull();
  });

  it('offers lattice work only to a caller that says it can do it', async () => {
    const queue = await seedQueue();
    const taskId = await delegate(queue, 'Summarize the notes');
    const label = one(
      await db
        .insert(schema.label)
        .values({ organizationId: queue.orgId, name: 'lattice', color: '#888888' })
        .returning({ id: schema.label.id }),
    );
    await db
      .insert(schema.taskLabel)
      .values({ taskId, labelId: label.id, organizationId: queue.orgId });

    expect(await next(queue.app)).toBeNull();
    expect(await next(queue.app, { capabilities: ['lattice'] })).toMatchObject({ taskId });
  });

  it('refuses a submission with no summary and leaves the claim open', async () => {
    const queue = await seedQueue();
    const taskId = await delegate(queue, 'Book the venue');
    await next(queue.app);

    const res = await post(queue.app, '/submit', { taskId, outcome: 'done', summary: '' });

    expect(res.status).toBe(422);
    expect(await next(queue.app)).toMatchObject({ taskId, renewed: true });
  });
});
