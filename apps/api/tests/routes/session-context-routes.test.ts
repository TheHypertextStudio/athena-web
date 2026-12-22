/** Context on running agent work: who can read, add, save and remove it, and when it goes. */
import type {
  SessionContextItemOut,
  SessionContextOut,
} from '@docket/athena/session-context-contract';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import { getContainer } from '../../src/container';
import type sessionContextRoutes from '../../src/routes/session-context-routes';
import {
  contextClient,
  seedContextWorld,
  type ContextWorld,
  type WorkTarget,
} from '../support/session-context-fixtures';

let routes: typeof sessionContextRoutes;
let world: ContextWorld;

beforeAll(async () => {
  routes = (await import('../../src/routes/session-context-routes')).default;
  world = await seedContextWorld();
});

const as = (userId: string) => contextClient(routes, userId);

async function contextOf(userId: string, target: WorkTarget): Promise<SessionContextOut> {
  const res = await as(userId).read(target);
  expect(res.status).toBe(200);
  return (await res.json()) as SessionContextOut;
}

async function item(res: Response, status = 201): Promise<SessionContextItemOut> {
  expect(res.status).toBe(status);
  return (await res.json()) as SessionContextItemOut;
}

/** The task's resources. */
async function resources(at: ContextWorld) {
  const { attachment, db } = at.schema;
  return db.select().from(attachment).where(eq(attachment.subjectId, at.taskId));
}

describe('context on a claimed task', () => {
  it('is shared by everyone who can see the task and added to by those who can change it', async () => {
    const at = await seedContextWorld();
    const note = await item(
      await as(at.ownerId).add(at.claim, { kind: 'text', text: 'Budget is $4,000\nNo Fridays' }),
    );
    await item(await as(at.ownerId).add(at.claim, { kind: 'url', url: 'https://example.com/a' }));

    expect(note.title).toBe('Budget is $4,000');
    const seen = await contextOf(at.viewerId, at.claim);
    expect(seen.items.map((one) => one.text ?? one.url)).toEqual([
      'Budget is $4,000\nNo Fridays',
      'https://example.com/a',
    ]);
    expect(seen).toMatchObject({ canAdd: false, canSave: false });
    expect(await contextOf(at.ownerId, at.claim)).toMatchObject({ canAdd: true, canSave: true });
    expect((await as(at.viewerId).add(at.claim, { kind: 'text', text: 'Hi' })).status).toBe(403);
    expect((await as(at.viewerId).save(note.id)).status).toBe(403);
    expect((await as(at.viewerId).remove(note.id)).status).toBe(403);
  });

  it('does not exist for anyone outside the workspace', async () => {
    const at = await seedContextWorld();
    const file = await item(
      await as(at.ownerId).upload(at.claim, new File(['a,b'], 'costs.csv', { type: 'text/csv' })),
    );
    const outsider = as(at.outsiderId);
    expect((await outsider.read(at.claim)).status).toBe(404);
    expect((await outsider.add(at.claim, { kind: 'text', text: 'Hi' })).status).toBe(404);
    expect((await outsider.download(file.id)).status).toBe(404);
    expect((await outsider.save(file.id)).status).toBe(404);
    expect((await outsider.remove(file.id)).status).toBe(404);
  });

  it('reads as empty and refuses more once the claim closes', async () => {
    const at = await seedContextWorld();
    const file = await item(
      await as(at.ownerId).upload(at.claim, new File(['a,b'], 'costs.csv', { type: 'text/csv' })),
    );
    await at.schema.db
      .update(at.schema.workClaim)
      .set({ releasedAt: new Date(), outcome: 'done' })
      .where(eq(at.schema.workClaim.id, at.claim.id));

    expect(await contextOf(at.ownerId, at.claim)).toEqual({
      items: [],
      canAdd: false,
      canSave: true,
    });
    expect((await as(at.ownerId).add(at.claim, { kind: 'text', text: 'Late' })).status).toBe(409);
    expect((await as(at.ownerId).download(file.id)).status).toBe(404);
  });
});

describe('context on Athena’s work', () => {
  it('belongs only to the person she works for, even on a shared task', async () => {
    const note = await item(
      await as(world.ownerId).add(world.athena, { kind: 'text', text: 'Ask for Dana' }),
    );
    expect((await contextOf(world.ownerId, world.athena)).items).toHaveLength(1);
    expect((await as(world.viewerId).read(world.athena)).status).toBe(404);
    expect((await as(world.viewerId).remove(note.id)).status).toBe(404);
  });

  it('is not offered on the ongoing conversation, which never ends', async () => {
    const at = await seedContextWorld();
    await at.schema.db
      .update(at.schema.agentSession)
      .set({ kind: 'chat', taskId: null })
      .where(eq(at.schema.agentSession.id, at.athena.id));
    expect((await as(at.ownerId).read(at.athena)).status).toBe(404);
  });
});

describe('one item', () => {
  it('downloads as a file and never as a page', async () => {
    const page = new File(['<script>1</script>'], 'Offer é.html', { type: 'text/html' });
    const added = await item(await as(world.ownerId).upload(world.claim, page));
    expect(added.file).toEqual({ name: 'Offer é.html', mimeType: 'text/html', byteSize: 18 });

    const res = await as(world.viewerId).download(added.id);
    expect(await res.text()).toBe('<script>1</script>');
    expect(res.headers.get('content-disposition')).toBe(
      "attachment; filename*=UTF-8''Offer%20%C3%A9.html",
    );
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('is saved to the task once and outlives being removed from the work', async () => {
    const at = await seedContextWorld();
    const owner = as(at.ownerId);
    const note = await item(await owner.add(at.claim, { kind: 'text', text: 'Floor plan notes' }));
    const link = await item(
      await owner.add(at.claim, { kind: 'url', url: 'https://example.com/plan', title: 'Plan' }),
    );

    const saved = await item(await owner.save(note.id), 200);
    expect(saved.attachmentId).not.toBeNull();
    expect((await item(await owner.save(note.id), 200)).attachmentId).toBe(saved.attachmentId);
    await item(await owner.save(link.id), 200);
    expect((await owner.remove(note.id)).status).toBe(204);

    const kept = await resources(at);
    expect(kept.map((row) => [row.title, row.kind]).sort()).toEqual([
      ['Floor plan notes', 'file'],
      ['Plan', 'url'],
    ]);
    expect((await contextOf(at.ownerId, at.claim)).items.map((one) => one.title)).toEqual(['Plan']);
  });

  it('saves a file with its own name and bytes, and names an unnameable note', async () => {
    const at = await seedContextWorld();
    const owner = as(at.ownerId);
    const file = await item(
      await owner.upload(at.claim, new File(['a,b'], 'costs.csv', { type: 'text/csv' })),
    );
    const note = await item(await owner.add(at.claim, { kind: 'text', text: '???' }));

    await item(await owner.save(file.id), 200);
    await item(await owner.save(note.id), 200);

    const kept = await resources(at);
    expect(kept.map((row) => [row.fileName, row.mimeType, row.byteSize]).sort()).toEqual([
      ['Notes.md', 'text/markdown', 3],
      ['costs.csv', 'text/csv', 3],
    ]);
  });

  it('is not found when its bytes are gone or the id names nothing', async () => {
    const at = await seedContextWorld();
    const owner = as(at.ownerId);
    const file = await item(await owner.upload(at.claim, new File(['a,b'], 'costs.csv')));
    const { db, sessionContextItem } = at.schema;
    const [row] = await db
      .select({ blobKey: sessionContextItem.blobKey })
      .from(sessionContextItem)
      .where(eq(sessionContextItem.id, file.id));
    await getContainer().blob.delete(row?.blobKey ?? '');

    expect((await owner.download(file.id)).status).toBe(404);
    expect((await owner.save(file.id)).status).toBe(404);
    expect(await resources(at)).toEqual([]);
    expect((await owner.download(at.taskId)).status).toBe(404);
  });

  it('is refused when it is empty, not a web link, or the twenty-first', async () => {
    const at = await seedContextWorld();
    const owner = as(at.ownerId);
    expect((await owner.add(at.claim, { kind: 'text', text: '  ' })).status).toBe(422);
    expect((await owner.add(at.claim, { kind: 'url', url: 'javascript:alert(1)' })).status).toBe(
      422,
    );
    expect((await owner.upload(at.claim, new File([], 'empty.txt'))).status).toBe(422);
    for (let n = 1; n <= 20; n += 1) {
      await item(await owner.add(at.claim, { kind: 'text', text: `Note ${String(n)}` }));
    }
    expect((await owner.add(at.claim, { kind: 'text', text: 'Note 21' })).status).toBe(409);
  });
});
