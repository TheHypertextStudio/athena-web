/** Tests for Public Brief sibling mention rewriting and opted-in resource access/revocation. */
import type * as DbModule from '@docket/db';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';

import { getContainer } from '../../src/container';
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

async function publishApp(orgId: string, capabilities: readonly string[], actorId: string) {
  const publications = (await import('../../src/routes/publish')).default;
  return appWithActor(publications, orgId, capabilities, actorId);
}

async function publicApp() {
  const publicBriefs = (await import('../../src/routes/publish-public')).default;
  const app = new Hono<AppEnv>();
  app.route('/', publicBriefs);
  app.onError(onError);
  return app;
}

async function seedOrgWithSlug(slug: string): Promise<{
  orgId: string;
  teamId: string;
  humanActorId: string;
  statusId: StatusIdLookup;
}> {
  const seeded = await seedBaseOrg(db, schema);
  await db
    .update(schema.organization)
    .set({ slug })
    .where(eq(schema.organization.id, seeded.orgId));
  return seeded;
}

async function seedProject(
  orgId: string,
  statusId: StatusIdLookup,
  name: string,
  description: string | null = null,
): Promise<string> {
  return one(
    await db
      .insert(schema.project)
      .values({
        organizationId: orgId,
        name,
        description,
        status: 'planned',
        statusId: statusId('project', 'planned'),
      })
      .returning({ id: schema.project.id }),
  ).id;
}

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

describe('Public Brief mentions and opted-in resources', () => {
  it('rewrites published sibling mentions and degrades private, task, and cross-org mentions to plain text', async () => {
    const mine = await seedOrgWithSlug('mentions-mine');
    const other = await seedOrgWithSlug('mentions-other');

    const siblingId = await seedProject(mine.orgId, mine.statusId, 'Published sibling');
    const privateId = await seedProject(mine.orgId, mine.statusId, 'Secret internal plan');
    const otherId = await seedProject(other.orgId, other.statusId, 'Other workspace plan');
    const taskId = one(
      await db
        .insert(schema.task)
        .values({
          organizationId: mine.orgId,
          teamId: mine.teamId,
          title: 'Private task item',
          state: 'todo',
          statusId: mine.statusId('task', 'todo'),
        })
        .returning({ id: schema.task.id }),
    ).id;

    const description = [
      `See [Sibling launch](/orgs/${mine.orgId}/projects/${siblingId}).`,
      `Ignore [Secret internal](/orgs/${mine.orgId}/projects/${privateId}).`,
      `Ignore [Task link](/orgs/${mine.orgId}/tasks/${taskId}).`,
      `Ignore [Other org](/orgs/${other.orgId}/projects/${otherId}).`,
    ].join(' ');
    const mainId = await seedProject(mine.orgId, mine.statusId, 'Main brief', description);

    await db.insert(schema.workspaceDomain).values({
      organizationId: mine.orgId,
      host: 'mentions.example.com',
      verificationToken: 'c'.repeat(32),
      verifiedAt: new Date(),
    });

    const pub = await publishApp(mine.orgId, ['contribute'], mine.humanActorId);
    const anon = await publicApp();

    const siblingRes = await pub.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        subjectKind: 'project',
        subjectId: siblingId,
        slug: 'sibling-launch',
      }),
    });
    expect(siblingRes.status).toBe(201);

    const mainRes = await pub.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subjectKind: 'project', subjectId: mainId, slug: 'main-brief' }),
    });
    expect(mainRes.status).toBe(201);

    const shared = await anon.request('/briefs/mentions-mine/main-brief');
    expect(shared.status).toBe(200);
    const sharedBody = (await shared.json()) as { description: string };
    expect(sharedBody.description).toContain(
      '[Sibling launch](/briefs/mentions-mine/sibling-launch)',
    );
    expect(sharedBody.description).not.toContain('/orgs/');
    expect(sharedBody.description).toContain('Ignore Secret internal.');
    expect(sharedBody.description).toContain('Ignore Task link.');
    expect(sharedBody.description).toContain('Ignore Other org.');
    expect(sharedBody.description).not.toContain('Secret internal plan');
    expect(sharedBody.description).not.toContain('Other workspace plan');

    const custom = await anon.request('/briefs/domain/main-brief?host=mentions.example.com');
    expect(custom.status).toBe(200);
    const customBody = (await custom.json()) as { description: string };
    expect(customBody.description).toContain('[Sibling launch](/sibling-launch)');
  });

  it('serves opted-in file and link resources and revokes access on deselect, slug change, or unpublish', async () => {
    const mine = await seedOrgWithSlug('resources-mine');
    const other = await seedOrgWithSlug('resources-other');
    const projectId = await seedProject(mine.orgId, mine.statusId, 'Resource showcase');
    const otherProjectId = await seedProject(other.orgId, other.statusId, 'Other project');

    await db.insert(schema.workspaceDomain).values({
      organizationId: mine.orgId,
      host: 'briefs-res.example.com',
      verificationToken: 'd'.repeat(32),
      verifiedAt: new Date(),
    });

    const blobKey = `test-brief-res-${Date.now()}.txt`;
    const payload = new TextEncoder().encode('Public architecture summary');
    await getContainer().blob.put(blobKey, payload, 'text/plain');

    const optedFileId = one(
      await db
        .insert(schema.attachment)
        .values({
          organizationId: mine.orgId,
          subjectType: 'project',
          subjectId: projectId,
          kind: 'file',
          title: 'Architecture Brief',
          fileName: 'architecture-brief.txt',
          mimeType: 'text/plain',
          byteSize: payload.byteLength,
          blobKey,
          createdBy: mine.humanActorId,
        })
        .returning({ id: schema.attachment.id }),
    ).id;

    const privateFileId = one(
      await db
        .insert(schema.attachment)
        .values({
          organizationId: mine.orgId,
          subjectType: 'project',
          subjectId: projectId,
          kind: 'file',
          title: 'Internal Draft',
          fileName: 'internal-draft.txt',
          mimeType: 'text/plain',
          byteSize: payload.byteLength,
          blobKey,
          createdBy: mine.humanActorId,
        })
        .returning({ id: schema.attachment.id }),
    ).id;

    const optedLinkId = one(
      await db
        .insert(schema.attachment)
        .values({
          organizationId: mine.orgId,
          subjectType: 'project',
          subjectId: projectId,
          kind: 'url',
          title: 'Design Spec',
          url: 'https://specs.example.com/design',
          createdBy: mine.humanActorId,
        })
        .returning({ id: schema.attachment.id }),
    ).id;

    const otherOrgFileId = one(
      await db
        .insert(schema.attachment)
        .values({
          organizationId: other.orgId,
          subjectType: 'project',
          subjectId: otherProjectId,
          kind: 'file',
          title: 'Foreign file',
          fileName: 'foreign.txt',
          mimeType: 'text/plain',
          byteSize: payload.byteLength,
          blobKey,
          createdBy: other.humanActorId,
        })
        .returning({ id: schema.attachment.id }),
    ).id;

    const pub = await publishApp(mine.orgId, ['contribute'], mine.humanActorId);
    const anon = await publicApp();

    const deniedCrossOrg = await pub.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        subjectKind: 'project',
        subjectId: projectId,
        slug: 'resource-showcase',
        includedResources: [{ kind: 'attachment', id: otherOrgFileId }],
      }),
    });
    expect(deniedCrossOrg.status).toBe(404);

    const createdRes = await pub.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        subjectKind: 'project',
        subjectId: projectId,
        slug: 'resource-showcase',
        includedResources: [
          { kind: 'attachment', id: optedFileId },
          { kind: 'attachment', id: optedLinkId },
        ],
      }),
    });
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as { id: string };

    const briefRes = await anon.request('/briefs/resources-mine/resource-showcase');
    expect(briefRes.status).toBe(200);
    const brief = (await briefRes.json()) as {
      resources: { id: string; title: string; href: string; format: string | null }[];
    };
    expect(brief.resources.map((r) => r.id).sort()).toEqual([optedFileId, optedLinkId].sort());
    expect(brief.resources.some((r) => r.id === privateFileId)).toBe(false);
    const linkEntry = brief.resources.find((r) => r.id === optedLinkId);
    expect(linkEntry?.href).toBe('https://specs.example.com/design');
    expect(linkEntry?.format).toBe('specs.example.com');

    const fileRes = await anon.request(
      `/briefs/resources-mine/resource-showcase/resources/${optedFileId}`,
    );
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers.get('cache-control')).toBe('no-store');
    expect(fileRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await fileRes.text()).toBe('Public architecture summary');

    const customFileRes = await anon.request(
      `/briefs/domain/resource-showcase/resources/${optedFileId}?host=briefs-res.example.com`,
    );
    expect(customFileRes.status).toBe(200);
    expect(customFileRes.headers.get('cache-control')).toBe('no-store');

    const wrongHostRes = await anon.request(
      `/briefs/domain/resource-showcase/resources/${optedFileId}?host=evil.example.com`,
    );
    expect(wrongHostRes.status).toBe(404);
    expect(wrongHostRes.headers.get('cache-control')).toBe('no-store');

    const privateAttempt = await anon.request(
      `/briefs/resources-mine/resource-showcase/resources/${privateFileId}`,
    );
    expect(privateAttempt.status).toBe(404);
    expect(privateAttempt.headers.get('cache-control')).toBe('no-store');

    const moved = await pub.request(`/${created.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug: 'moved-showcase' }),
    });
    expect(moved.status).toBe(200);
    const oldSlugFile = await anon.request(
      `/briefs/resources-mine/resource-showcase/resources/${optedFileId}`,
    );
    expect(oldSlugFile.status).toBe(404);
    expect(oldSlugFile.headers.get('cache-control')).toBe('no-store');

    const deselected = await pub.request(`/${created.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ includedResources: [] }),
    });
    expect(deselected.status).toBe(200);
    const afterDeselect = await anon.request(
      `/briefs/resources-mine/moved-showcase/resources/${optedFileId}`,
    );
    expect(afterDeselect.status).toBe(404);
    expect(afterDeselect.headers.get('cache-control')).toBe('no-store');

    const restored = await pub.request(`/${created.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ includedResources: [{ kind: 'attachment', id: optedFileId }] }),
    });
    expect(restored.status).toBe(200);
    const unpublished = await pub.request(`/${created.id}`, { method: 'DELETE' });
    expect(unpublished.status).toBe(200);
    const afterUnpublish = await anon.request(
      `/briefs/resources-mine/moved-showcase/resources/${optedFileId}`,
    );
    expect(afterUnpublish.status).toBe(404);
    expect(afterUnpublish.headers.get('cache-control')).toBe('no-store');
  });
});
