import { describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { appWithActor } from '../support/routes-harness';
import { schema, connect } from '../mcp/library-fixtures';
import { seedMcpSurfaceOrg } from '../mcp/mcp-surface-fixtures';

const Created = z.object({ resource: z.object({ id: z.string() }) });

describe('work resource management', () => {
  it('hides a removed file immediately and durably retries storage cleanup', async () => {
    const s = await seedMcpSurfaceOrg(schema.db, schema, ['view', 'contribute', 'manage']);
    const client = await connect(s.ctx);
    const result = await client.callTool({
      name: 'upload_resource',
      arguments: {
        orgId: s.orgId,
        subjectType: 'program',
        subjectId: s.programId,
        requestId: 'cleanup',
        fileName: 'brief.txt',
        contentBase64: Buffer.from('Brief').toString('base64'),
      },
    });
    const id = Created.parse(result.structuredContent).resource.id;
    const router = (await import('../../src/routes/work-resources')).default;
    const app = appWithActor(router, s.orgId, ['view', 'contribute', 'manage'], s.actorId);
    const { getContainer } = await import('../../src/container');
    const deletion = vi
      .spyOn(getContainer().blob, 'delete')
      .mockRejectedValue(new Error('storage unavailable'));
    try {
      expect(
        (await app.request(`/program/${s.programId}/${id}`, { method: 'DELETE' })).status,
      ).toBe(200);
      expect((await app.request(`/program/${s.programId}/${id}/download`)).status).toBe(404);
      expect(
        await schema.db.select().from(schema.attachment).where(eq(schema.attachment.id, id)),
      ).toHaveLength(0);
      const [pending] = await schema.db
        .select()
        .from(schema.attachmentBlobCleanup)
        .where(eq(schema.attachmentBlobCleanup.organizationId, s.orgId));
      expect(pending?.attempts).toBeGreaterThan(0);
    } finally {
      deletion.mockRestore();
    }
    const { processAttachmentBlobCleanup } =
      await import('../../src/content/deliverable-blob-cleanup');
    await schema.db
      .update(schema.attachmentBlobCleanup)
      .set({ nextAttemptAt: new Date(0) })
      .where(eq(schema.attachmentBlobCleanup.organizationId, s.orgId));
    await processAttachmentBlobCleanup();
    expect(
      await schema.db.select().from(schema.attachment).where(eq(schema.attachment.id, id)),
    ).toHaveLength(0);
  });

  it.each(['task', 'project', 'program', 'initiative'] as const)(
    'lists, downloads and removes agent files on a %s',
    async (subjectType) => {
      const s = await seedMcpSurfaceOrg(schema.db, schema, ['view', 'contribute', 'manage']);
      const client = await connect(s.ctx);
      const subjectId = s[`${subjectType}Id`];
      const result = await client.callTool({
        name: 'upload_resource',
        arguments: {
          orgId: s.orgId,
          subjectType,
          subjectId,
          requestId: 'managed',
          fileName: 'report.html',
          mimeType: 'text/html',
          contentBase64: Buffer.from('<h1>Report</h1>').toString('base64'),
        },
      });
      expect(result.isError, JSON.stringify(result)).not.toBe(true);
      const id = Created.parse(result.structuredContent).resource.id;
      const router = (await import('../../src/routes/work-resources')).default;
      const app = appWithActor(router, s.orgId, ['view', 'contribute', 'manage'], s.actorId);
      const path = `/${subjectType}/${subjectId}`;
      const list = await app.request(path);
      expect(list.status).toBe(200);
      expect(await list.json()).toMatchObject({ items: [{ id, kind: 'file' }] });
      const download = await app.request(`${path}/${id}/download`);
      expect(download.headers.get('Content-Disposition')).toMatch(/^attachment;/);
      expect(await download.text()).toBe('<h1>Report</h1>');
      expect((await app.request(`/${subjectType}/${s.task2Id}/${id}/download`)).status).toBe(404);
      expect((await app.request(`${path}/${id}`, { method: 'DELETE' })).status).toBe(200);
      expect((await app.request(`${path}/${id}/download`)).status).toBe(404);
      expect(
        await schema.db.select().from(schema.attachment).where(eq(schema.attachment.id, id)),
      ).toHaveLength(0);
    },
  );
});

const Resource = z.object({
  id: z.string(),
  purpose: z.string(),
  note: z.string(),
  subjectType: z.string(),
});
const Inherited = z.object({
  groups: z.array(
    z.object({
      subjectType: z.string(),
      subjectId: z.string(),
      name: z.string(),
      items: z.array(Resource),
    }),
  ),
});

async function linkedWork() {
  const s = await seedMcpSurfaceOrg(schema.db, schema, ['view', 'contribute', 'manage']);
  await schema.db
    .update(schema.task)
    .set({ projectId: s.projectId })
    .where(eq(schema.task.id, s.taskId));
  await schema.db
    .update(schema.project)
    .set({ programId: s.programId })
    .where(eq(schema.project.id, s.projectId));
  await schema.db
    .insert(schema.initiativeProject)
    .values({ initiativeId: s.initiativeId, projectId: s.projectId, organizationId: s.orgId });
  await schema.db
    .insert(schema.initiativeProgram)
    .values({ initiativeId: s.initiativeId, programId: s.programId, organizationId: s.orgId });
  const router = (await import('../../src/routes/work-resources')).default;
  const app = appWithActor(router, s.orgId, ['view', 'contribute', 'manage'], s.actorId);
  return { s, app };
}

async function addLink(
  app: Awaited<ReturnType<typeof linkedWork>>['app'],
  path: string,
  body: Record<string, string>,
) {
  const response = await app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: crypto.randomUUID(), ...body }),
  });
  expect(response.status).toBe(200);
  return Resource.parse(await response.json());
}

describe('resource purpose, notes and parent resources', () => {
  it('records a purpose and note on a new link and changes them later', async () => {
    const { s, app } = await linkedWork();
    const path = `/project/${s.projectId}`;
    const created = await addLink(app, path, {
      title: 'Brief',
      url: 'https://example.test/brief',
      purpose: 'decision',
      note: 'Approved in review.',
    });
    expect(created).toMatchObject({ purpose: 'decision', note: 'Approved in review.' });
    const patched = await app.request(`${path}/${created.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ purpose: 'question', note: '  Who signs off?  ' }),
    });
    expect(patched.status).toBe(200);
    expect(Resource.parse(await patched.json())).toMatchObject({
      purpose: 'question',
      note: 'Who signs off?',
    });
    const empty = await app.request(`${path}/${created.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(empty.status).toBe(422);
    const elsewhere = await app.request(`/task/${s.taskId}/${created.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ note: 'x' }),
    });
    expect(elsewhere.status).toBe(404);
  });

  it('shows each parent record’s resources in its children without copying them', async () => {
    const { s, app } = await linkedWork();
    const projectLink = await addLink(app, `/project/${s.projectId}`, {
      title: 'Project brief',
      url: 'https://example.test/project',
    });
    await addLink(app, `/program/${s.programId}`, {
      title: 'Program charter',
      url: 'https://example.test/program',
      purpose: 'guidance',
    });
    await addLink(app, `/initiative/${s.initiativeId}`, {
      title: 'Initiative goal',
      url: 'https://example.test/initiative',
    });

    const forTask = Inherited.parse(
      await (await app.request(`/task/${s.taskId}/inherited`)).json(),
    );
    expect(forTask.groups.map((group) => [group.subjectType, group.name])).toEqual([
      ['project', 'Proj'],
    ]);
    expect(forTask.groups[0]?.items.map((item) => item.id)).toEqual([projectLink.id]);

    const forProject = Inherited.parse(
      await (await app.request(`/project/${s.projectId}/inherited`)).json(),
    );
    expect(forProject.groups.map((group) => group.subjectType)).toEqual(['program', 'initiative']);

    const forProgram = Inherited.parse(
      await (await app.request(`/program/${s.programId}/inherited`)).json(),
    );
    expect(forProgram.groups.map((group) => group.subjectType)).toEqual(['initiative']);

    const forInitiative = Inherited.parse(
      await (await app.request(`/initiative/${s.initiativeId}/inherited`)).json(),
    );
    expect(forInitiative.groups).toEqual([]);

    await app.request(`/project/${s.projectId}/${projectLink.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ note: 'Read this first.' }),
    });
    const refreshed = Inherited.parse(
      await (await app.request(`/task/${s.taskId}/inherited`)).json(),
    );
    expect(refreshed.groups[0]?.items[0]?.note).toBe('Read this first.');
    expect(
      await schema.db
        .select()
        .from(schema.attachment)
        .where(eq(schema.attachment.subjectId, s.taskId)),
    ).toHaveLength(0);
  });

  it('leaves out parents the reader cannot see', async () => {
    const { s, app } = await linkedWork();
    await addLink(app, `/project/${s.projectId}`, {
      title: 'Project brief',
      url: 'https://example.test/project',
    });
    await schema.db
      .update(schema.project)
      .set({ archivedAt: new Date() })
      .where(eq(schema.project.id, s.projectId));
    const forTask = Inherited.parse(
      await (await app.request(`/task/${s.taskId}/inherited`)).json(),
    );
    expect(forTask.groups).toEqual([]);
    const { readable } = await import('../../src/content/resource-parents');
    await expect(
      readable({ orgId: s.orgId, actorId: s.actorId, subjectType: 'task', subjectId: 'missing' }),
    ).resolves.toBe(false);
  });

  it('opens PDFs and images in the browser viewer and downloads everything else', async () => {
    const s = await seedMcpSurfaceOrg(schema.db, schema, ['view', 'contribute', 'manage']);
    const client = await connect(s.ctx);
    const router = (await import('../../src/routes/work-resources')).default;
    const app = appWithActor(router, s.orgId, ['view', 'contribute', 'manage'], s.actorId);
    const upload = async (fileName: string, mimeType: string) => {
      const result = await client.callTool({
        name: 'upload_resource',
        arguments: {
          orgId: s.orgId,
          subjectType: 'task',
          subjectId: s.taskId,
          requestId: fileName,
          fileName,
          mimeType,
          contentBase64: Buffer.from('%PDF-1.4').toString('base64'),
        },
      });
      return Created.parse(result.structuredContent).resource.id;
    };
    const pdf = await upload('invoice.pdf', 'application/pdf');
    const png = await upload('plan.png', 'image/png');
    const html = await upload('page.html', 'text/html');
    const open = (id: string) => app.request(`/task/${s.taskId}/${id}/download?disposition=inline`);

    const pdfResponse = await open(pdf);
    expect(pdfResponse.headers.get('Content-Disposition')).toMatch(/^inline;/);
    expect(pdfResponse.headers.get('Content-Security-Policy')).not.toContain('sandbox');
    const pngResponse = await open(png);
    expect(pngResponse.headers.get('Content-Disposition')).toMatch(/^inline;/);
    expect(pngResponse.headers.get('Content-Security-Policy')).toContain('sandbox');
    const htmlResponse = await open(html);
    expect(htmlResponse.headers.get('Content-Disposition')).toMatch(/^attachment;/);
  });
});
