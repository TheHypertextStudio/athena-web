/**
 * `@docket/api` — shared primitives, constants, and time-window helpers for the scheduling repository.
 *
 * Leaf module in the `scheduling/repository` DAG: sibling repository modules import from here,
 * and this file imports nothing from sibling repository modules or the top-level barrel.
 */
import type { WorkShape } from '@docket/planning/scheduling-contract';
import { WORK_SHAPES } from '@docket/planning/scheduling-contract';
import { addDays, instantAt, localDateString } from '@docket/planning/zoned-time';

/** Docket's fallback timezone when a Hub has not set one. */
export const FALLBACK_TIMEZONE = 'UTC';

/** Inclusive-start, exclusive-end instant bounds. */
export interface DateRange {
  start: Date;
  end: Date;
}

/** Minimal calendar attendee shape needed to extract display/contact identifiers. */
export interface AttendeeLike {
  readonly email?: string | null | undefined;
  readonly displayName?: string | null | undefined;
}

/**
 * Narrow an arbitrary stored string to a known work shape.
 *
 * @param value - Persisted work-shape string, or null.
 * @returns the matching {@link WorkShape}, or null when unset or unrecognized.
 */
export function asWorkShape(value: string | null): WorkShape | null {
  if (value === null) return null;
  return (WORK_SHAPES as readonly string[]).includes(value) ? (value as WorkShape) : null;
}

/**
 * Extract non-empty attendee labels (email first, falling back to display name).
 *
 * @param attendees - Raw attendee rows stored on a calendar item.
 * @returns non-empty email or display-name strings.
 */
export function extractAttendeeLabels(attendees: readonly AttendeeLike[]): string[] {
  return attendees.map((a) => a.email ?? a.displayName ?? '').filter((a) => a !== '');
}

/**
 * Compute the instant bounds of a 7-day local week starting at `weekStartDate`.
 *
 * @param weekStartDate - Local YYYY-MM-DD start date of the week.
 * @param timezone - IANA timezone used to resolve midnight boundaries.
 * @returns start (inclusive) and end (exclusive) instants for the week.
 */
export function weekBounds(weekStartDate: string, timezone: string): DateRange {
  return {
    start: instantAt(weekStartDate, 0, timezone),
    end: instantAt(addDays(weekStartDate, 7), 0, timezone),
  };
}

/**
 * Resolve the local YYYY-MM-DD date that `now` falls on for a Hub.
 *
 * @param timezone - Hub IANA timezone.
 * @param now - Reference instant.
 * @returns the local date string in `YYYY-MM-DD` format.
 */
export function hubToday(timezone: string, now: Date): string {
  return localDateString(now, timezone);
}
