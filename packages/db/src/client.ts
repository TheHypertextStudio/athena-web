/**
 * `@docket/db` — the Drizzle database client, with driver selected from the URL scheme.
 *
 * @remarks
 * The database is real Postgres in every mode (never mocked);
 * only the driver swaps, chosen from the `DATABASE_URL` scheme:
 *   - `pglite:`              embedded in-process Postgres (zero-account build/tests)
 *   - `postgres:`/`postgresql:` node-postgres-js (local Docker, or Neon over TCP)
 *   - `neon:`                rewritten to `postgres:` and served by postgres-js
 *
 * Flipping to production is purely supplying a Neon `DATABASE_URL`. The exported
 * {@link db} is typed against the full schema + relations so `db.query.*` works.
 */
import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import type { PgQueryResultHKT } from 'drizzle-orm/pg-core/session';
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js';
import type { Logger } from 'drizzle-orm/logger';
import { PGlite } from '@electric-sql/pglite';
import postgres from 'postgres';

import * as relations from './relations';
import * as schema from './schema';
import { withSingleTripQueries } from './single-trip-queries';

/** The combined drizzle schema namespace (tables + relations). */
export const fullSchema = { ...schema, ...relations };

/** A test or diagnostic hook that observes each SQL statement Drizzle sends. */
export type DatabaseQueryObserver = (query: string, params: readonly unknown[]) => void;

let queryObserver: DatabaseQueryObserver | undefined;
const queryListeners = new Set<() => void>();

const queryLogger: Logger = {
  logQuery(query, params) {
    for (const listener of queryListeners) listener();
    queryObserver?.(query, params);
  },
};

/**
 * Be told each time a query is sent, without seeing it.
 *
 * @remarks
 * Kept apart from {@link setDatabaseQueryObserver}, which holds one observer that tests and
 * diagnostics replace freely.
 *
 * @param listener - Called once per query, in the async context that sent it.
 * @returns a function that stops the calls.
 */
export function onDatabaseQuery(listener: () => void): () => void {
  queryListeners.add(listener);
  return () => {
    queryListeners.delete(listener);
  };
}

/**
 * Install a process-local SQL observer, or clear it with `undefined`.
 *
 * @param observer - The observer used by bounded-query tests and development diagnostics.
 */
export function setDatabaseQueryObserver(observer: DatabaseQueryObserver | undefined): void {
  queryObserver = observer;
}

let pgliteTemplate: Blob | undefined;

/**
 * Boot the in-memory PGlite behind {@link db} from a migrated snapshot, or clear it with `undefined`.
 *
 * @remarks
 * A test suite that runs one process per file would otherwise replay every migration in each of
 * them. Dumping a migrated database once and loading it here costs about a fifth as much CPU as
 * executing the schema SQL again. The client is built on first use of {@link db}, so the snapshot
 * has to be installed before that.
 *
 * @param template - A `PGlite#dumpDataDir()` result.
 * @throws when the client already exists, because the snapshot would be silently ignored and the
 *   caller would go on to query an empty database.
 */
export function setPgliteTemplate(template: Blob | undefined): void {
  if (cached) {
    throw new Error('setPgliteTemplate must run before the first use of the database client.');
  }
  pgliteTemplate = template;
}

/** The drizzle client type, parameterized over the full Docket schema. */
export type Database = PgDatabase<PgQueryResultHKT, typeof fullSchema>;

/**
 * Absolute monorepo root, derived from this file's location
 * (`<root>/packages/db/src/client.ts` → three levels up).
 *
 * @remarks
 * Used to anchor a relative `pglite:` data dir so the migration runner (cwd
 * `packages/db`) and the API (cwd `apps/api`) resolve to the **same** on-disk database
 * — `process.cwd()` would otherwise point each at a different file.
 */
const WORKSPACE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/**
 * Resolve the data dir / `memory://` target from a `pglite:` URL.
 *
 * @remarks
 * `memory`/`:memory:`/empty → an ephemeral in-memory database. A relative on-disk path
 * (e.g. `.data/docket`) is anchored to {@link WORKSPACE_ROOT} (NOT `process.cwd()`) so
 * every process opens the identical database file regardless of its working directory.
 * Absolute paths are returned verbatim. Exported so the migration runner reuses the exact
 * same resolution.
 *
 * @param url - The `pglite:`-scheme `DATABASE_URL`.
 * @returns the PGlite data-dir argument.
 */
export function pgliteDataDir(url: string): string {
  const rest = url.replace(/^pglite:(\/\/)?/, '');
  if (!rest || rest === 'memory' || rest === ':memory:' || rest === 'memory://') return 'memory://';
  return isAbsolute(rest) ? rest : resolve(WORKSPACE_ROOT, rest);
}

/**
 * Open a PGlite client from a `pglite:` URL, creating the on-disk data dir's parent first.
 *
 * @remarks
 * PGlite's `mkdir` for the data dir is non-recursive, so an on-disk target like
 * `<root>/.data/docket` fails with `ENOENT` unless its parent (`<root>/.data`) already
 * exists. This pre-creates that parent (idempotent) so the first migration/boot succeeds
 * on a clean checkout. `memory://` targets need no directory. Shared by {@link createDb}
 * and the migration runner so both open the database identically.
 *
 * @param url - The `pglite:`-scheme `DATABASE_URL`.
 * @param template - A `dumpDataDir()` snapshot to boot an in-memory database from instead of an
 *   empty one. Ignored for an on-disk target, whose data dir is already its own state.
 * @returns a ready PGlite client.
 */
export function openPglite(url: string, template?: Blob): PGlite {
  const dataDir = pgliteDataDir(url);
  if (dataDir !== 'memory://') {
    mkdirSync(dirname(dataDir), { recursive: true });
  }
  const client =
    template && dataDir === 'memory://'
      ? new PGlite(dataDir, { loadDataDir: template })
      : new PGlite(dataDir);
  // Timestamp columns are `timestamp without time zone` defaulting to `now()`, and drizzle reads
  // them back as UTC. Postgres in production runs in UTC; PGlite follows the host's zone, so pin it
  // or every server-stamped time lands off by the host's offset. PGlite runs queries in order, so
  // this lands before anything else on the connection.
  void client.exec("SET TIME ZONE 'UTC'");
  return client;
}

/** Construct the driver-appropriate drizzle client from `DATABASE_URL`. */
function createDb(): Database {
  const url = process.env['DATABASE_URL'];
  if (!url) {
    throw new Error('DATABASE_URL is not set — see .env.example (local: pglite://.data/docket).');
  }

  if (url.startsWith('pglite:')) {
    const client = openPglite(url, pgliteTemplate);
    closeCached = () => client.close();
    listenerCached = async (channel, handler) => {
      const unsub = await client.listen(channel, handler);
      return unsub;
    };
    return drizzlePglite(client, { schema: fullSchema, logger: queryLogger });
  }

  /* v8 ignore start -- live-DB driver IO boundary: opening a real postgres/Neon
     connection can only be exercised against a running service (or a low-value
     mock-wiring test), so it is verified by really connecting in dev/prod. */
  const pgUrl = url.startsWith('neon:') ? url.replace(/^neon:/, 'postgres:') : url;
  // `prepare:false` keeps the client compatible with Neon's pooled (pgbouncer) endpoint.
  const client = withSingleTripQueries(postgres(pgUrl, { prepare: false }));
  closeCached = () => client.end();
  listenerCached = async (channel, handler) => {
    // postgres-js reconnects a dropped listener by itself, and the `unlisten` it first returned
    // then does nothing. A client of its own, closed to unsubscribe, ends it in every case.
    const subscriber = postgres(pgUrl, { prepare: false, max: 1 });
    await subscriber.listen(channel, handler);
    return async () => {
      await subscriber.end({ timeout: 0 });
    };
  };
  return drizzlePostgres(client, { schema: fullSchema, logger: queryLogger });
  /* v8 ignore stop */
}

/** Attach a `LISTEN` handler for `channel`, resolving to its unlisten function. */
type ChannelListener = (
  channel: string,
  handler: (payload: string) => void,
) => Promise<() => Promise<void>>;

let cached: Database | undefined;
let closeCached: (() => Promise<void>) | undefined;
let listenerCached: ChannelListener | undefined;

/** Lazily construct (once) and return the driver-appropriate client. */
function initDb(): Database {
  return (cached ??= createDb());
}

/**
 * Subscribe to a Postgres `NOTIFY` channel.
 *
 * @remarks
 * The cross-instance hop the MCP notification channel rides on. Both drivers implement
 * `LISTEN` natively — PGlite in-process, postgres-js over a dedicated reconnecting connection —
 * so this works identically in tests, dev, and Cloud Run without any broker.
 *
 * Publishing is a plain query (`select pg_notify(...)`) and needs no special client, so only the
 * listen side is abstracted here.
 *
 * @param channel - The channel name to listen on.
 * @param handler - Called with the raw payload string on each notification.
 * @returns an unlisten function.
 */
export async function listenToChannel(
  channel: string,
  handler: (payload: string) => void,
): Promise<() => Promise<void>> {
  initDb();
  /* v8 ignore next -- defensive: createDb always assigns the listener alongside the client */
  if (!listenerCached) throw new Error('database client does not support LISTEN');
  return listenerCached(channel, handler);
}

/**
 * The shared Drizzle database client.
 *
 * @remarks
 * Lazy: the underlying connection is constructed on first property access, not at
 * import time — so importing `@docket/db` is side-effect-free (drizzle-kit reads the
 * schema, and tests can set `DATABASE_URL` before the first query).
 */
export const db: Database = new Proxy({} as Database, {
  get(_target, prop, _receiver) {
    const real = initDb();
    const value = Reflect.get(real, prop, real) as unknown;
    return typeof value === 'function' ? (value.bind(real) as unknown) : value;
  },
});

/**
 * Close the lazily opened database client and clear the singleton.
 *
 * @remarks
 * Production processes normally keep {@link db} open for their lifetime. Tests and
 * short-lived scripts need a deterministic teardown path so embedded PGlite workers
 * and postgres sockets cannot survive past the owning process/task.
 */
export async function closeDb(): Promise<void> {
  const close = closeCached;
  cached = undefined;
  closeCached = undefined;
  listenerCached = undefined;
  if (close) await close();
}
