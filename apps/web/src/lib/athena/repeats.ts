/** What starts a piece of delegated work again: the read, and the words for it. */
import type { AthenaAssignmentOut, AthenaTriggerOut } from '@docket/athena/athena-contract';

import { api } from '@/lib/api';
import { apiQueryOptions, STALE } from '@/lib/query-core';
import { queryKeys } from '@/lib/query-keys';

/** Every assignment that something can start again, paused or not. */
export const athenaRepeatsDef = apiQueryOptions(
  queryKeys.athenaAssignments(),
  () => api.v1.me.athena.assignments.$get({ query: { limit: '100', repeating: 'true' } }),
  'Could not load repeating work.',
  { staleTime: STALE.volatile },
);

/** The menu value for work that runs once. */
export const NO_REPEAT = 'none';
/** The menu value for work that runs again when its subject changes. */
export const ON_CHANGE = 'event';

const HOUR = 60;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/** The intervals the Repeat menu offers. */
export const REPEAT_INTERVALS: readonly number[] = [HOUR, DAY, WEEK];

const UNITS = [
  { minutes: WEEK, noun: 'week' },
  { minutes: DAY, noun: 'day' },
  { minutes: HOUR, noun: 'hour' },
  { minutes: 1, noun: 'minute' },
] as const;

/** An interval in words: "Every day", "Every 3 hours". */
export function intervalLabel(minutes: number): string {
  const unit = UNITS.find((candidate) => minutes % candidate.minutes === 0) ?? UNITS[3];
  const count = minutes / unit.minutes;
  return count === 1 ? `Every ${unit.noun}` : `Every ${String(count)} ${unit.noun}s`;
}

/** The trigger that says how work repeats: its schedule, else the events that start it. */
export function repeatTrigger(triggers: readonly AthenaTriggerOut[]): AthenaTriggerOut | null {
  return triggers.find((trigger) => trigger.type === 'scheduled') ?? triggers[0] ?? null;
}

/** The Repeat menu's current value: an interval in minutes, {@link ON_CHANGE}, or {@link NO_REPEAT}. */
export function repeatValue(assignment: AthenaAssignmentOut | undefined): string {
  const trigger = repeatTrigger(assignment?.triggers ?? []);
  if (!trigger) return NO_REPEAT;
  return trigger.scheduleMinutes === null ? ON_CHANGE : String(trigger.scheduleMinutes);
}

/** Whether every trigger is switched off. */
export function repeatPaused(assignment: AthenaAssignmentOut): boolean {
  return assignment.triggers.every((trigger) => !trigger.enabled);
}

/** How work repeats, in words: "Every day", or "When it changes". */
export function repeatLabel(assignment: AthenaAssignmentOut): string {
  const minutes = repeatTrigger(assignment.triggers)?.scheduleMinutes ?? null;
  return minutes === null ? 'When it changes' : intervalLabel(minutes);
}

/**
 * When work runs next, in the person's own time zone, or `null` when no time is set: the time when
 * that is within a day, else the date.
 */
export function nextRunLabel(assignment: AthenaAssignmentOut): string | null {
  const nextRunAt = repeatTrigger(assignment.triggers)?.nextRunAt;
  if (!nextRunAt || repeatPaused(assignment)) return null;
  const next = new Date(nextRunAt);
  const withinADay = next.getTime() - Date.now() <= DAY * 60_000;
  return new Intl.DateTimeFormat(
    undefined,
    withinADay ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' },
  ).format(next);
}
