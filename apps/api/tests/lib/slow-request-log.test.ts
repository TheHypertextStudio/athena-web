import { db } from '@docket/db';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { flushDeferredWork } from '../../src/lib/after-response';
import { slowRequestLog } from '../../src/lib/slow-request-log';

/** An app whose `/work/:id` route sends two queries and takes `millis` of clock time. */
function app(millis: () => number): Hono {
  const clock = { now: 0 };
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
  const result = new Hono();
  result.use('*', slowRequestLog);
  result.get('/work/:id', async (c) => {
    await db.execute(sql`select 1`);
    await db.execute(sql`select 2`);
    clock.now += millis();
    return c.json({ ok: true });
  });
  return result;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('slow request log', () => {
  it('says how many queries a slow request sent, and probes the database once a minute', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const handler = app(() => 1_500);

    await handler.request('/work/secret-id');
    await flushDeferredWork();
    await handler.request('/work/secret-id');
    await flushDeferredWork();

    const lines = warn.mock.calls.map(([, line]) => line as Record<string, unknown>);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ route: '/work/:id', totalMs: 1_500, queries: 2, status: 200 });
    expect(lines[0]?.['database']).toMatchObject({
      roundTripMs: expect.any(Number) as number,
      jit: expect.any(String) as string,
    });
    expect(lines[1]?.['database']).toBeNull();
    expect(JSON.stringify(lines)).not.toContain('secret-id');
  });

  it('stays quiet for a request under a second', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await app(() => 20).request('/work/1');
    await flushDeferredWork();

    expect(warn).not.toHaveBeenCalled();
  });
});
