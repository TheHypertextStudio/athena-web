import type * as DbModule from '@docket/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as NotifyModule from '../../src/mcp/notify';
import { getMigratedDb } from '../support/db';

let schema!: typeof DbModule;
let notify!: typeof NotifyModule;

beforeAll(async () => {
  schema = await getMigratedDb();
  notify = await import('../../src/mcp/notify');
});

afterAll(async () => {
  await notify.resetNotifications();
  vi.useRealTimers();
});

/** The channels this connection listens on. PGlite shares one session with the listener. */
async function channels(): Promise<number> {
  const result: unknown = await schema.db.execute(sql`select pg_listening_channels() as name`);
  return (result as { rows: unknown[] }).rows.length;
}

describe('the MCP listener on a quiet database', () => {
  it('lets go after a quiet spell and listens again at the next query', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    const detach = await notify.attachStream('session-1', () => undefined);
    expect(await channels()).toBe(1);

    await vi.advanceTimersByTimeAsync(notify.LISTEN_RELEASE_IDLE_MS + 60_000);
    // This query sees the released state, and also counts as the database waking.
    expect(await channels()).toBe(0);
    await vi.waitFor(async () => {
      expect(await channels()).toBe(1);
    });
    detach?.();
  });
});
