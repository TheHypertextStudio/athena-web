/** Rules for how much a deferral asks of the person, and which day the work moves to. */
import { z } from 'zod';

/** How many days, ending with the day work is deferred from, a habit is judged over. */
export const DEFERRAL_WINDOW_DAYS = 5;

/** Configurable thresholds controlling when repeated deferrals warn or require a reason. */
export interface DeferralThresholds {
  /** How many days, ending with the day work is deferred from, a habit is judged over. */
  readonly windowDays: number;
  /** The share of a day's work that must be deferred, and exceeded, for the day to count. */
  readonly heavyDayShare: number;
  /** How many such days in the window trigger a warning. */
  readonly heavyDaysForWarning: number;
  /** The deferral count on one task or decision item that requires a reason. */
  readonly itemDeferralThreshold: number;
  /** Distinct Needs you items deferred in the last 24 hours that trigger a warning. */
  readonly decisionDailyThreshold: number;
}

/**
 * Default deferral pushback thresholds while product decision D6 remains open.
 *
 * - `windowDays`: 5 rolling local days ending with the source day.
 * - `heavyDayShare`: 0.3 (more than 30% of a day's planned work deferred).
 * - `heavyDaysForWarning`: 3 heavy days in `windowDays` trigger `warn`.
 * - `itemDeferralThreshold`: 3 deferrals of the same task or decision item trigger `reason_required`.
 * - `decisionDailyThreshold`: 3 distinct Needs you deferrals in the last 24 hours trigger `warn`.
 */
export const DEFAULT_DEFERRAL_THRESHOLDS: DeferralThresholds = {
  windowDays: DEFERRAL_WINDOW_DAYS,
  heavyDayShare: 0.3,
  heavyDaysForWarning: 3,
  itemDeferralThreshold: 3,
  decisionDailyThreshold: 3,
};

/** Why a task or decision is being deferred again. */
export const DeferralReason = z.discriminatedUnion('kind', [
  z.object({
    kind: z.enum(['blocked', 'not_important', 'needs_info']),
    note: z.string().trim().max(1000).optional(),
  }),
  z.object({ kind: z.literal('other'), note: z.string().trim().min(1).max(1000) }),
]);
/** Why a task or decision is being deferred again. */
export type DeferralReason = z.infer<typeof DeferralReason>;

/** Display text for the preset deferral reasons. */
export const DEFERRAL_REASON_LABELS: Readonly<
  Record<Exclude<DeferralReason['kind'], 'other'>, string>
> = {
  blocked: 'Blocked',
  not_important: 'Not important right now',
  needs_info: 'Needs more information',
};

/**
 * Format a deferral reason as plain text for storage or a task comment.
 *
 * @param reason - The chosen reason and optional note.
 * @returns a concise single-line description.
 */
export function formatDeferralReason(reason: DeferralReason): string {
  if (reason.kind === 'other') return reason.note;
  const label = `${DEFERRAL_REASON_LABELS[reason.kind]}.`;
  return reason.note ? `${label} ${reason.note}` : label;
}

/** One day's planned and deferred task counts. */
export interface DeferralDay {
  readonly planned: number;
  readonly deferred: number;
}

/** What a deferral asks of the person. */
export type DeferralFrictionLevel = 'none' | 'warn' | 'reason_required';

/** The counts a task deferral is judged on, all including the deferral itself. */
export interface DeferralHistory {
  /** The days in the window, in any order. */
  readonly days: readonly DeferralDay[];
  /** How many different days this task has been deferred from. */
  readonly taskDeferrals: number;
}

/** The level and the count its message quotes for a task deferral. */
export interface DeferralFriction {
  readonly level: DeferralFrictionLevel;
  /** Days in the window on which more than the threshold share of work was deferred. */
  readonly heavyDays: number;
}

/**
 * Decide how much a task deferral asks of the person.
 *
 * @param history - The counts, including the deferral being judged.
 * @param thresholds - Optional threshold override; defaults to {@link DEFAULT_DEFERRAL_THRESHOLDS}.
 * @returns `reason_required` at the item threshold, `warn` at the heavy-day threshold, else `none`.
 */
export function deferralFriction(
  history: DeferralHistory,
  thresholds: DeferralThresholds = DEFAULT_DEFERRAL_THRESHOLDS,
): DeferralFriction {
  const heavyDays = history.days.filter(
    (day) => day.planned > 0 && day.deferred / day.planned > thresholds.heavyDayShare,
  ).length;
  if (history.taskDeferrals >= thresholds.itemDeferralThreshold) {
    return { level: 'reason_required', heavyDays };
  }
  return { level: heavyDays >= thresholds.heavyDaysForWarning ? 'warn' : 'none', heavyDays };
}

/** The counts a Needs you decision deferral is judged on, including the deferral itself. */
export interface DecisionDeferralHistory {
  /** Total times this specific item has been deferred, including this deferral. */
  readonly itemDeferrals: number;
  /** Distinct Needs you items deferred in the last 24 hours, including this deferral. */
  readonly recentDecisionDeferrals: number;
}

/** The friction level and counts for a Needs you decision deferral. */
export interface DecisionDeferralFriction {
  readonly level: DeferralFrictionLevel;
  readonly itemDeferrals: number;
  readonly recentDecisionDeferrals: number;
}

/**
 * Decide how much a Needs you decision deferral asks of the person.
 *
 * @param history - The counts, including the deferral being judged.
 * @param thresholds - Optional threshold override; defaults to {@link DEFAULT_DEFERRAL_THRESHOLDS}.
 * @returns `reason_required` at the item threshold, `warn` at the daily threshold, else `none`.
 */
export function decisionDeferralFriction(
  history: DecisionDeferralHistory,
  thresholds: DeferralThresholds = DEFAULT_DEFERRAL_THRESHOLDS,
): DecisionDeferralFriction {
  if (history.itemDeferrals >= thresholds.itemDeferralThreshold) {
    return {
      level: 'reason_required',
      itemDeferrals: history.itemDeferrals,
      recentDecisionDeferrals: history.recentDecisionDeferrals,
    };
  }
  return {
    level: history.recentDecisionDeferrals >= thresholds.decisionDailyThreshold ? 'warn' : 'none',
    itemDeferrals: history.itemDeferrals,
    recentDecisionDeferrals: history.recentDecisionDeferrals,
  };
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
