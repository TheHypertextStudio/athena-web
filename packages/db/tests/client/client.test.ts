import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertDefined } from '@docket/test-utils';

/**
 * Tests for the driver-selecting client.
 *
 * Driver selection is unit-tested at the IO boundary so the root test run does not
 * repeatedly start embedded PGlite. Real migration/schema behavior is covered in
 * `db.test.ts`.
 */

type CloseMock = ReturnType<typeof vi.fn>;

interface PgliteClientDouble {
  readonly dataDir: string;
  readonly close: CloseMock;
  readonly exec: CloseMock;
  readonly listen: CloseMock;
}

const clientMocks = vi.hoisted(() => ({
  drizzlePglite: vi.fn(),
  drizzlePostgres: vi.fn(),
  pgliteClients: [] as PgliteClientDouble[],
  postgres: vi.fn(),
  postgresClients: [] as { end: CloseMock; listen: CloseMock }[],
  PGlite: vi.fn(),
}));

vi.mock('@electric-sql/pglite', () => ({ PGlite: clientMocks.PGlite }));
vi.mock('drizzle-orm/pglite', () => ({ drizzle: clientMocks.drizzlePglite }));
vi.mock('drizzle-orm/postgres-js', () => ({ drizzle: clientMocks.drizzlePostgres }));
vi.mock('postgres', () => ({ default: clientMocks.postgres }));

/** Read an arbitrary (non-typed) member off the lazy `db` Proxy without `this`-binding lint. */
function touch(db: unknown, prop: string): unknown {
  return (db as Record<string, unknown>)[prop];
}

function makeDrizzleDouble(): Record<string, unknown> {
  return {
    execute: vi.fn(async () => ({ rows: [] })),
    insert: vi.fn(),
    query: {},
    select: vi.fn(),
  };
}

function resetDriverMocks(): void {
  clientMocks.pgliteClients.length = 0;
  clientMocks.postgresClients.length = 0;
  clientMocks.PGlite.mockReset();
  clientMocks.drizzlePglite.mockReset();
  clientMocks.drizzlePostgres.mockReset();
  clientMocks.postgres.mockReset();

  clientMocks.PGlite.mockImplementation(function PGliteDouble(dataDir: string) {
    const client = {
      close: vi.fn(async () => undefined),
      dataDir,
      exec: vi.fn(async () => undefined),
      listen: vi.fn(async () => vi.fn(async () => undefined)),
    };
    clientMocks.pgliteClients.push(client);
    return client;
  });
  clientMocks.drizzlePglite.mockImplementation(() => makeDrizzleDouble());
  clientMocks.drizzlePostgres.mockImplementation(() => makeDrizzleDouble());
  clientMocks.postgres.mockImplementation(() => {
    const client = {
      unsafe: vi.fn(),
      begin: vi.fn(),
      listen: vi.fn(async () => ({ unlisten: vi.fn() })),
      end: vi.fn(async () => undefined),
    };
    clientMocks.postgresClients.push(client);
    return client;
  });
}

beforeEach(() => {
  vi.resetModules();
  resetDriverMocks();
});

afterEach(async () => {
  const { closeDb } = await import('../../src/client');
  await closeDb();
});

describe('db client driver selection', () => {
  it('throws a helpful error when DATABASE_URL is unset', async () => {
    vi.stubEnv('DATABASE_URL', undefined);
    const { db } = await import('../../src/client');
    // First property access triggers lazy construction -> throws.
    expect(() => touch(db, 'select')).toThrow(/DATABASE_URL is not set/);
    expect(clientMocks.PGlite).not.toHaveBeenCalled();
  });

  it('builds a pglite client for a pglite:// memory URL', async () => {
    vi.stubEnv('DATABASE_URL', 'pglite://memory');
    const { db } = await import('../../src/client');
    // A pglite drizzle client exposes the query builder + relational `query`.
    expect(typeof touch(db, 'select')).toBe('function');
    expect(touch(db, 'query')).toBeTypeOf('object');
    expect(clientMocks.PGlite).toHaveBeenCalledWith('memory://');
    expect(clientMocks.drizzlePglite).toHaveBeenCalledWith(
      clientMocks.pgliteClients[0],
      expect.objectContaining({ schema: expect.any(Object) }),
    );
  });

  it('pins a pglite session to UTC so server-stamped times read back correctly', async () => {
    vi.stubEnv('DATABASE_URL', 'pglite://memory');
    const { db } = await import('../../src/client');
    touch(db, 'select');
    expect(assertDefined(clientMocks.pgliteClients[0]).exec).toHaveBeenCalledWith(
      "SET TIME ZONE 'UTC'",
    );
  });

  it('builds a pglite client for a bare pglite: URL (default memory)', async () => {
    vi.stubEnv('DATABASE_URL', 'pglite:');
    const { db } = await import('../../src/client');
    expect(typeof touch(db, 'insert')).toBe('function');
    expect(clientMocks.PGlite).toHaveBeenCalledWith('memory://');
  });

  it('builds a pglite client for an on-disk pglite path', async () => {
    // Point at an existing temp dir so the path branch can create its store there.
    const dir = mkdtempSync(join(tmpdir(), 'docket-client-'));
    vi.stubEnv('DATABASE_URL', `pglite://${dir}`);
    try {
      const { db } = await import('../../src/client');
      expect(typeof touch(db, 'select')).toBe('function');
      expect(clientMocks.PGlite).toHaveBeenCalledWith(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('binds function members to the real client (Proxy bind branch)', async () => {
    vi.stubEnv('DATABASE_URL', 'pglite://memory');
    const { db } = await import('../../src/client');
    const select = touch(db, 'select') as () => unknown;
    expect(typeof select).toBe('function');
    // Calling the detached reference must not throw on `this` (it was bound).
    expect(() => select()).not.toThrow();
  });

  it('closes and clears the cached pglite client', async () => {
    vi.stubEnv('DATABASE_URL', 'pglite://memory');
    const { closeDb, db } = await import('../../src/client');
    expect(typeof touch(db, 'select')).toBe('function');
    const firstClient = assertDefined(clientMocks.pgliteClients[0]);

    await closeDb();

    expect(firstClient.close).toHaveBeenCalledTimes(1);
    expect(clientMocks.PGlite).toHaveBeenCalledTimes(1);
    expect(typeof touch(db, 'select')).toBe('function');
    expect(clientMocks.PGlite).toHaveBeenCalledTimes(2);
  });

  it('boots an in-memory pglite client from an installed template', async () => {
    vi.stubEnv('DATABASE_URL', 'pglite://memory');
    const template = new Blob(['snapshot']);
    const { db, setPgliteTemplate } = await import('../../src/client');
    setPgliteTemplate(template);
    touch(db, 'select');
    expect(clientMocks.PGlite).toHaveBeenCalledWith('memory://', { loadDataDir: template });
  });

  it('ignores a template for an on-disk pglite path, which already holds its own state', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'docket-client-'));
    vi.stubEnv('DATABASE_URL', `pglite://${dir}`);
    try {
      const { db, setPgliteTemplate } = await import('../../src/client');
      setPgliteTemplate(new Blob(['snapshot']));
      touch(db, 'select');
      expect(clientMocks.PGlite).toHaveBeenCalledWith(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a template installed after the client exists, since it would be ignored', async () => {
    vi.stubEnv('DATABASE_URL', 'pglite://memory');
    const { db, setPgliteTemplate } = await import('../../src/client');
    touch(db, 'select');
    expect(() => {
      setPgliteTemplate(new Blob(['snapshot']));
    }).toThrow(/before the first use/);
  });

  it('exposes the full schema namespace', async () => {
    const { fullSchema } = await import('../../src/client');
    expect(fullSchema).toHaveProperty('organization');
    expect(fullSchema).toHaveProperty('task');
    expect(fullSchema).toHaveProperty('organizationRelations');
  });

  it('builds a postgres-js client for a non-pglite DATABASE_URL', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://user:pass@localhost:5432/docket');
    const { db } = await import('../../src/client');
    expect(typeof touch(db, 'select')).toBe('function');
    expect(clientMocks.postgres).toHaveBeenCalledWith(
      'postgres://user:pass@localhost:5432/docket',
      expect.objectContaining({ prepare: false }),
    );
    expect(clientMocks.drizzlePostgres).toHaveBeenCalledWith(
      clientMocks.postgresClients[0],
      expect.objectContaining({ schema: expect.any(Object) }),
    );
    expect(clientMocks.PGlite).not.toHaveBeenCalled();
  });

  it('subscribes to a NOTIFY channel through the pglite driver LISTEN', async () => {
    vi.stubEnv('DATABASE_URL', 'pglite://memory');
    const { listenToChannel } = await import('../../src/client');
    const handler = vi.fn();

    const unlisten = await listenToChannel('mcp_notify', handler);

    const client = assertDefined(clientMocks.pgliteClients[0]);
    expect(client.listen).toHaveBeenCalledWith('mcp_notify', handler);
    expect(typeof unlisten).toBe('function');
    // The resolved value is `client.listen`'s own resolved unsub function, returned as-is.
    await expect(unlisten()).resolves.toBeUndefined();
  });

  it('gives each postgres-js subscription its own client, and ends it to unsubscribe', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://user:pass@localhost:5432/docket');
    const { listenToChannel } = await import('../../src/client');
    const handler = vi.fn();

    const unlisten = await listenToChannel('mcp_notify', handler);

    expect(clientMocks.postgresClients).toHaveLength(2);
    const subscriber = assertDefined(clientMocks.postgresClients[1]);
    expect(subscriber.listen).toHaveBeenCalledWith('mcp_notify', handler);

    await unlisten();

    expect(subscriber.end).toHaveBeenCalledWith({ timeout: 0 });
  });

  it('tells query listeners about each query until they stop', async () => {
    vi.stubEnv('DATABASE_URL', 'pglite://memory');
    const { db, onDatabaseQuery } = await import('../../src/client');
    const listener = vi.fn();
    const stop = onDatabaseQuery(listener);
    touch(db, 'select');
    const options = assertDefined(clientMocks.drizzlePglite.mock.calls[0])[1] as {
      logger: { logQuery: (query: string, params: unknown[]) => void };
    };

    options.logger.logQuery('select 1', []);
    stop();
    options.logger.logQuery('select 1', []);

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('anchors a relative pglite data dir to the workspace root, not the cwd', async () => {
    const { pgliteDataDir } = await import('../../src/client');
    const result = pgliteDataDir('pglite://.data/docket');
    // A relative on-disk path resolves to an absolute path anchored above this package
    // (the monorepo root) so migrations and the API open the same database file
    // regardless of which directory the process runs from.
    expect(isAbsolute(result)).toBe(true);
    expect(result.endsWith('/.data/docket')).toBe(true);
  });
});
