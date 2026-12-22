/**
 * `@docket/api` — the local/test-only demo backdate route.
 *
 * @remarks
 * The route rewrites a workspace's history, so these tests cover both halves: it moves every stamp
 * the workspace received during the seed onto the demo window in order, and it refuses production,
 * anonymous callers, non-owners, and a second call on a workspace it already moved.
 */
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';

import type { AppEnv, AuthSession } from '../../src/context';
import {
  addMember,
  appWithSession,
  fakeSession,
  getDb,
  one,
  principalForSession,
  seedBaseOrg,
  seedTask,
  seedUserWithHub,
} from '../support/routes-harness';
import { listProposalGroups } from '../../src/agent/proposals';
import { onError } from '../../src/error';
import { pendingElicitationsFor } from '../../src/services/elicitation-service';

const J = { 'content-type': 'application/json' };
const DEMO = { startAt: '2025-12-08T09:00:00-08:00', endAt: '2026-01-06T08:50:00-08:00' };
const DEMO_FROM = Date.parse(DEMO.startAt);
const DEMO_TO = Date.parse(DEMO.endAt);
/** A due date the seed writes in demo time; it lies outside the real seed window. */
const DUE = new Date('2026-01-09T00:00:00.000Z');

let schema: typeof DbModule;
let internalDemo: unknown;
let orgsRouter: unknown;

beforeAll(async () => {
  schema = await getDb();
  internalDemo = (await import('../../src/routes/internal-demo')).default;
  orgsRouter = (await import('../../src/routes/orgs')).default;
});

function minutesAgo(minutes: number): Date {
  return new Date(Date.now() - minutes * 60_000);
}

async function backdate(
  session: AuthSession,
  orgId: string,
  body: object = DEMO,
): Promise<Response> {
  return await appWithSession(internalDemo, session).request(`/orgs/${orgId}/backdate`, {
    method: 'POST',
    headers: J,
    body: JSON.stringify(body),
  });
}

/** A workspace with an owner, a task, its creation event, and the owner's plan for a day. */
async function seededWorkspace(): Promise<{
  orgId: string;
  userId: string;
  taskId: string;
  hubId: string;
}> {
  const { db } = schema;
  const base = await seedBaseOrg(db, schema);
  const userId = await seedUserWithHub(db, schema, 'Jordan');
  const ownerActorId = await addMember(db, schema, base.orgId, userId, 'owner');
  const task = await seedTask(db, schema, base.statusId, {
    organizationId: base.orgId,
    teamId: base.teamId,
    title: 'Build CSV export',
    state: 'todo',
    dueDate: DUE,
    createdBy: ownerActorId,
  });
  await db.insert(schema.auditEvent).values({
    organizationId: base.orgId,
    actorId: ownerActorId,
    subjectType: 'task',
    subjectId: task.id,
    type: 'created',
    createdAt: minutesAgo(8),
  });
  const hub = one(
    await db.select({ id: schema.hub.id }).from(schema.hub).where(eq(schema.hub.userId, userId)),
  );
  await db
    .insert(schema.dailyPlanDay)
    .values({ hubId: hub.id, date: '2026-01-06', updatedAt: minutesAgo(1) });
  await db
    .update(schema.task)
    .set({ createdAt: minutesAgo(8), updatedAt: minutesAgo(3) })
    .where(eq(schema.task.id, task.id));
  await db
    .update(schema.organization)
    .set({ createdAt: minutesAgo(10) })
    .where(eq(schema.organization.id, base.orgId));
  return { orgId: base.orgId, userId, taskId: task.id, hubId: hub.id };
}

async function taskRow(taskId: string): Promise<typeof DbModule.task.$inferSelect> {
  return one(await schema.db.select().from(schema.task).where(eq(schema.task.id, taskId)));
}

function inDemoWindow(value: Date): boolean {
  return value.getTime() >= DEMO_FROM && value.getTime() <= DEMO_TO;
}

describe('demo backdate', () => {
  it('moves the workspace history onto the demo window in its original order', async () => {
    const { orgId, userId, taskId, hubId } = await seededWorkspace();
    const other = await seededWorkspace();
    const otherBefore = await taskRow(other.taskId);

    const response = await backdate(fakeSession(userId), orgId);
    expect(response.status).toBe(200);
    const result = (await response.json()) as { tables: Record<string, number> };
    expect(result.tables).toMatchObject({ organization: 1, task: 1, audit_event: 1 });
    expect(result.tables['daily_plan_day']).toBe(1);

    const org = one(
      await schema.db
        .select({ createdAt: schema.organization.createdAt })
        .from(schema.organization)
        .where(eq(schema.organization.id, orgId)),
    );
    expect(org.createdAt.getTime()).toBe(DEMO_FROM);

    const task = await taskRow(taskId);
    const event = one(
      await schema.db
        .select({ createdAt: schema.auditEvent.createdAt })
        .from(schema.auditEvent)
        .where(eq(schema.auditEvent.subjectId, taskId)),
    );
    const day = one(
      await schema.db
        .select({ updatedAt: schema.dailyPlanDay.updatedAt })
        .from(schema.dailyPlanDay)
        .where(eq(schema.dailyPlanDay.hubId, hubId)),
    );
    for (const stamp of [task.createdAt, task.updatedAt, event.createdAt, day.updatedAt]) {
      expect(inDemoWindow(stamp), stamp.toISOString()).toBe(true);
    }
    expect(event.createdAt <= task.updatedAt).toBe(true);
    expect(org.createdAt < task.createdAt).toBe(true);
    expect(task.createdAt < task.updatedAt).toBe(true);
    expect(task.updatedAt < day.updatedAt).toBe(true);
    expect(task.dueDate?.getTime()).toBe(DUE.getTime());

    const otherAfter = await taskRow(other.taskId);
    expect(otherAfter.createdAt.getTime()).toBe(otherBefore.createdAt.getTime());
    expect(otherAfter.updatedAt.getTime()).toBe(otherBefore.updatedAt.getTime());
  });

  it('refuses to move a workspace a second time', async () => {
    const { orgId, userId } = await seededWorkspace();
    expect((await backdate(fakeSession(userId), orgId)).status).toBe(200);
    expect((await backdate(fakeSession(userId), orgId)).status).toBe(409);
  });

  it('moves a workspace created through the real workspace route', async () => {
    const userId = await seedUserWithHub(schema.db, schema, 'Founder');
    const session = fakeSession(userId);
    const orgs = new Hono<AppEnv>();
    orgs.use('*', async (c, next) => {
      c.set('session', session);
      c.set('principal', principalForSession(session));
      await next();
    });
    orgs.route('/v1/orgs', orgsRouter as never);
    orgs.onError(onError);
    const created = await orgs.request('/v1/orgs', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({ name: 'Northline', isPersonal: false }),
    });
    expect(created.status).toBe(201);
    const { organization } = (await created.json()) as { organization: { id: string } };
    const response = await backdate(session, organization.id, {
      startAt: '2000-01-01T00:00:00Z',
      endAt: '2000-01-02T00:00:00Z',
    });
    expect(response.status).toBe(200);
    const { tables, skipped } = (await response.json()) as {
      tables: Record<string, number>;
      skipped: Record<string, string>;
    };
    expect(tables['organization']).toBe(1);
    expect(tables['actor']).toBeGreaterThanOrEqual(1);
    // Published template versions are immutable by design; only their guard may refuse.
    expect(Object.values(skipped).every((name) => name === 'work_template_version_immutable')).toBe(
      true,
    );
  });

  it('refuses a caller who does not own the workspace', async () => {
    const { orgId } = await seededWorkspace();
    const memberId = await seedUserWithHub(schema.db, schema, 'Member');
    await addMember(schema.db, schema, orgId, memberId, 'member');
    expect((await backdate(fakeSession(memberId), orgId)).status).toBe(403);
  });

  it('refuses an anonymous caller', async () => {
    const { orgId } = await seededWorkspace();
    expect((await backdate(null, orgId)).status).toBe(401);
  });

  it('refuses a window that ends before it starts', async () => {
    const { orgId, userId } = await seededWorkspace();
    const response = await backdate(fakeSession(userId), orgId, {
      startAt: DEMO.endAt,
      endAt: DEMO.startAt,
    });
    expect(response.status).toBe(422);
  });
});

/** Athena's staged work: requested at 09:18 demo time, two notes since. */
const WORK = {
  prompt: 'Get large CSV exports under 30 seconds',
  startedAt: '2026-01-06T09:18:00-08:00',
  steps: [
    { at: '2026-01-06T09:19:00-08:00', text: 'Profiling the export on the largest workspace.' },
    { at: '2026-01-06T09:34:00-08:00', text: 'Batching the comment lookup per page.' },
  ],
};

async function stageWork(
  session: AuthSession | null,
  orgId: string,
  body: object,
): Promise<Response> {
  return await appWithSession(internalDemo, session).request(`/orgs/${orgId}/athena-work`, {
    method: 'POST',
    headers: J,
    body: JSON.stringify(body),
  });
}

/** Let the workspace's owners see its work, as a workspace created through the API does. */
async function grantOwnersView(orgId: string): Promise<void> {
  const owner = one(
    await schema.db
      .select({ id: schema.role.id })
      .from(schema.role)
      .where(and(eq(schema.role.organizationId, orgId), eq(schema.role.key, 'owner'))),
  );
  await schema.db.insert(schema.grant).values({
    organizationId: orgId,
    subjectKind: 'role',
    subjectId: owner.id,
    resourceKind: 'organization',
    resourceId: orgId,
    capabilities: ['view', 'contribute'],
    effect: 'allow',
  });
}

describe('demo Athena work', () => {
  it('leaves Athena running on the task with its history in demo time', async () => {
    const { orgId, userId, taskId } = await seededWorkspace();
    await grantOwnersView(orgId);
    const response = await stageWork(fakeSession(userId), orgId, { ...WORK, taskId });
    expect(response.status).toBe(201);
    const { sessionId } = (await response.json()) as { sessionId: string };

    const session = one(
      await schema.db
        .select()
        .from(schema.agentSession)
        .where(eq(schema.agentSession.id, sessionId)),
    );
    expect(session).toMatchObject({
      executorKind: 'athena',
      ownerUserId: userId,
      contextOrganizationId: orgId,
      taskId,
      workLinkage: 'task',
      kind: 'job',
      status: 'running',
      currentStep: 'Batching the comment lookup per page.',
    });
    expect(session.createdAt.getTime()).toBe(Date.parse(WORK.startedAt));
    expect(session.startedAt?.getTime()).toBe(Date.parse(WORK.startedAt));

    const activity = await schema.db
      .select()
      .from(schema.sessionActivity)
      .where(eq(schema.sessionActivity.sessionId, sessionId))
      .orderBy(schema.sessionActivity.createdAt);
    expect(activity.map((row) => [row.body.author, row.body.text])).toEqual([
      ['user', WORK.prompt],
      ['athena', 'Profiling the export on the largest workspace.'],
      ['athena', 'Batching the comment lookup per page.'],
    ]);
    // The task page finds its delegated work through the request's source.
    expect(activity[0]?.body.context?.source).toEqual({ type: 'task', id: taskId });
    expect(activity.map((row) => row.createdAt.toISOString())).toEqual(
      [WORK.startedAt, ...WORK.steps.map((step) => step.at)].map((at) =>
        new Date(at).toISOString(),
      ),
    );
  });

  it('stops on a change the owner can approve', async () => {
    const { orgId, userId, taskId } = await seededWorkspace();
    await grantOwnersView(orgId);
    const input = { orgId, entity: 'task', scope: { ids: [taskId] }, set: { priority: 'high' } };
    const response = await stageWork(fakeSession(userId), orgId, {
      ...WORK,
      taskId,
      waitingOn: {
        kind: 'approval',
        at: '2026-01-06T09:36:00-08:00',
        tool: 'update',
        summary: 'Raise the priority to high',
        input,
      },
    });
    expect(response.status).toBe(201);
    const { sessionId } = (await response.json()) as { sessionId: string };
    const session = one(
      await schema.db
        .select()
        .from(schema.agentSession)
        .where(eq(schema.agentSession.id, sessionId)),
    );
    expect(session.status).toBe('awaiting_approval');
    const [group] = await listProposalGroups(sessionId);
    expect(group?.items).toMatchObject([
      { tool: 'update', connection: null, summary: 'Raise the priority to high', input },
    ]);
  });

  it('stops on a question the owner can answer', async () => {
    const { orgId, userId, taskId } = await seededWorkspace();
    await grantOwnersView(orgId);
    const response = await stageWork(fakeSession(userId), orgId, {
      ...WORK,
      taskId,
      steps: [],
      waitingOn: {
        kind: 'question',
        at: '2026-01-06T09:36:00-08:00',
        question: 'When should the article go live?',
        actionSummary: 'Publishes the article',
        options: [
          { value: 'beta', label: 'With the beta' },
          { value: 'now', label: 'Now' },
        ],
      },
    });
    expect(response.status).toBe(201);
    const { sessionId } = (await response.json()) as { sessionId: string };
    const [question] = await pendingElicitationsFor(userId);
    expect(question?.row).toMatchObject({
      sessionId,
      taskId,
      question: 'When should the article go live?',
      spec: { kind: 'select', options: [{ value: 'beta' }, { value: 'now' }] },
    });
    // The local scheduler expires a question after half an hour, which is shorter than a capture.
    expect(question?.row.expiresAt.getTime()).toBeGreaterThan(Date.now() + 86_400_000);
  });

  it('refuses work with nothing done and nothing to wait on', async () => {
    const { orgId, userId, taskId } = await seededWorkspace();
    const response = await stageWork(fakeSession(userId), orgId, { ...WORK, taskId, steps: [] });
    expect(response.status).toBe(422);
  });

  it('refuses a task from another workspace', async () => {
    const { orgId, userId } = await seededWorkspace();
    const other = await seededWorkspace();
    const response = await stageWork(fakeSession(userId), orgId, {
      ...WORK,
      taskId: other.taskId,
    });
    expect(response.status).toBe(404);
  });

  it('refuses a caller who does not own the workspace', async () => {
    const { orgId, taskId } = await seededWorkspace();
    const memberId = await seedUserWithHub(schema.db, schema, 'Member');
    await addMember(schema.db, schema, orgId, memberId, 'member');
    expect((await stageWork(fakeSession(memberId), orgId, { ...WORK, taskId })).status).toBe(403);
  });

  it('refuses notes written before the request', async () => {
    const { orgId, userId, taskId } = await seededWorkspace();
    const response = await stageWork(fakeSession(userId), orgId, {
      ...WORK,
      taskId,
      steps: [...WORK.steps].reverse(),
    });
    expect(response.status).toBe(422);
  });
});

describe('demo backdate outside local development', () => {
  afterEach(() => {
    vi.doUnmock('../../src/env');
    vi.resetModules();
  });

  it('answers as though the route did not exist', async () => {
    vi.resetModules();
    vi.doMock('../../src/env', () => ({ env: { APP_MODE: 'production' } }));
    const { default: gated } = await import('../../src/routes/internal-demo');
    const response = await gated.request('/orgs/org_1/backdate', {
      method: 'POST',
      headers: J,
      body: JSON.stringify(DEMO),
    });
    expect(response.status).toBe(404);
  });

  it('does not stage Athena work either', async () => {
    vi.resetModules();
    vi.doMock('../../src/env', () => ({ env: { APP_MODE: 'production' } }));
    const { default: gated } = await import('../../src/routes/internal-demo');
    const response = await gated.request('/orgs/org_1/athena-work', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({ ...WORK, taskId: 'task_1' }),
    });
    expect(response.status).toBe(404);
  });
});
