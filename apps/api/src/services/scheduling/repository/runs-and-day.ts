/**
 * `@docket/api` — schedule run provenance and daily loop persistence.
 *
 * Records and queries `schedule_run` records, ensures idempotent `day_directive` rows, loads
 * `day_check_in` / `day_review` state, and atomically claims check-in notifications for delivery.
 * Independent of sibling repository modules.
 */
import type { Database } from '@docket/db';
import { dayCheckIn, dayDirective, dayReview, scheduleRun } from '@docket/db';
import { addDays } from '@docket/planning/zoned-time';
import { and, eq, isNull, lte, sql } from 'drizzle-orm';

/** Input payload for {@link recordScheduleRun}. */
export interface RecordScheduleRunInput {
  readonly hubId: string;
  readonly weekStartDate: string;
  readonly timezone: string;
  readonly blockCount: number;
  readonly availableMinutes: number;
  readonly scheduledMinutes: number;
  readonly protectedMinutes: number;
  readonly largestGapMinutes: number;
  readonly unplaced: readonly Record<string, unknown>[];
}

/** Input payload for {@link ensureDayDirective}. */
export interface EnsureDayDirectiveInput {
  readonly hubId: string;
  readonly date: string;
  readonly timezone: string;
  readonly directiveId: string;
}

/** Input payload for {@link claimCheckInFire}. */
export interface ClaimCheckInFireInput {
  readonly checkInId: string;
  readonly hubId: string;
  readonly at: Date;
}

/**
 * Record one planning run's headline numbers.
 *
 * @param db - The database client.
 * @param input - Run metrics and metadata.
 * @returns the created `schedule_run` id.
 */
export async function recordScheduleRun(
  db: Database,
  input: RecordScheduleRunInput,
): Promise<string> {
  const inserted = await db
    .insert(scheduleRun)
    .values({
      hubId: input.hubId,
      weekStartDate: input.weekStartDate,
      timezone: input.timezone,
      userInputCount: 1,
      blockCount: input.blockCount,
      availableMinutes: input.availableMinutes,
      scheduledMinutes: input.scheduledMinutes,
      protectedMinutes: input.protectedMinutes,
      largestGapMinutes: input.largestGapMinutes,
      unplaced: [...input.unplaced],
    })
    .returning({ id: scheduleRun.id });
  const row = inserted[0];
  /* v8 ignore next -- @preserve defensive: the insert always returns a row */
  if (row === undefined) throw new Error('schedule run insert returned no row');
  return row.id;
}

/**
 * Look up the most recent planning run covering a week, if any.
 *
 * @param db - The database client.
 * @param hubId - The owning Hub.
 * @param weekStartDate - Local `YYYY-MM-DD` start date of the week.
 * @returns the latest `schedule_run` row, or null when the week has never been generated.
 */
export async function latestRunForWeek(
  db: Database,
  hubId: string,
  weekStartDate: string,
): Promise<typeof scheduleRun.$inferSelect | null> {
  const rows = await db
    .select()
    .from(scheduleRun)
    .where(and(eq(scheduleRun.hubId, hubId), eq(scheduleRun.weekStartDate, weekStartDate)))
    .orderBy(sql`${scheduleRun.generatedAt} desc`)
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Check whether a Hub's week has any generated run at all — the readiness signal's data source.
 *
 * @param db - The database client.
 * @param hubId - The owning Hub.
 * @param date - Local `YYYY-MM-DD` date inside the target week.
 * @returns true when a run covers the 7-day window containing `date`.
 */
export async function hasRunCovering(db: Database, hubId: string, date: string): Promise<boolean> {
  const rows = await db
    .select({ id: scheduleRun.id })
    .from(scheduleRun)
    .where(
      and(
        eq(scheduleRun.hubId, hubId),
        lte(scheduleRun.weekStartDate, date),
        sql`${scheduleRun.weekStartDate} >= ${addDays(date, -6)}`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * Read (creating on first use) the day's directive row.
 *
 * @param db - The database client.
 * @param input - Hub, local date, timezone, and initial directive id.
 * @returns the existing or newly inserted `day_directive` row.
 */
export async function ensureDayDirective(
  db: Database,
  input: EnsureDayDirectiveInput,
): Promise<typeof dayDirective.$inferSelect> {
  const existing = await db
    .select()
    .from(dayDirective)
    .where(and(eq(dayDirective.hubId, input.hubId), eq(dayDirective.date, input.date)))
    .limit(1);
  const row = existing[0];
  if (row) return row;
  const inserted = await db
    .insert(dayDirective)
    .values({
      hubId: input.hubId,
      date: input.date,
      timezone: input.timezone,
      directiveId: input.directiveId,
    })
    .onConflictDoNothing()
    .returning();
  const created = inserted[0];
  if (created) return created;
  const retry = await db
    .select()
    .from(dayDirective)
    .where(and(eq(dayDirective.hubId, input.hubId), eq(dayDirective.date, input.date)))
    .limit(1);
  const found = retry[0];
  /* v8 ignore next -- @preserve defensive: one of the two paths always yields a row */
  if (found === undefined) throw new Error('day directive upsert returned no row');
  return found;
}

/**
 * Read the day's check-ins, ordered by scheduled time.
 *
 * @param db - The database client.
 * @param hubId - The owning Hub.
 * @param date - Local `YYYY-MM-DD` date.
 * @returns ordered `day_check_in` rows.
 */
export async function loadCheckIns(
  db: Database,
  hubId: string,
  date: string,
): Promise<(typeof dayCheckIn.$inferSelect)[]> {
  return db
    .select()
    .from(dayCheckIn)
    .where(and(eq(dayCheckIn.hubId, hubId), eq(dayCheckIn.date, date)))
    .orderBy(dayCheckIn.scheduledAt);
}

/**
 * Claim one check-in for firing, exactly once.
 *
 * @remarks
 * The write is conditional on `fired_at IS NULL`, so two overlapping sweep ticks — or a scheduler
 * retry after a dropped response — cannot both claim the same check-in and send the person two
 * notifications for one moment. The caller notifies only when this returns true, which is what
 * keeps `fired_at` an honest record of a delivery attempt rather than a row that was touched.
 *
 * @param db - The database client.
 * @param input - Check-in id, owning Hub id, and firing timestamp.
 * @returns whether this call is the one that claimed it.
 */
export async function claimCheckInFire(
  db: Database,
  input: ClaimCheckInFireInput,
): Promise<boolean> {
  const claimed = await db
    .update(dayCheckIn)
    .set({ firedAt: input.at })
    .where(
      and(
        eq(dayCheckIn.id, input.checkInId),
        eq(dayCheckIn.hubId, input.hubId),
        isNull(dayCheckIn.firedAt),
      ),
    )
    .returning({ id: dayCheckIn.id });
  return claimed.length > 0;
}

/**
 * Read the day's review row, if one has been started.
 *
 * @param db - The database client.
 * @param hubId - The owning Hub.
 * @param date - Local `YYYY-MM-DD` date.
 * @returns the `day_review` row, or null when no review has been started.
 */
export async function loadDayReview(
  db: Database,
  hubId: string,
  date: string,
): Promise<typeof dayReview.$inferSelect | null> {
  const rows = await db
    .select()
    .from(dayReview)
    .where(and(eq(dayReview.hubId, hubId), eq(dayReview.date, date)))
    .limit(1);
  return rows[0] ?? null;
}
