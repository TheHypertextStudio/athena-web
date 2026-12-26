/**
 * `@docket/api` — shared day context and read options for the daily directive loop.
 *
 * Leaf module under `directive/` that loads the Hub's scheduling preferences, day blocks, and
 * daily-plan readiness once per request or sweep pass.
 */
import type { Database } from '@docket/db';
import type { DirectiveAgendaReadiness } from '@docket/planning/scheduling-directive-contract';

import { dailyDirectiveReadiness } from '../daily-plan-compatibility';
import type { DayBlock } from '../day-loop';
import {
  loadDayBlocks,
  loadSchedulingPreferences,
  type ResolvedSchedulingPreferences,
} from '../repository';

/** Everything the loop needs about one Hub-day, read once. */
export interface DayContext {
  readonly hubId: string;
  readonly userId: string;
  readonly date: string;
  readonly timezone: string;
  readonly blocks: readonly DayBlock[];
  readonly readiness: DirectiveAgendaReadiness;
  readonly acceptedAt?: Date | null;
}

/** Options shared by the directive readers. */
export interface DirectiveReadOptions {
  readonly now?: Date;
  readonly appUrl?: string | null;
}

/** Input payload for {@link loadDayContext}. */
export interface LoadDayContextInput {
  readonly hubId: string;
  readonly userId: string;
  readonly date: string;
  /** The Hub's preferences, when the caller has already read them. */
  readonly preferences?: ResolvedSchedulingPreferences;
}

/**
 * Read a Hub's day once, for every other function in the directive loop.
 *
 * @param db - The database client.
 * @param input - Hub, owner user, and local date to load.
 * @returns the day's blocks and whether an agenda exists at all.
 */
export async function loadDayContext(
  db: Database,
  input: LoadDayContextInput,
): Promise<DayContext> {
  const preferences = input.preferences ?? (await loadSchedulingPreferences(db, input.hubId));
  const rows = await loadDayBlocks(db, input.userId, input.date, preferences.timezone);
  const blocks: DayBlock[] = rows.map((r) => ({
    calendarItemId: r.calendarItemId,
    taskId: null,
    organizationId: null,
    title: r.title,
    shape: r.shape,
    start: r.start,
    end: r.end,
    done: r.done,
    schedulerOwned: r.schedulerOwned,
  }));
  const acceptance = await dailyDirectiveReadiness(db, input.hubId, input.date, blocks.length);
  return {
    hubId: input.hubId,
    userId: input.userId,
    date: input.date,
    timezone: preferences.timezone,
    blocks,
    ...acceptance,
  };
}
