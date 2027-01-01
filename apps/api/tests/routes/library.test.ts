/** `GET /v1/orgs/:orgId/library/:kind/:id` — opening one link or file from the Library. */
import type * as DbModule from '@docket/db';
import { beforeAll, describe, expect, it } from 'vitest';

import type { LibraryItemOut } from '../../src/contracts/library';
import {
  appWithAuthenticatedActor,
  getDb,
  one,
  seedTask,
  seedTaskAccessOrg,
} from '../support/routes-harness';

let schema: typeof DbModule;
let library: unknown;

beforeAll(async () => {
  schema = await getDb();
  library = (await import('../../src/routes/library')).default;
});

/** A workspace with a task the caller can see, and the Library routes signed in as them. */
async function fixture() {
  const base = await seedTaskAccessOrg(schema.db, schema);
  const task = await seedTask(schema.db, schema, base.statusId, {
    organizationId: base.orgId,
    teamId: base.teamId,
    title: 'Plan the tram line',
    state: 'todo',
    createdBy: base.humanActorId,
  });
  const app = await appWithAuthenticatedActor(
    schema.db,
    schema,
    library,
    base.orgId,
    ['contribute'],
    base.humanActorId,
  );
  return { ...base, taskId: task.id, app };
}

/** Attach a text file to a task and return its id. */
async function textFile(orgId: string, taskId: string): Promise<string> {
  const { getContainer } = await import('../../src/container');
  const blobKey = `library-route/${schema.genId()}`;
  const bytes = new TextEncoder().encode('The viaduct opens in May.');
  await getContainer().blob.put(blobKey, bytes, 'text/plain');
  const row = one(
    await schema.db
      .insert(schema.attachment)
      .values({
        organizationId: orgId,
        subjectType: 'task',
        subjectId: taskId,
        kind: 'file',
        title: 'Schedule',
        fileName: 'schedule.txt',
        mimeType: 'text/plain',
        byteSize: bytes.byteLength,
        blobKey,
      })
      .returning(),
  );
  return row.id;
}

describe('opening a Library item', () => {
  it('returns a file with how it begins and the task it is on, before it is indexed', async () => {
    const f = await fixture();
    const id = await textFile(f.orgId, f.taskId);
    const response = await f.app.request(`/attachment/${id}`);
    expect(response.status).toBe(200);
    const item = (await response.json()) as LibraryItemOut;
    expect(item).toMatchObject({
      title: 'Schedule',
      excerpt: 'The viaduct opens in May.',
      metadata: { subjectType: 'task', subjectId: f.taskId, fileName: 'schedule.txt' },
    });
    expect(JSON.stringify(item)).not.toContain('library-route/');
  });

  it('returns a link without an excerpt', async () => {
    const f = await fixture();
    const link = one(
      await schema.db
        .insert(schema.externalResource)
        .values({
          organizationId: f.orgId,
          provider: 'web',
          canonicalKey: `web:${schema.genId()}`,
          canonicalUrl: 'https://example.com/tram',
          title: 'Tram study',
        })
        .returning(),
    );
    const response = await f.app.request(`/external_resource/${link.id}`);
    expect(await response.json()).toMatchObject({
      title: 'Tram study',
      sourceUrl: 'https://example.com/tram',
      excerpt: null,
    });
  });

  it('returns the page a linked attachment points to, with its fetched title, summary and picture', async () => {
    const f = await fixture();
    const page = one(
      await schema.db
        .insert(schema.externalResource)
        .values({
          organizationId: f.orgId,
          provider: 'web',
          canonicalKey: `web:${schema.genId()}`,
          canonicalUrl: 'https://example.com/tram-route',
          title: 'Tram route options',
          description: 'Three routes along the river, with costs.',
          siteName: 'City Transit',
          thumbnailUrl: 'https://example.com/route.png',
          unfurlStatus: 'ok',
        })
        .returning(),
    );
    const link = one(
      await schema.db
        .insert(schema.attachment)
        .values({
          organizationId: f.orgId,
          subjectType: 'task',
          subjectId: f.taskId,
          kind: 'url',
          title: 'Route options',
          url: 'https://example.com/tram-route',
          externalResourceId: page.id,
        })
        .returning(),
    );
    const item = (await (await f.app.request(`/attachment/${link.id}`)).json()) as LibraryItemOut;
    expect(item.page).toMatchObject({
      id: page.id,
      title: 'Tram route options',
      description: 'Three routes along the river, with costs.',
      siteName: 'City Transit',
      thumbnailUrl: 'https://example.com/route.png',
    });
  });

  it('gives a file no page', async () => {
    const f = await fixture();
    const id = await textFile(f.orgId, f.taskId);
    const item = (await (await f.app.request(`/attachment/${id}`)).json()) as LibraryItemOut;
    expect(item.page).toBeNull();
  });

  it('reports another workspace’s file as not found, and refuses an unknown kind', async () => {
    const f = await fixture();
    const other = await fixture();
    const id = await textFile(other.orgId, other.taskId);
    expect((await f.app.request(`/attachment/${id}`)).status).toBe(404);
    expect((await f.app.request(`/task/${f.taskId}`)).status).toBe(422);
  });
});
