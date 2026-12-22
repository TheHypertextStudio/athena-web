/** Rules for how much a deferral asks of the person, and which day the work moves to. */

/** How many days, ending with the day work is deferred from, a habit is judged over. */
export const DEFERRAL_WINDOW_DAYS = 5;
/** The share of a day's work that must be deferred, and exceeded, for the day to count. */
const HEAVY_DAY_SHARE = 0.3;
/** How many such days in the window make a habit. */
const HEAVY_DAYS_FOR_WARNING = 3;
/** The deferral of one task that must come with a reason. */
const DEFERRAL_NEEDING_REASON = 3;

/** One day's planned and deferred task counts. */
export interface DeferralDay {
  readonly planned: number;
  readonly deferred: number;
}

/** What a deferral asks of the person. */
export type DeferralFrictionLevel = 'none' | 'warn' | 'reason_required';

/** The counts a deferral is judged on, all including the deferral itself. */
export interface DeferralHistory {
  /** The days in the window, in any order. */
  readonly days: readonly DeferralDay[];
  /** How many different days this task has been deferred from. */
  readonly taskDeferrals: number;
}

/** The level and the count its message quotes. */
export interface DeferralFriction {
  readonly level: DeferralFrictionLevel;
  /** Days in the window on which more than 30% of the work was deferred. */
  readonly heavyDays: number;
}

/**
 * Decide how much a deferral asks of the person.
 *
 * @param history - The counts, including the deferral being judged.
 * @returns `reason_required` from a task's third deferral, `warn` when three of the last five days
 *   lost more than 30% of their work, and `none` otherwise.
 */
export function deferralFriction(history: DeferralHistory): DeferralFriction {
  const heavyDays = history.days.filter(
    (day) => day.planned > 0 && day.deferred / day.planned > HEAVY_DAY_SHARE,
  ).length;
  if (history.taskDeferrals >= DEFERRAL_NEEDING_REASON)
    return { level: 'reason_required', heavyDays };
  return { level: heavyDays >= HEAVY_DAYS_FOR_WARNING ? 'warn' : 'none', heavyDays };
}

/** A workday and the minutes still free on it. */
export interface CandidateDay {
  readonly date: string;
  readonly freeMinutes: number;
}

/**
 * Choose the day deferred work moves to.
 *
 * @param days - Upcoming workdays, soonest first.
 * @param minutes - How long the work is planned to take.
 * @returns the first day with room, else the day with the most room, else null for no days.
 */
export function chooseDeferralDay(days: readonly CandidateDay[], minutes: number): string | null {
  const withRoom = days.find((day) => day.freeMinutes >= minutes);
  if (withRoom) return withRoom.date;
  let roomiest: CandidateDay | null = null;
  for (const day of days) {
    if (!roomiest || day.freeMinutes > roomiest.freeMinutes) roomiest = day;
  }
  return roomiest?.date ?? null;
}
