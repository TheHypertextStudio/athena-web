/**
 * What a published brief serves to a reader with no session: its pictures, video, and audio.
 *
 * @remarks
 * Every read is checked against the live description, so removing a file, renaming the brief, or
 * withdrawing it revokes the address on the next request.
 */
import type * as DbModule from '@docket/db';
import { serializeDocumentFigure, serializeDocumentMedia } from '@docket/markdown-tree';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';

import type { AppEnv } from '../../src/context';
import { onError } from '../../src/error';
import {
  appWithActor,
  getDb,
  one,
  seedBaseOrg,
  type StatusIdLookup,
} from '../support/routes-harness';

type Db = typeof DbModule.db;

let schema: typeof DbModule;
let db: Db;

/** A publish/withdraw router mounted with the given capabilities. */
async function publishApp(orgId: string, capabilities: readonly string[], actorId = 'actor_test') {
  const publications = (await import('../../src/routes/publish')).default;
  return appWithActor(publications, orgId, capabilities, actorId);
}

/** The anonymous brief reader, mounted exactly as `server.ts` mounts it: no session at all. */
async function publicApp() {
  const publicBriefs = (await import('../../src/routes/publish-public')).default;
  const app = new Hono<AppEnv>();
  app.route('/', publicBriefs);
  app.onError(onError);
  return app;
}

/**
 * Seed an org whose own identity slug is `name`, so its briefs are addressable at a name the
 * test chose rather than `seedBaseOrg`'s random one.
 *
 * @remarks
 * There is no separate "claim a public name" step anymore — every org's own `organization.slug`
 * (`seedBaseOrg` already gives it a real, random one) is its default brief address from the
 * moment it exists. This helper just overwrites that slug with a caller-chosen value so tests can
 * assert against a readable name instead of `seedBaseOrg`'s `org-xxxxxxxx`.
 */
async function seedPublishingOrg(name: string): Promise<{
  orgId: string;
  teamId: string;
  humanActorId: string;
  statusId: StatusIdLookup;
}> {
  const seeded = await seedBaseOrg(db, schema);
  await db
    .update(schema.organization)
    .set({ slug: name })
    .where(eq(schema.organization.id, seeded.orgId));
  return seeded;
}

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

/** The published project a media file is added to. */
interface PublishedProject {
  readonly orgId: string;
  readonly projectId: string;
}

describe('public brief media reads', () => {
  async function publishedImageFixture(): Promise<{
    anon: Awaited<ReturnType<typeof publicApp>>;
    imageId: string;
    orgId: string;
    projectId: string;
    publicationId: string;
    slug: string;
    workspace: string;
  }> {
    const workspace = `image-ws-${Math.random().toString(36).slice(2, 8)}`;
    const { orgId, humanActorId, statusId } = await seedPublishingOrg(workspace);
    const imageId = `image-${Math.random().toString(36).slice(2, 12)}`;
    const blobKey = `document-images/${orgId}/${imageId}`;
    const figure = serializeDocumentFigure({
      version: 1,
      src: `/v1/orgs/${orgId}/images/${imageId}`,
      alt: 'A bus at a stop',
      decorative: false,
      caption: 'Route 109 at Maryland Parkway.',
      creditText: 'Regional Transportation Commission',
      licenseText: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    });
    const projectId = one(
      await db
        .insert(schema.project)
        .values({
          organizationId: orgId,
          name: 'Published image',
          description: figure,
          status: 'planned',
          statusId: statusId('project', 'planned'),
        })
        .returning({ id: schema.project.id }),
    ).id;
    await db.insert(schema.documentImage).values({
      id: imageId,
      organizationId: orgId,
      createdBy: humanActorId,
      blobKey,
      fileName: 'bus.png',
      mimeType: 'image/png',
      byteSize: 4,
    });
    const { getContainer } = await import('../../src/container');
    await getContainer().blob.put(blobKey, new Uint8Array([1, 2, 3, 4]), 'image/png');
    const publication = (await (
      await (
        await publishApp(orgId, ['contribute'], humanActorId)
      ).request('/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subjectKind: 'project', subjectId: projectId, slug: 'with-image' }),
      })
    ).json()) as { id: string; slug: string };
    return {
      anon: await publicApp(),
      imageId,
      orgId,
      projectId,
      publicationId: publication.id,
      slug: publication.slug,
      workspace,
    };
  }

  /** Add one stored media file to the fixture and show it in the published description. */
  async function showMedia(
    fixture: PublishedProject,
    mimeType: string,
    kind: 'video' | 'audio' | 'file',
  ): Promise<string> {
    const mediaId = `media-${Math.random().toString(36).slice(2, 12)}`;
    const blobKey = `document-media/${fixture.orgId}/${mediaId}`;
    const creator = one(
      await db
        .select({ id: schema.actor.id })
        .from(schema.actor)
        .where(eq(schema.actor.organizationId, fixture.orgId))
        .limit(1),
    ).id;
    await db.insert(schema.documentMedia).values({
      id: mediaId,
      organizationId: fixture.orgId,
      createdBy: creator,
      blobKey,
      fileName: 'clip',
      mimeType,
      mediaKind: kind,
      byteSize: 4,
    });
    const { getContainer } = await import('../../src/container');
    await getContainer().blob.put(blobKey, new Uint8Array([1, 2, 3, 4]), mimeType);
    await db
      .update(schema.project)
      .set({
        description: serializeDocumentMedia({
          version: 1,
          kind,
          src: `/v1/orgs/${fixture.orgId}/document-media/${mediaId}`,
          fileName: 'clip',
          mimeType,
          byteSize: 4,
        }),
      })
      .where(eq(schema.project.id, fixture.projectId));
    return mediaId;
  }

  it('plays a video the brief shows, with ranges, and stops when it is removed', async () => {
    const fixture = await publishedImageFixture();
    const mediaId = await showMedia(fixture, 'video/mp4', 'video');
    const path = `/briefs/${fixture.workspace}/${fixture.slug}/media/${mediaId}`;

    const whole = await fixture.anon.request(path);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('video/mp4');
    expect(whole.headers.get('cache-control')).toBe('no-store');

    const part = await fixture.anon.request(path, { headers: { Range: 'bytes=1-2' } });
    expect(part.status).toBe(206);
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([2, 3]);

    await db
      .update(schema.project)
      .set({ description: 'Gone.' })
      .where(eq(schema.project.id, fixture.projectId));
    expect((await fixture.anon.request(path)).status).toBe(404);
  });

  it('keeps video private on a brief published before video was public, until it is published again', async () => {
    const fixture = await publishedImageFixture();
    const mediaId = await showMedia(fixture, 'video/mp4', 'video');
    await db
      .update(schema.publication)
      .set({ sharesMedia: false })
      .where(eq(schema.publication.id, fixture.publicationId));
    const brief = `/briefs/${fixture.workspace}/${fixture.slug}`;

    expect((await fixture.anon.request(`${brief}/media/${mediaId}`)).status).toBe(404);
    expect(await (await fixture.anon.request(brief)).json()).toMatchObject({ sharesMedia: false });

    const app = await publishApp(fixture.orgId, ['contribute']);
    await app.request(`/${fixture.publicationId}`, { method: 'DELETE' });
    await app.request(`/${fixture.publicationId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ published: true }),
    });
    expect((await fixture.anon.request(`${brief}/media/${mediaId}`)).status).toBe(200);
  });

  it('keeps a file card in a brief private', async () => {
    const fixture = await publishedImageFixture();
    const mediaId = await showMedia(fixture, 'application/pdf', 'file');

    const response = await fixture.anon.request(
      `/briefs/${fixture.workspace}/${fixture.slug}/media/${mediaId}`,
    );
    expect(response.status).toBe(404);
  });

  it('serves audio through a verified custom domain', async () => {
    const fixture = await publishedImageFixture();
    const mediaId = await showMedia(fixture, 'audio/mpeg', 'audio');
    const host = `media-${Math.random().toString(36).slice(2, 8)}.example`;
    await db.insert(schema.workspaceDomain).values({
      organizationId: fixture.orgId,
      host,
      verificationToken: 'm'.repeat(32),
      verifiedAt: new Date(),
    });

    const response = await fixture.anon.request(
      `/briefs/domain/${fixture.slug}/media/${mediaId}?host=${host}`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('audio/mpeg');
  });

  it('serves referenced raster bytes without a session and disables caching', async () => {
    const fixture = await publishedImageFixture();
    const response = await fixture.anon.request(
      `/briefs/${fixture.workspace}/${fixture.slug}/images/${fixture.imageId}`,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('content-disposition')).toBe('inline');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3, 4]);
  });

  it('revokes a removed image immediately and restores it after a live edit', async () => {
    const fixture = await publishedImageFixture();
    const path = `/briefs/${fixture.workspace}/${fixture.slug}/images/${fixture.imageId}`;
    const original = one(
      await db
        .select({ description: schema.project.description })
        .from(schema.project)
        .where(eq(schema.project.id, fixture.projectId)),
    ).description;

    await db
      .update(schema.project)
      .set({ description: 'The image was removed.' })
      .where(eq(schema.project.id, fixture.projectId));
    expect((await fixture.anon.request(path)).status).toBe(404);

    await db
      .update(schema.project)
      .set({ description: original })
      .where(eq(schema.project.id, fixture.projectId));
    expect((await fixture.anon.request(path)).status).toBe(200);
  });

  it('revokes old slugs and withdrawn briefs without waiting for a cache', async () => {
    const fixture = await publishedImageFixture();
    const app = await publishApp(fixture.orgId, ['contribute']);
    const oldPath = `/briefs/${fixture.workspace}/${fixture.slug}/images/${fixture.imageId}`;

    await app.request(`/${fixture.publicationId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug: 'moved-image' }),
    });
    expect((await fixture.anon.request(oldPath)).status).toBe(404);
    const movedPath = `/briefs/${fixture.workspace}/moved-image/images/${fixture.imageId}`;
    expect((await fixture.anon.request(movedPath)).status).toBe(200);

    await app.request(`/${fixture.publicationId}`, { method: 'DELETE' });
    expect((await fixture.anon.request(movedPath)).status).toBe(404);
  });

  it('serves through a verified custom domain and refuses a cross-workspace image id', async () => {
    const fixture = await publishedImageFixture();
    const host = `images-${Math.random().toString(36).slice(2, 8)}.example`;
    await db.insert(schema.workspaceDomain).values({
      organizationId: fixture.orgId,
      host,
      verificationToken: 'i'.repeat(32),
      verifiedAt: new Date(),
    });
    expect(
      (
        await fixture.anon.request(
          `/briefs/domain/${fixture.slug}/images/${fixture.imageId}?host=${host}`,
        )
      ).status,
    ).toBe(200);

    const other = await seedBaseOrg(db, schema);
    const foreignImageId = `image-${Math.random().toString(36).slice(2, 12)}`;
    await db.insert(schema.documentImage).values({
      id: foreignImageId,
      organizationId: other.orgId,
      createdBy: other.humanActorId,
      blobKey: `document-images/${other.orgId}/${foreignImageId}`,
      fileName: 'private.png',
      mimeType: 'image/png',
      byteSize: 1,
    });
    const crossWorkspaceFigure = serializeDocumentFigure({
      version: 1,
      src: `/v1/orgs/${other.orgId}/images/${foreignImageId}`,
      alt: 'Private image',
      decorative: false,
    });
    await db
      .update(schema.project)
      .set({ description: crossWorkspaceFigure })
      .where(eq(schema.project.id, fixture.projectId));

    expect(
      (
        await fixture.anon.request(
          `/briefs/${fixture.workspace}/${fixture.slug}/images/${foreignImageId}`,
        )
      ).status,
    ).toBe(404);
  });
});
