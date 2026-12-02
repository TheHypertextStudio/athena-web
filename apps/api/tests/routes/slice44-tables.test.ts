import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';

import type { AppEnv } from '../../src/context';

import type directiveRouter from '../../src/routes/schedule-week-directive';
import type integrationsRouter from '../../src/routes/integrations';
import type mentionsRouter from '../../src/routes/mentions';
import type projectsRouter from '../../src/routes/projects';
import type streamRouter from '../../src/routes/stream';
import type { notionMirrorApp as notionMirrorRouter } from '../../src/routes/notion-mirror';
import { recordSyncConflict } from '../../src/routes/sync-notion';
import {
  appWithActor,
  fakeSession,
  getDb,
  seedBaseOrg,
  seedStatuses,
  seedUserWithHub,
} from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let stream!: typeof streamRouter;
let projects!: typeof projectsRouter;
let mentions!: typeof mentionsRouter;
let integrations!: typeof integrationsRouter;
let notionMirror!: typeof notionMirrorRouter;
let directive!: typeof directiveRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  stream = (await import('../../src/routes/stream')).default;
  projects = (await import('../../src/routes/projects')).default;
  mentions = (await import('../../src/routes/mentions')).default;
  integrations = (await import('../../src/routes/integrations')).default;
  notionMirror = (await import('../../src/routes/notion-mirror')).notionMirrorApp;
  directive = (await import('../../src/routes/schedule-week-directive')).default;
});

const J = { 'content-type': 'application/json' };

describe('Slice 4.4 — previously unused tables wired end-to-end', () => {
  it('wires stream_subscription CRUD and filters muted events out of stream reads', async () => {
    const { orgId } = await seedBaseOrg(db, schema, true);
    const userId = await seedUserWithHub(db, schema, 'StreamSub');
    const [actorRow] = await db
      .insert(schema.actor)
      .values({ organizationId: orgId, kind: 'human', displayName: 'Sub User', userId })
      .returning({ id: schema.actor.id });
    const app = appWithActor(
      stream,
      orgId,
      ['view'],
      assertDefined(actorRow).id,
      fakeSession(userId),
    );

    await db.insert(schema.event).values({
      organizationId: orgId,
      sourceSystem: 'linear',
      dedupeKey: 'slice44-linear-lin-100',
      kind: 'comment',
      occurredAt: new Date('2026-11-26T08:00:00.000Z'),
      title: 'Linear issue update',
      entityKind: 'work_item',
      externalId: 'LIN-100',
      entity: {
        kind: 'work_item',
        source: 'linear',
        externalId: 'LIN-100',
        title: 'Linear issue update',
        url: null,
        docketEntityId: null,
      },
    });

    const subRes = await app.request('/subscriptions', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({
        entityKind: 'work_item',
        source: 'linear',
        externalId: 'LIN-100',
        muted: true,
      }),
    });
    expect(subRes.status).toBe(200);
    const createdSub = (await subRes.json()) as { id: string; muted: boolean };
    expect(createdSub.muted).toBe(true);

    const listSubs = await app.request('/subscriptions');
    expect(listSubs.status).toBe(200);

    const streamWhileMuted = await app.request('/');
    const mutedBody = (await streamWhileMuted.json()) as { items: { title: string }[] };
    expect(mutedBody.items.some((item) => item.title === 'Linear issue update')).toBe(false);

    const delSub = await app.request(`/subscriptions/${createdSub.id}`, { method: 'DELETE' });
    expect(delSub.status).toBe(200);

    const streamAfterUnmute = await app.request('/');
    const unmutedBody = (await streamAfterUnmute.json()) as { items: { title: string }[] };
    expect(unmutedBody.items.some((item) => item.title === 'Linear issue update')).toBe(true);
  });

  it('wires project_member GET, PUT, and DELETE routes', async () => {
    const { orgId } = await seedBaseOrg(db, schema, true);
    const statusId = await seedStatuses(db, schema, orgId);
    const [actorRow] = await db
      .insert(schema.actor)
      .values({ organizationId: orgId, kind: 'human', displayName: 'Project Member' })
      .returning({ id: schema.actor.id });
    const actorId = assertDefined(actorRow).id;
    const [projectRow] = await db
      .insert(schema.project)
      .values({
        organizationId: orgId,
        name: 'Membered project',
        status: 'planned',
        statusId: statusId('project', 'planned'),
      })
      .returning({ id: schema.project.id });
    const projectId = assertDefined(projectRow).id;
    const app = appWithActor(projects, orgId, ['view', 'contribute'], actorId);

    const addRes = await app.request(`/${projectId}/members/${actorId}`, { method: 'PUT' });
    expect(addRes.status).toBe(200);

    const listRes = await app.request(`/${projectId}/members`);
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { items: { actorId: string }[] };
    expect(listed.items.map((m) => m.actorId)).toEqual([actorId]);

    const delRes = await app.request(`/${projectId}/members/${actorId}`, { method: 'DELETE' });
    expect(delRes.status).toBe(200);

    const listAfter = (await (await app.request(`/${projectId}/members`)).json()) as {
      items: { actorId: string }[];
    };
    expect(listAfter.items).toEqual([]);
  });

  it('wires directive_acknowledgment reads via GET /acknowledgments', async () => {
    const { orgId } = await seedBaseOrg(db, schema, true);
    const userId = await seedUserWithHub(db, schema, 'AckUser');
    const [hubRow] = await db
      .select({ id: schema.hub.id })
      .from(schema.hub)
      .where(eq(schema.hub.userId, userId))
      .limit(1);
    const [dirRow] = await db
      .insert(schema.dayDirective)
      .values({
        hubId: assertDefined(hubRow).id,
        date: '2026-11-26',
        timezone: 'UTC',
        directiveId: 'dir-44-test',
        posture: 'on_track',
      })
      .returning({ id: schema.dayDirective.id });
    expect(dirRow).toBeDefined();

    await db.insert(schema.directiveAcknowledgment).values({
      hubId: assertDefined(hubRow).id,
      directiveId: 'dir-44-test',
      appliedPosture: 'on_track',
      enforced: true,
      acknowledgedByUserId: userId,
    });

    const app = appWithActor(directive, orgId, ['view'], undefined, fakeSession(userId));
    const res = await app.request('/acknowledgments');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { directiveId: string }[] };
    expect(body.items.some((item) => item.directiveId === 'dir-44-test')).toBe(true);
  });

  it('wires mention_usage via POST /usage and boosts local mention results', async () => {
    const { orgId } = await seedBaseOrg(db, schema, true);
    const userId = await seedUserWithHub(db, schema, 'MentionUse');
    const [actorRow] = await db
      .insert(schema.actor)
      .values({ organizationId: orgId, kind: 'human', displayName: 'Picker', userId })
      .returning({ id: schema.actor.id });
    const app = appWithActor(
      mentions,
      orgId,
      ['view'],
      assertDefined(actorRow).id,
      fakeSession(userId),
    );

    const res = await app.request('/usage', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({ canonicalKey: 'docket:task:task_alpha' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { canonicalKey: string; useCount: number };
    expect(body).toEqual({ canonicalKey: 'docket:task:task_alpha', useCount: 1 });

    const res2 = await app.request('/usage', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({ canonicalKey: 'docket:task:task_alpha' }),
    });
    expect(((await res2.json()) as { useCount: number }).useCount).toBe(2);
  });

  it('wires notion_linked_page_state conflicts endpoint and event_subscription lifecycle', async () => {
    const { orgId, humanActorId } = await seedBaseOrg(db, schema, true);
    const [intRow] = await db
      .insert(schema.integration)
      .values({
        organizationId: orgId,
        provider: 'notion',
        pattern: 'connector',
        status: 'connected',
      })
      .returning({ id: schema.integration.id });
    const intId = assertDefined(intRow).id;

    await db.insert(schema.notionLinkedPageState).values({
      organizationId: orgId,
      integrationId: intId,
      taskId: 'task-linked-1',
      externalPageId: 'page-linked-1',
    });
    await recordSyncConflict(orgId, null, intId, 'notion', 'task-linked-1', {
      externalId: 'page-linked-1',
      remoteUpdatedAt: '2026-11-26T00:00:00.000Z',
      localUpdatedAt: '2026-11-26T01:00:00.000Z',
      remoteTitle: 'Remote title',
      remoteBody: null,
      remoteDueDate: null,
      remoteCompleted: false,
    });

    const notionWrapper = new Hono<AppEnv>().route('/:id/notion', notionMirror);
    const notionApp = appWithActor(notionWrapper, orgId, ['manage'], humanActorId);
    const conflictsRes = await notionApp.request(`/${intId}/notion/conflicts`);
    expect(conflictsRes.status).toBe(200);
    const conflictsBody = (await conflictsRes.json()) as {
      items: { taskId: string }[];
      linkedPageCount: number;
    };
    expect(conflictsBody.linkedPageCount).toBeGreaterThanOrEqual(1);
    expect(conflictsBody.items.some((c) => c.taskId === 'task-linked-1')).toBe(true);

    const intApp = appWithActor(integrations, orgId, ['manage'], humanActorId);
    const createSub = await intApp.request(`/${intId}/event-subscriptions`, {
      method: 'POST',
      headers: J,
      body: JSON.stringify({ provider: 'notion', externalSubscriptionId: 'chan-1' }),
    });
    expect(createSub.status).toBe(201);
    const sub = (await createSub.json()) as { id: string; status: string };
    expect(sub.status).toBe('active');

    const patchSub = await intApp.request(`/${intId}/event-subscriptions/${sub.id}`, {
      method: 'PATCH',
      headers: J,
      body: JSON.stringify({ status: 'revoked' }),
    });
    expect(patchSub.status).toBe(200);
    expect(((await patchSub.json()) as { status: string }).status).toBe('revoked');

    const listSubs = await intApp.request(`/${intId}/event-subscriptions`);
    expect(listSubs.status).toBe(200);

    const delSub = await intApp.request(`/${intId}/event-subscriptions/${sub.id}`, {
      method: 'DELETE',
    });
    expect(delSub.status).toBe(200);
  });
});
