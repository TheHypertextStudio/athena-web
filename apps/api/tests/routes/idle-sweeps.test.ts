import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as CronModule from '../../src/routes/cron';
import type * as NextDueModule from '../../src/services/next-due';
import { getDb } from '../support/routes-harness';

let schema!: typeof DbModule;
let nextDue!: typeof NextDueModule;
let cron!: (typeof CronModule)['default'];

const NOW = new Date('2026-05-04T10:10:00.000Z');
const later = (minutes: number): Date => new Date(NOW.getTime() + minutes * 60_000);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  schema = await getDb();
  nextDue = await import('../../src/services/next-due');
  cron = (await import('../../src/routes/cron')).default;
});

afterAll(() => {
  vi.useRealTimers();
});

/** Call one sweep as the scheduler does, returning its body and how many queries it sent. */
async function sweep(path: string): Promise<{ body: unknown; queries: number }> {
  let queries = 0;
  schema.setDatabaseQueryObserver(() => {
    queries += 1;
  });
  try {
    const response = await cron.request(path, {
      method: 'POST',
      headers: { 'x-cron-secret': 'test-cron-secret' },
    });
    expect(response.status).toBe(200);
    return { body: await response.json(), queries };
  } finally {
    schema.setDatabaseQueryObserver(undefined);
  }
}

describe('scheduled sweeps on an idle database', () => {
  const idle = { body: { swept: false, reason: 'database_idle' }, queries: 0 };

  it('sends no query once nothing has used the database, until someone does', async () => {
    vi.setSystemTime(later(0));
    expect((await sweep('/expired-sessions-sweep')).queries).toBeGreaterThan(0);

    vi.setSystemTime(later(15));
    expect(await sweep('/expired-sessions-sweep')).toEqual(idle);

    await schema.db.select({ id: schema.user.id }).from(schema.user).limit(1);
    vi.setSystemTime(later(16));
    expect((await sweep('/expired-sessions-sweep')).queries).toBeGreaterThan(0);
  });

  it('does not treat its own queries as use', async () => {
    vi.setSystemTime(later(120));
    await sweep('/search-index');
    vi.setSystemTime(later(125));
    expect(await sweep('/search-index')).toEqual(idle);
  });

  it('wakes for a deadline it saw on its last run', async () => {
    vi.setSystemTime(later(180));
    const [person] = await schema.db
      .insert(schema.user)
      .values({ name: 'Digest reader', email: 'idle-digest@example.com' })
      .returning({ id: schema.user.id });
    const userId = assertDefined(person).id;
    await schema.db.insert(schema.hub).values({
      userId,
      preferences: { timezone: 'UTC', digest: { enabled: true, sendAtLocalTime: '13:30' } },
    });

    // 13:10, twenty minutes before the send time, and quiet long enough to skip.
    vi.setSystemTime(later(195));
    await sweep('/daily-digests');
    vi.setSystemTime(later(199));
    expect(await sweep('/daily-digests')).toEqual(idle);
    vi.setSystemTime(later(200));
    expect((await sweep('/daily-digests')).queries).toBeGreaterThan(0);

    await schema.db.delete(schema.hub).where(eq(schema.hub.userId, userId));
  });
});

describe('health checks on an idle database', () => {
  it('asks at most once in a while, and again whenever the database is in use', async () => {
    const { checkSparingly, IDLE_CHECK_INTERVAL_MS } = await import('../../src/routes/health');
    const check = vi.fn(() => Promise.resolve('ok' as const));
    const sparing = checkSparingly(check);

    vi.setSystemTime(later(600));
    await sparing();
    vi.setSystemTime(later(606));
    await expect(sparing()).resolves.toBe('ok');
    expect(check).toHaveBeenCalledTimes(1);

    await schema.db.select({ id: schema.user.id }).from(schema.user).limit(1);
    vi.setSystemTime(later(607));
    await sparing();
    expect(check).toHaveBeenCalledTimes(2);

    vi.setSystemTime(new Date(later(607).getTime() + IDLE_CHECK_INTERVAL_MS));
    await sparing();
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('keeps checking while the answer is bad', async () => {
    const { checkSparingly } = await import('../../src/routes/health');
    const check = vi.fn(() => Promise.resolve('unreachable' as const));
    const sparing = checkSparingly(check);

    vi.setSystemTime(later(900));
    await sparing();
    vi.setSystemTime(later(906));
    await expect(sparing()).resolves.toBe('unreachable');
    expect(check).toHaveBeenCalledTimes(2);
  });
});

describe('next known due times', () => {
  it('reports tomorrow for a digest whose time has passed today', async () => {
    const [person] = await schema.db
      .insert(schema.user)
      .values({ name: 'Late reader', email: 'late-digest@example.com' })
      .returning({ id: schema.user.id });
    await schema.db.insert(schema.hub).values({
      userId: assertDefined(person).id,
      preferences: { timezone: 'UTC', digest: { enabled: true, sendAtLocalTime: '08:00' } },
    });

    const next = await nextDue.NEXT_DUE['daily-digests']?.(NOW);

    expect(next?.toISOString()).toBe('2026-05-05T08:00:00.000Z');
  });

  it('answers with nothing for each timed sweep when there is no timed work', async () => {
    for (const job of [
      'athena-triggers',
      'athena-dispatch',
      'day-cadence',
      'elicitation-deadlines',
    ]) {
      await expect(nextDue.NEXT_DUE[job]?.(NOW), job).resolves.toBeNull();
    }
  });
});
