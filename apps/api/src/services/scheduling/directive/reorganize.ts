/**
 * `@docket/api` — mid-day reorganization of remaining scheduler-owned blocks.
 *
 * Re-cuts unstarted scheduler blocks around the remaining availability window when a day drifts
 * and persists moves/displacements back to the calendar. Depends only on `./context`.
 */
import type { Database } from '@docket/db';
import { dayDirective } from '@docket/db';
import { and, eq } from 'drizzle-orm';

import { requireLegacyPlanMutation } from '../daily-plan-compatibility';
import { reorganizeDay } from '../day-loop';
import { displaceCalendarItem, loadSchedulingPreferences, moveCalendarItem } from '../repository';
import type { DayContext } from './context';

/** A single rescheduled block produced by {@link reorganizeRemainingDay}. */
export interface ReorganizeMoveOutcome {
  readonly calendarItemId: string;
  readonly title: string;
  readonly fromStartsAt: string;
  readonly toStartsAt: string;
  readonly toEndsAt: string;
  readonly minutesShifted: number;
}

/** A block displaced when the remaining day cannot fit it. */
export interface ReorganizeDisplacedOutcome {
  readonly calendarItemId: string;
  readonly title: string;
}

/** What a reorganization did, ready to serialize. */
export interface ReorganizeOutcome {
  readonly date: string;
  readonly reorganizedAt: string;
  readonly moves: ReorganizeMoveOutcome[];
  readonly displaced: ReorganizeDisplacedOutcome[];
  readonly driftMinutes: number;
}

/**
 * Re-cut the rest of the day and write the moves back to the calendar.
 *
 * @remarks
 * Only the scheduler's own not-yet-started blocks move — see `reorganizeDay` for why that
 * restraint is the point rather than a limitation. A block the shortened day cannot hold is
 * archived rather than deleted, so the evening review still sees it and can decide what happens
 * to it.
 *
 * @param db - The database client.
 * @param context - The day.
 * @param now - The instant to re-cut from.
 * @returns what moved and what no longer fits.
 */
export async function reorganizeRemainingDay(
  db: Database,
  context: DayContext,
  now: Date,
): Promise<ReorganizeOutcome> {
  await requireLegacyPlanMutation(db, context.hubId, context.date);
  const preferences = await loadSchedulingPreferences(db, context.hubId);
  const result = reorganizeDay({
    blocks: context.blocks,
    now,
    date: context.date,
    timezone: context.timezone,
    windows: preferences.windows,
    externalBusy: [],
  });

  for (const move of result.moves) {
    await moveCalendarItem(db, {
      calendarItemId: move.calendarItemId,
      userId: context.userId,
      start: new Date(move.toStart),
      end: new Date(move.toEnd),
    });
  }
  for (const gone of result.displaced) {
    await displaceCalendarItem(db, {
      calendarItemId: gone.calendarItemId,
      userId: context.userId,
      at: now,
    });
  }
  if (result.moves.length > 0 || result.displaced.length > 0) {
    await db
      .update(dayDirective)
      .set({ lastReorganizedAt: now })
      .where(and(eq(dayDirective.hubId, context.hubId), eq(dayDirective.date, context.date)));
  }

  return {
    date: context.date,
    reorganizedAt: now.toISOString(),
    moves: result.moves.map((m) => ({
      calendarItemId: m.calendarItemId,
      title: m.title,
      fromStartsAt: new Date(m.fromStart).toISOString(),
      toStartsAt: new Date(m.toStart).toISOString(),
      toEndsAt: new Date(m.toEnd).toISOString(),
      minutesShifted: m.minutesShifted,
    })),
    displaced: [...result.displaced],
    driftMinutes: result.driftMinutes,
  };
}
