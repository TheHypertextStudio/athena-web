/** Storage invariants for Notion mirror state and for people attributed by an external source. */
import { resolve } from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { assertDefined } from '@docket/test-utils';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  actor,
  externalActor,
  integration,
  notionLinkedPageState,
  notionMirrorDatabase,
  notionMirrorRow,
  notionMirrorState,
  organization,
  sourcePersonReference,
  user,
} from '../../src/schema';

const client = new PGlite('memory://');
const db = drizzle(client);
const PAST = new Date('2026-01-01T00:00:00Z');

let organizationId: string;
let integrationId: string;
let seeded = 0;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../../drizzle') });
});
afterAll(async () => {
  await client.close();
});
beforeEach(async () => {
  seeded += 1;
  const [org] = await db
    .insert(organization)
    .values({ name: 'Mirror Co', slug: `mirror-co-${seeded}` })
    .returning();
  organizationId = assertDefined(org).id;
  const [connected] = await db
    .insert(integration)
    .values({ organizationId, provider: 'notion', pattern: 'connector' })
    .returning();
  integrationId = assertDefined(connected).id;
});

describe('Notion mirror storage', () => {
  it('keeps one designed database per integration and entity kind', async () => {
    const design = { organizationId, integrationId, entityType: 'task', title: 'Tasks' } as const;
    const [designed] = await db.insert(notionMirrorDatabase).values(design).returning();
    expect(designed).toMatchObject({ enabled: true, provisionedAt: null, propertyMap: {} });
    await expect(db.insert(notionMirrorDatabase).values(design)).rejects.toThrow();
  });

  it('holds several rows awaiting a page but never two rows on one page', async () => {
    const row = { organizationId, integrationId, entityType: 'task' } as const;
    await db.insert(notionMirrorRow).values([
      { ...row, entityId: 'task-1' },
      { ...row, entityId: 'task-2' },
    ]);
    const [placed] = await db
      .update(notionMirrorRow)
      .set({ externalPageId: 'page-1' })
      .where(eq(notionMirrorRow.entityId, 'task-1'))
      .returning();
    expect(placed?.externalPageId).toBe('page-1');
    await expect(
      db
        .update(notionMirrorRow)
        .set({ externalPageId: 'page-1' })
        .where(eq(notionMirrorRow.entityId, 'task-2')),
    ).rejects.toThrow();
  });

  it('links a task to one page and a page to one task', async () => {
    const link = { organizationId, integrationId, taskId: 'task-1', externalPageId: 'page-1' };
    await db.insert(notionLinkedPageState).values({ ...link, updatedAt: PAST });
    await expect(
      db.insert(notionLinkedPageState).values({ ...link, taskId: 'task-2' }),
    ).rejects.toThrow();
    await expect(
      db.insert(notionLinkedPageState).values({ ...link, externalPageId: 'page-2' }),
    ).rejects.toThrow();
    const [read] = await db
      .update(notionLinkedPageState)
      .set({ bodyState: 'truncated' })
      .where(eq(notionLinkedPageState.integrationId, integrationId))
      .returning();
    expect(read?.updatedAt.getTime()).toBeGreaterThan(PAST.getTime());
  });

  it('leaves newer demand pending when an older generation is applied', async () => {
    await db
      .insert(notionMirrorState)
      .values({ integrationId, organizationId, desiredGeneration: 3, updatedAt: PAST });
    const [state] = await db
      .update(notionMirrorState)
      .set({ appliedGeneration: 2 })
      .where(eq(notionMirrorState.integrationId, integrationId))
      .returning();
    expect(state).toMatchObject({ desiredGeneration: 3, appliedGeneration: 2 });
    expect(state?.updatedAt.getTime()).toBeGreaterThan(PAST.getTime());
  });

  it('removes all mirror state with the integration', async () => {
    const scope = { organizationId, integrationId };
    await db.insert(notionMirrorState).values(scope);
    await db.insert(notionMirrorRow).values({ ...scope, entityType: 'task', entityId: 'task-1' });
    await db.delete(integration).where(eq(integration.id, integrationId));
    expect(
      await db
        .select()
        .from(notionMirrorState)
        .where(eq(notionMirrorState.integrationId, integrationId)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(notionMirrorRow)
        .where(eq(notionMirrorRow.integrationId, integrationId)),
    ).toEqual([]);
  });
});

describe('source person attribution storage', () => {
  it('keeps the source name after the linked workspace person is deleted', async () => {
    const [account] = await db
      .insert(user)
      .values({ name: 'Maya', email: `maya-${seeded}@example.com` })
      .returning();
    const [person] = await db
      .insert(actor)
      .values({
        organizationId,
        kind: 'human',
        displayName: 'Maya',
        userId: assertDefined(account).id,
      })
      .returning();
    const [external] = await db
      .insert(externalActor)
      .values({ organizationId, integrationId, externalId: 'notion-maya', displayName: 'Maya C.' })
      .returning();
    const reference = {
      organizationId,
      externalActorId: assertDefined(external).id,
      subjectType: 'task',
      subjectId: 'task-1',
      field: 'assignee',
      sourceDisplayName: 'Maya C.',
    };
    const [saved] = await db.insert(sourcePersonReference).values(reference).returning();
    await expect(db.insert(sourcePersonReference).values(reference)).rejects.toThrow();

    const byId = eq(sourcePersonReference.id, assertDefined(saved).id);
    const actorId = assertDefined(person).id;
    const [linked] = await db
      .update(sourcePersonReference)
      .set({ actorId })
      .where(byId)
      .returning();
    expect(linked?.actorId).toBe(actorId);

    await db.delete(actor).where(eq(actor.id, actorId));
    const [kept] = await db.select().from(sourcePersonReference).where(byId);
    expect(kept).toMatchObject({ actorId: null, sourceDisplayName: 'Maya C.' });
  });
});
