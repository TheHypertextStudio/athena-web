import type * as DbModule from '@docket/db';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';

import type { AppEnv } from '../../src/context';
import { appWithActor, getDb, seedTaskAccessOrg } from '../support/routes-harness';

let schema: typeof DbModule;
let db: typeof DbModule.db;
let routes: Hono<AppEnv>;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  const { default: documentMediaRoutes } = await import('../../src/routes/document-media');
  routes = new Hono<AppEnv>().route('/document-media', documentMediaRoutes);
});

describe('document-media routes', () => {
  it('uploads video, streams byte ranges inline with nosniff, enforces tenant boundaries, and deletes', async () => {
    const orgA = await seedTaskAccessOrg(db, schema);
    const orgB = await seedTaskAccessOrg(db, schema);
    const appA = appWithActor(routes, orgA.orgId, ['contribute', 'view'], orgA.humanActorId);
    const appB = appWithActor(routes, orgB.orgId, ['view'], orgB.humanActorId);

    const payload = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const form = new FormData();
    form.set('file', new File([payload], 'demo.mp4', { type: 'video/mp4' }));
    const created = await appA.request('/document-media', { method: 'POST', body: form });
    expect(created.status).toBe(201);
    const body = (await created.json()) as { id: string; mediaKind: string; url: string };
    expect(body.mediaKind).toBe('video');
    expect(body.url).toBe(`/v1/orgs/${orgA.orgId}/document-media/${body.id}`);

    const partial = await appA.request(`/document-media/${body.id}`, {
      headers: { Range: 'bytes=2-5' },
    });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-disposition')).toContain('inline;');
    expect(partial.headers.get('x-content-type-options')).toBe('nosniff');
    expect(partial.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(new Uint8Array(await partial.arrayBuffer())).toEqual(new Uint8Array([2, 3, 4, 5]));

    expect((await appB.request(`/document-media/${body.id}`)).status).toBe(404);
    expect((await appA.request(`/document-media/${body.id}`, { method: 'DELETE' })).status).toBe(
      200,
    );
    expect((await appA.request(`/document-media/${body.id}`)).status).toBe(404);
  });

  it('serves non-media files as safe attachment downloads', async () => {
    const org = await seedTaskAccessOrg(db, schema);
    const app = appWithActor(routes, org.orgId, ['contribute', 'view'], org.humanActorId);
    const form = new FormData();
    form.set('file', new File(['<svg/>'], 'diagram.svg', { type: 'image/svg+xml' }));
    const created = await app.request('/document-media', { method: 'POST', body: form });
    expect(created.status).toBe(201);
    const body = (await created.json()) as { id: string; mediaKind: string };
    expect(body.mediaKind).toBe('file');
    const served = await app.request(`/document-media/${body.id}`);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-disposition')).toContain('attachment;');
    expect(served.headers.get('content-type')).toBe('application/octet-stream');
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
