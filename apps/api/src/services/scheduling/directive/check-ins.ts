/**
 * `@docket/api` — mid-day check-in materialization, reading, responses, and counts.
 *
 * Materializes `day_check_in` rows once per day, formats due/missed state on read, records user
 * responses, and counts answered check-ins for observability. Depends only on `./context`.
 */
import type { Database } from '@docket/db';
import { dayCheckIn } from '@docket/db';
import type {
  CheckInResponse,
  DayCheckInOut,
} from '@docket/planning/scheduling-directive-contract';
import { and, eq, sql } from 'drizzle-orm';
import type { z } from 'zod';

import { buildCheckInSchedule, dayBounds } from '../day-loop';
import { loadCheckIns, loadSchedulingPreferences } from '../repository';
import type { DayContext } from './context';

/** Input payload for {@link respondToCheckIn}. */
export interface RespondToCheckInInput {
  readonly checkInId: string;
  readonly hubId: string;
  readonly response: CheckInResponse;
  readonly note: string | null;
  readonly now: Date;
}

/**
 * Build the check-in question copy — application-owned, never a model's words.
 *
 * @param blockTitle - Title of the scheduled block at the check-in instant, or null if open time.
 * @returns user-facing prompt string.
 */
export function checkInPrompt(blockTitle: string | null): string {
  return blockTitle === null
    ? 'Nothing is blocked out right now — how is the day going?'
    : `Still on "${blockTitle}"?`;
}

/**
 * Materialize the day's check-ins, once.
 *
 * @remarks
 * Materialized **once per day and then left alone.** The `(hub, scheduledAt)` unique index alone
 * is not enough: the schedule is derived from the day's blocks and availability, so re-deriving
 * it after the day changes shape produces a *different* set of times, and the index happily
 * accepts all of them — which is how a day ends up with eighteen check-ins. So the first call
 * for a day wins, and a day whose plan changes keeps the rhythm it started with.
 *
 * Rows exist ahead of time so a non-response is recordable: a check-in that came due and was
 * never answered is a fact about the day, not missing data.
 *
 * @param db - The database client.
 * @param context - The day.
 * @returns how many rows were created; zero once the day already has its check-ins.
 */
export async function ensureCheckIns(db: Database, context: DayContext): Promise<number> {
  const existing = await loadCheckIns(db, context.hubId, context.date);
  if (existing.length > 0) return 0;
  const preferences = await loadSchedulingPreferences(db, context.hubId);
  const bounds = dayBounds({
    date: context.date,
    timezone: context.timezone,
    windows: preferences.windows,
  });
  const planned = buildCheckInSchedule({
    blocks: context.blocks,
    dayStart: bounds.start,
    dayEnd: bounds.end,
    // The Hub's own rhythm, not a product constant — see `checkInCadenceMinutes`.
    cadenceMinutes: preferences.checkInCadenceMinutes,
  });
  if (planned.length === 0) return 0;
  const inserted = await db
    .insert(dayCheckIn)
    .values(
      planned.map((p) => ({
        hubId: context.hubId,
        date: context.date,
        scheduledAt: new Date(p.scheduledAt),
        blockCalendarItemId: p.blockCalendarItemId,
        blockTitle: p.blockTitle,
        outstandingGoals: p.outstandingGoals,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: dayCheckIn.id });
  return inserted.length;
}

/**
 * Read the day's check-ins.
 *
 * @param db - The database client.
 * @param context - The day.
 * @param now - The instant that decides which are due and which were missed.
 * @returns the check-ins, ordered.
 */
export async function readCheckIns(
  db: Database,
  context: DayContext,
  now: Date,
): Promise<z.input<typeof DayCheckInOut>[]> {
  const rows = await loadCheckIns(db, context.hubId, context.date);
  return rows.map((row) => {
    const due = row.scheduledAt.getTime() <= now.getTime();
    return {
      id: row.id,
      date: row.date,
      scheduledAt: row.scheduledAt.toISOString(),
      firedAt: row.firedAt?.toISOString() ?? (due ? row.scheduledAt.toISOString() : null),
      respondedAt: row.respondedAt?.toISOString() ?? null,
      response: (row.response as CheckInResponse | null) ?? null,
      // A check-in is missed once the next one is due and this one is still unanswered.
      missed:
        row.respondedAt === null &&
        due &&
        rows.some(
          (other) =>
            other.scheduledAt.getTime() > row.scheduledAt.getTime() &&
            other.scheduledAt.getTime() <= now.getTime(),
        ),
      blockCalendarItemId: row.blockCalendarItemId,
      blockTitle: row.blockTitle,
      outstandingGoals: row.outstandingGoals,
      prompt: checkInPrompt(row.blockTitle),
    };
  });
}

/**
 * Record a person's answer to a check-in.
 *
 * @param db - The database client.
 * @param input - Check-in id, owning Hub, response enum, optional note, and timestamp.
 * @returns the local date the check-in belongs to, or null when there was no such check-in.
 *   The date is returned rather than a bare boolean because a check-in answered late in the
 *   evening — or from a client in another timezone — may well belong to a day that is no longer
 *   "today", and re-reading the wrong day's list is a silently empty response.
 */
export async function respondToCheckIn(
  db: Database,
  input: RespondToCheckInInput,
): Promise<string | null> {
  const updated = await db
    .update(dayCheckIn)
    .set({ response: input.response, note: input.note, respondedAt: input.now })
    .where(and(eq(dayCheckIn.id, input.checkInId), eq(dayCheckIn.hubId, input.hubId)))
    .returning({ date: dayCheckIn.date });
  return updated[0]?.date ?? null;
}

/**
 * Count how many check-ins a Hub has answered for a day — the observability the loop needs.
 *
 * @param db - The database client.
 * @param hubId - The owning Hub.
 * @param date - Local `YYYY-MM-DD` date.
 * @returns count of answered check-ins for the day.
 */
export async function countAnsweredCheckIns(
  db: Database,
  hubId: string,
  date: string,
): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(dayCheckIn)
    .where(
      and(
        eq(dayCheckIn.hubId, hubId),
        eq(dayCheckIn.date, date),
        sql`${dayCheckIn.respondedAt} is not null`,
      ),
    );
  return rows[0]?.count ?? 0;
}
