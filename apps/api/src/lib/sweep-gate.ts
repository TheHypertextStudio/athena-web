/**
 * `@docket/api` — let the database sleep while scheduled sweeps have nothing to do.
 *
 * @remarks
 * The scheduler calls every sweep on a fixed cadence, as often as once a minute, and each call used
 * to query Postgres, so production never suspended and was billed around the clock. A sweep now
 * runs only when one of these is true:
 *
 * - this process has not run it yet,
 * - someone has used the database recently, so the work they left behind is picked up as before,
 * - it has not run in the current clock hour, which every sweep shares so they wake Postgres once,
 * - a time it reported at its last run has arrived (a reminder, a deadline, a scheduled run).
 *
 * The state is in memory. A restart forgets it and runs everything once. A deployment with more
 * than one instance would see only its own traffic, so work taken by another instance could wait
 * for the hourly run. Production serves from one container.
 */

import { lastForegroundQueryAt } from './database-activity';

/** How long after real use a sweep keeps its cadence. Longer than one five-minute tick. */
export const ACTIVE_WINDOW_MS = 6 * 60_000;

const HOUR_MS = 60 * 60_000;

/** Decides whether a sweep needs the database this tick. */
export interface SweepGate {
  /** Whether `job` should run at `now`. */
  isDue: (job: string, now: number) => boolean;
  /** Record a run of `job` that began at `startedAt`, and when it next has work of its own. */
  ran: (job: string, startedAt: number, nextDueAt?: Date | null) => void;
}

/**
 * Build a gate.
 *
 * @param lastUseAt - When the database was last used by something other than a sweep.
 * @returns a gate with no history.
 */
export function createSweepGate(
  lastUseAt: () => number | undefined = lastForegroundQueryAt,
): SweepGate {
  const runs = new Map<string, SweepRun>();
  return {
    isDue(job, now) {
      const last = runs.get(job);
      if (!last) return true;
      const usedAt = lastUseAt();
      if (usedAt !== undefined && usedAt + ACTIVE_WINDOW_MS > last.startedAt) return true;
      if (Math.floor(now / HOUR_MS) !== Math.floor(last.startedAt / HOUR_MS)) return true;
      return last.nextDueAt !== undefined && last.nextDueAt <= now;
    },
    ran(job, startedAt, nextDueAt) {
      runs.set(job, { startedAt, nextDueAt: nextDueAt?.getTime() });
    },
  };
}

/** What the gate remembers about one sweep's last run. */
interface SweepRun {
  readonly startedAt: number;
  readonly nextDueAt: number | undefined;
}

/** The gate the running server shares between its scheduled routes. */
export const sweepGate = createSweepGate();
