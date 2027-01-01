/** `@docket/api` — answer a scheduled call without the database when nothing needs sweeping. */
import type { Context, MiddlewareHandler } from 'hono';

import { runInBackground } from '../lib/database-activity';
import { sweepGate, type SweepGate } from '../lib/sweep-gate';
import { NEXT_DUE } from '../services/next-due';

/**
 * Run a scheduled sweep only when the gate says it is due.
 *
 * @remarks
 * The sweep is named by the last segment of its path. A call that fails is recorded like one that
 * succeeds, so a sweep that always fails cannot keep the database awake; it is tried again at the
 * next tick while Docket is in use, and hourly otherwise.
 *
 * @param isAuthorized - Whether the caller holds the scheduler's secret. Anyone else is passed on
 * to the route, which refuses them.
 * @param gate - Which sweeps have run and when.
 * @returns the middleware.
 */
export function skipIdleSweeps(
  isAuthorized: (c: Context) => boolean,
  gate: SweepGate = sweepGate,
): MiddlewareHandler {
  return async (c, next) => {
    if (!isAuthorized(c)) return next();
    const job = c.req.path.slice(c.req.path.lastIndexOf('/') + 1);
    const startedAt = Date.now();
    if (!gate.isDue(job, startedAt)) return c.json({ swept: false, reason: 'database_idle' });
    await runInBackground(async () => {
      try {
        await next();
      } finally {
        await recordRun(gate, job, startedAt);
      }
    });
  };
}

/** Record a run with the sweep's next timed work. Unrecorded, the sweep simply runs next tick. */
export async function recordRun(gate: SweepGate, job: string, startedAt: number): Promise<void> {
  try {
    gate.ran(job, startedAt, await NEXT_DUE[job]?.(new Date()));
  } catch (error) {
    console.error(`[sweep-gate] could not schedule ${job}`, error);
  }
}
