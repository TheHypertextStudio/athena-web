/**
 * `@docket/api` — one log line for a request that was slow, saying what it waited on.
 *
 * @remarks
 * A production-shaped copy answers several times faster than production, and neither the route's
 * total time nor the ten-second processor graphs say why. This separates the three candidates: how
 * many queries the request sent, how long one round trip to the database takes, and whether the
 * processor was held back while it ran. It logs the route pattern, never ids or query text.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile } from 'node:fs/promises';

import { db, onDatabaseQuery } from '@docket/db';
import { sql } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';
import { routePath } from 'hono/route';

import { deferAfterResponse } from './after-response';

/** A request at least this slow is logged. */
const SLOW_REQUEST_MILLIS = 1_000;

/** The round trip is measured at most this often, however many requests are slow. */
const PROBE_INTERVAL_MILLIS = 60_000;

/** How many queries one request has sent so far. */
interface QueryCount {
  queries: number;
}

/** Milliseconds the processor was withheld, or `null` where the host does not say. */
interface ProcessorWait {
  readonly throttledMs: number | null;
  readonly stolenMs: number | null;
}

const counting = new AsyncLocalStorage<QueryCount>();
let lastProbe = Number.NEGATIVE_INFINITY;

onDatabaseQuery(() => {
  const count = counting.getStore();
  if (count) count.queries += 1;
});

/** Read one number from a kernel statistics file. */
async function readCounter(path: string, pattern: RegExp): Promise<number | null> {
  try {
    const match = pattern.exec(await readFile(path, 'utf8'));
    return match?.[1] === undefined ? null : Number(match[1]);
  } catch {
    return null;
  }
}

/** Running totals of time withheld by a container quota and by the hypervisor. */
async function readProcessorWait(): Promise<ProcessorWait> {
  const [throttledMicros, stolenTicks] = await Promise.all([
    readCounter('/sys/fs/cgroup/cpu.stat', /^throttled_usec (\d+)$/m),
    // The eighth number of the `cpu` line is steal time, in hundredths of a second.
    readCounter('/proc/stat', /^cpu +(?:\d+ +){7}(\d+)/m),
  ]);
  return {
    throttledMs: throttledMicros === null ? null : throttledMicros / 1_000,
    stolenMs: stolenTicks === null ? null : stolenTicks * 10,
  };
}

/** How much a running total grew, in whole milliseconds. */
function grown(before: number | null, after: number | null): number | null {
  return before === null || after === null ? null : Math.round(after - before);
}

/** One round trip to the database, and the setting that decides whether it compiles queries. */
interface DatabaseProbe {
  readonly roundTripMs: number;
  readonly jit: string | null;
}

/** Time one query that reads no table, which is the distance to the database and back. */
async function probeDatabase(): Promise<DatabaseProbe | null> {
  if (performance.now() - lastProbe < PROBE_INTERVAL_MILLIS) return null;
  lastProbe = performance.now();
  const started = performance.now();
  const result: unknown = await db.execute(sql`select current_setting('jit') as jit`);
  const roundTripMs = Math.round(performance.now() - started);
  // postgres-js returns the rows themselves, and PGlite wraps them.
  const rows = (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows) as {
    jit?: string;
  }[];
  return { roundTripMs, jit: rows[0]?.jit ?? null };
}

/**
 * Log requests that take a second or longer.
 *
 * @remarks
 * `processCpuMs`, `throttledMs` and `stolenMs` cover the whole process while the request ran, so
 * they include whatever other requests did in that time. `database` is measured after the
 * response, and is `null` when it was measured in the last minute.
 */
export const slowRequestLog = createMiddleware(async (c, next) => {
  const count: QueryCount = { queries: 0 };
  const started = performance.now();
  const cpu = process.cpuUsage();
  const waitBefore = readProcessorWait();
  await counting.run(count, next);
  const totalMs = Math.round(performance.now() - started);
  if (totalMs < SLOW_REQUEST_MILLIS) return;

  const used = process.cpuUsage(cpu);
  const line = {
    method: c.req.method,
    route: routePath(c, -1),
    status: c.res.status,
    totalMs,
    queries: count.queries,
    processCpuMs: Math.round((used.user + used.system) / 1_000),
  };
  deferAfterResponse('slow-request-log', async () => {
    const [before, after] = [await waitBefore, await readProcessorWait()];
    console.warn('[api] slow request', {
      ...line,
      throttledMs: grown(before.throttledMs, after.throttledMs),
      stolenMs: grown(before.stolenMs, after.stolenMs),
      database: await probeDatabase(),
    });
  });
});
