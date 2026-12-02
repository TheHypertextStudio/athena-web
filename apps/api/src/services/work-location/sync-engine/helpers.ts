/**
 * Stateless utility, classification, hashing, and schedule conversion helpers
 * for the Google work-location sync engine.
 *
 * Depends only on `types.ts` and planning/crypto primitives so every stateful
 * sync submodule can import it without introducing cycles.
 */
import { createHash } from 'node:crypto';

import { WorkPlaceId } from '@docket/planning/ids';
import type {
  WorkLocationSchedule,
  WorkScheduleExceptionCreate,
} from '@docket/planning/work-location-contract';
import {
  instantAt,
  localDateString,
  localMinuteOfDay,
  minutesBetween,
} from '@docket/planning/zoned-time';

import type {
  CanonicalHashInput,
  GoogleSyncFailureClassification,
  WorkLocationOneOffSchedule,
} from './types';

/** Require the row or result that a successful sync persistence operation must return. */
export function persisted<T>(value: T | undefined, operation: string): T {
  if (value === undefined) throw new Error(`Work-location sync persistence failed: ${operation}`);
  return value;
}

/** Map stable Google HTTP status classes to product-owned account states. */
export function classifyGoogleSyncFailure(error: unknown): GoogleSyncFailureClassification {
  const status =
    typeof error === 'object' && error !== null && 'status' in error
      ? (error as { readonly status?: unknown }).status
      : null;
  if (status === 401) return { state: 'action_required', reason: 'reauth_required' };
  if (status === 400 || status === 403 || status === 404) {
    return { state: 'unsupported', reason: 'unsupported_account' };
  }
  return { state: 'retrying', reason: 'provider_unavailable' };
}

/** Stable hash of canonical content used to recognize projected provider echoes. */
export function canonicalHash(input: CanonicalHashInput): string {
  return createHash('sha256')
    .update(JSON.stringify({ schedule: input.schedule, place: input.place }))
    .digest('hex');
}

/** Narrow a provider occurrence replacement to the schedules the exception schema permits. */
export function oneOffExceptionSchedule(
  schedule: WorkLocationSchedule,
): WorkLocationOneOffSchedule | null {
  return schedule.type === 'one_off_all_day' || schedule.type === 'one_off_timed' ? schedule : null;
}

/** Render one weekly occurrence as the one-off schedule required by provider instance writes. */
export function scheduleForOccurrence(
  schedule: WorkLocationSchedule,
  date: string,
): WorkLocationOneOffSchedule | null {
  if (schedule.type === 'weekly_all_day') {
    return { type: 'one_off_all_day', date, timezone: schedule.timezone };
  }
  if (schedule.type === 'weekly_timed') {
    return {
      type: 'one_off_timed',
      startsAt: instantAt(date, schedule.startMinute, schedule.timezone).toISOString(),
      endsAt: instantAt(date, schedule.endMinute, schedule.timezone).toISOString(),
      timezone: schedule.timezone,
    };
  }
  return null;
}

/** Convert one dated provider schedule into the complete plan-day replacement it represents. */
export function providerDatedReplacement(
  schedule: WorkLocationSchedule,
  placeId: string,
): WorkScheduleExceptionCreate | null {
  const parsedPlaceId = WorkPlaceId.parse(placeId);
  if (schedule.type === 'one_off_all_day') {
    return {
      date: schedule.date,
      segments: [
        {
          startMinute: 0,
          durationMinutes: 1_440,
          location: { type: 'saved_place', placeId: parsedPlaceId },
        },
      ],
    };
  }
  if (schedule.type !== 'one_off_timed') return null;
  const start = new Date(schedule.startsAt);
  const end = new Date(schedule.endsAt);
  return {
    date: localDateString(start, schedule.timezone),
    segments: [
      {
        startMinute: localMinuteOfDay(start, schedule.timezone),
        durationMinutes: minutesBetween(start, end),
        location: { type: 'saved_place', placeId: parsedPlaceId },
      },
    ],
  };
}

/** Provider-safe deterministic event id for idempotent individual creates. */
export function googleEventId(assertionId: string, exceptionDate: string | null): string {
  return `dkt${createHash('sha256')
    .update(`${assertionId}:${exceptionDate ?? 'master'}`)
    .digest('hex')
    .slice(0, 32)}`;
}

/** Normalize provider labels for conservative punctuation-insensitive place matching. */
export function normalizeProviderPlaceLabel(value: string): string {
  return value
    .normalize('NFKD')
    .toLocaleLowerCase('en-US')
    .replace(/&/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}
