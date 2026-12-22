/** Dates and amounts for a kind screen, computed from the item's own values and today's date. */
import type { WorkGoal, WorkMeasureFormat } from '@docket/work/work-screen-contract';

const DAY_MS = 86_400_000;

/** Whole calendar days from `today` to `date`, both `YYYY-MM-DD`; negative once it has passed. */
export function daysUntil(date: string, today: string): number {
  return Math.round((Date.parse(date) - Date.parse(today)) / DAY_MS);
}

/** Say how far away a date is, such as "74 days left". */
export function describeDaysUntil(days: number): string {
  if (days === 0) return 'Today';
  const count = Math.abs(days);
  const noun = count === 1 ? 'day' : 'days';
  return days > 0 ? `${String(count)} ${noun} left` : `${String(count)} ${noun} ago`;
}

/** Write an amount for the viewer's locale, leaving out cents when there are none. */
export function formatAmount(
  value: number,
  format: WorkMeasureFormat,
  currency: string | null,
): string {
  const whole = Number.isInteger(value);
  return new Intl.NumberFormat(undefined, {
    ...(format === 'money' ? { style: 'currency', currency: currency ?? 'USD' } : {}),
    minimumFractionDigits: format === 'money' && !whole ? 2 : 0,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(value);
}

/** What is left of a goal and the weekly amount that reaches it by the target date. */
export interface GoalPace {
  readonly percent: number;
  readonly remaining: number;
  /** Null when the goal is met, undated, past its date, or due within a week. */
  readonly perWeek: number | null;
}

/** Work out the pace a goal needs, rounding up so that keeping to it reaches the goal. */
export function goalPace(goal: WorkGoal, days: number | null): GoalPace {
  const remaining = Math.max(0, goal.target - goal.current);
  return {
    percent: Math.min(100, (goal.current / goal.target) * 100),
    remaining,
    perWeek:
      remaining === 0 || days === null || days <= 7 ? null : Math.ceil(remaining / (days / 7)),
  };
}

/** Read a typed amount such as "12,400.50", or null when it is not an amount. */
export function parseAmount(text: string): number | null {
  const digits = text
    .trim()
    .replace(/^[^\d.-]+/, '')
    .replaceAll(',', '');
  if (!/^\d+(\.\d{1,2})?$/.test(digits)) return null;
  return Number(digits);
}
