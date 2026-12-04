/** Storage invariants for a Hub's weekly focus. */
import { resolve } from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { assertDefined } from '@docket/test-utils';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { hub, user, weeklyFocusWeek } from '../../src/schema';

const client = new PGlite('memory://');
const db = drizzle(client);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../../drizzle') });
});
afterAll(async () => {
  await client.close();
});

/** Create a person with their own Hub. */
async function seedHub(email: string): Promise<string> {
  const [person] = await db.insert(user).values({ name: 'Planner', email }).returning();
  const [row] = await db
    .insert(hub)
    .values({ userId: assertDefined(person).id })
    .returning();
  return assertDefined(row).id;
}

describe('weekly focus storage', () => {
  it('starts a week with no draft, accepted version or check-in', async () => {
    const hubId = await seedHub('fresh-week@example.com');
    const [week] = await db
      .insert(weeklyFocusWeek)
      .values({ hubId, weekStartDate: '2026-11-02' })
      .returning();
    expect(week).toMatchObject({ revision: 0, draft: null, accepted: [], checkIns: [] });
  });

  it('keeps one row per Hub and Monday without blocking another Hub or week', async () => {
    const hubId = await seedHub('one-week@example.com');
    const otherHubId = await seedHub('other-week@example.com');
    await db.insert(weeklyFocusWeek).values({ hubId, weekStartDate: '2026-11-02' });

    await expect(
      db.insert(weeklyFocusWeek).values({ hubId, weekStartDate: '2026-11-02' }),
    ).rejects.toThrow();
    await db.insert(weeklyFocusWeek).values([
      { hubId, weekStartDate: '2026-11-09' },
      { hubId: otherHubId, weekStartDate: '2026-11-02' },
    ]);
  });

  it('moves updatedAt when a revision is saved', async () => {
    const hubId = await seedHub('revised-week@example.com');
    const past = new Date('2026-01-01T00:00:00Z');
    const [week] = await db
      .insert(weeklyFocusWeek)
      .values({ hubId, weekStartDate: '2026-11-02', updatedAt: past })
      .returning();
    const [saved] = await db
      .update(weeklyFocusWeek)
      .set({ revision: 1 })
      .where(eq(weeklyFocusWeek.id, assertDefined(week).id))
      .returning();
    expect(saved?.revision).toBe(1);
    expect(saved?.updatedAt.getTime()).toBeGreaterThan(past.getTime());
  });

  it('removes the weeks with their Hub', async () => {
    const hubId = await seedHub('deleted-week@example.com');
    await db.insert(weeklyFocusWeek).values({ hubId, weekStartDate: '2026-11-02' });
    await db.delete(hub).where(eq(hub.id, hubId));
    expect(await db.select().from(weeklyFocusWeek).where(eq(weeklyFocusWeek.hubId, hubId))).toEqual(
      [],
    );
  });
});
