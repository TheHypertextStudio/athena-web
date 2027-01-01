/**
 * `@docket/api` — when the database was last used, and by what.
 *
 * @remarks
 * Production Postgres suspends after five minutes without a query and is billed only while it is
 * awake. Scheduled sweeps run through {@link runInBackground}, so their own queries are not a
 * reason to run the next sweep. Health checks run through {@link runAsProbe}, so they are also not
 * taken as a sign that the database was already awake.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import { onDatabaseQuery } from '@docket/db';

/** Why a query was sent, when it was not sent on someone's behalf. */
type Upkeep = 'sweep' | 'probe';

const upkeep = new AsyncLocalStorage<Upkeep>();
const listeners = new Set<() => void>();
let lastQuery: number | undefined;
let lastForegroundQuery: number | undefined;

onDatabaseQuery(() => {
  const now = Date.now();
  const kind = upkeep.getStore();
  if (kind !== 'probe') lastQuery = now;
  if (!kind) lastForegroundQuery = now;
  for (const listener of listeners) listener();
});

/**
 * Run maintenance whose queries do not count as someone using the database.
 *
 * @param work - The work to run. Queries it starts, directly or later, are all background.
 * @returns what `work` returns.
 */
export function runInBackground<T>(work: () => T): T {
  return upkeep.run('sweep', work);
}

/**
 * Run a health check, whose queries say nothing about whether anyone is using the database.
 *
 * @param work - The check to run.
 * @returns what `work` returns.
 */
export function runAsProbe<T>(work: () => T): T {
  return upkeep.run('probe', work);
}

/** When a query other than a health check was last sent, or `undefined` if none has been. */
export function lastQueryAt(): number | undefined {
  return lastQuery;
}

/** When a request, webhook, or other non-maintenance work last sent a query. */
export function lastForegroundQueryAt(): number | undefined {
  return lastForegroundQuery;
}

/**
 * Be told about every query, upkeep included.
 *
 * @param listener - Called once per query.
 * @returns a function that stops the calls.
 */
export function onAnyQuery(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
