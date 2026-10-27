import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';
import type * as DbModule from '@docket/db';

import type { AppEnv } from '../../src/context';
import { notionMirrorApp } from '../../src/routes/notion-mirror';
import { appWithActor, getDb, one, seedBaseOrg } from '../support/routes-harness';
import { workspacePolicy } from '../../../../domains/connections/tests/notion-workspace-fixtures';

let schema: typeof DbModule;
beforeAll(async () => {
  schema = await getDb();
});

/** Seed an actual organization-level manager grant instead of relying on injected role labels. */
async function workspaceFixture() {
  const base = await seedBaseOrg(schema.db, schema);
  const connection = one(
    await schema.db
      .insert(schema.integration)
      .values({
        organizationId: base.orgId,
        provider: 'notion',
        pattern: 'connector',
        status: 'connected',
        createdBy: base.humanActorId,
      })
      .returning(),
  );
  await schema.db.insert(schema.grant).values({
    organizationId: base.orgId,
    subjectKind: 'actor',
    subjectId: base.humanActorId,
    resourceKind: 'organization',
    resourceId: base.orgId,
    capabilities: ['manage'],
    effect: 'allow',
  });
  const router = new Hono<AppEnv>().route('/:id', notionMirrorApp);
  return {
    ...base,
    connection,
    router,
    app: appWithActor(router, base.orgId, ['manage'], base.humanActorId),
  };
}

describe('Notion adoption review routes', () => {
  it('discovers and saves a local disabled proposal through the existing connection route', async () => {
    const { app, connection } = await workspaceFixture();
    const root = `/${connection.id}/workspace`;
    const discovery = await app.request(`${root}/discovery`);
    expect(discovery.status).toBe(200);
    expect(await discovery.json()).toMatchObject({ integrationId: connection.id, sources: [] });
    expect((await app.request(`${root}/adoption-preview`)).status).toBe(404);
    const saved = await app.request(`${root}/adoption-preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(workspacePolicy({ selections: [], audience: null, homePageId: null })),
    });
    expect(saved.status).toBe(200);
    const manifest: unknown = await saved.json();
    expect(manifest).toMatchObject({ activation: 'disabled', status: 'needs_review', revision: 1 });
    expect(await (await app.request(`${root}/adoption-preview`)).json()).toEqual(manifest);
    expect((await app.request(`${root}/activate`, { method: 'POST' })).status).toBe(404);
  });

  it('rejects unsupported activation flags and isolates foreign integrations', async () => {
    const { app, connection } = await workspaceFixture();
    const unsupported = await app.request(`/${connection.id}/workspace/adoption-preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...workspacePolicy(), activate: true }),
    });
    expect(unsupported.status).toBe(422);
    const foreign = await workspaceFixture();
    expect((await app.request(`/${foreign.connection.id}/workspace/discovery`)).status).toBe(404);
  });

  it('requires both route capability and a persisted manager grant', async () => {
    const { router, orgId, connection } = await workspaceFixture();
    const stranger = one(
      await schema.db
        .insert(schema.actor)
        .values({ organizationId: orgId, kind: 'human', displayName: 'Reader' })
        .returning(),
    );
    const path = `/${connection.id}/workspace/discovery`;
    expect((await appWithActor(router, orgId, ['view'], stranger.id).request(path)).status).toBe(
      403,
    );
    expect((await appWithActor(router, orgId, ['manage'], stranger.id).request(path)).status).toBe(
      403,
    );
  });
});
