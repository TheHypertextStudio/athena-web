/**
 * Pure schedule-draft helpers shared between {@link StepSchedule} and the onboarding orchestrator.
 */
import type { AvailabilityWindow } from '@docket/planning/scheduling-contract';
import type {
  WorkScheduleCycleDay,
  WorkSchedulePlanCreate,
} from '@docket/planning/work-location-contract';

import { api } from '@/lib/api';

/** Canonical Sunday-first day index keys (`0 = Sun` .. `6 = Sat`). */
export type DayKey = 'Sun' | 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';

/** Daily working-hour boundaries in 24h minutes from midnight. */
export interface DayHours {
  readonly startMinute: number;
  readonly endMinute: number;
}

/** Mutable schedule draft edited during onboarding. */
export interface ScheduleDraft {
  readonly workDays: Record<DayKey, boolean>;
  readonly workStartMinute: number;
  readonly workEndMinute: number;
  readonly perDayCustom: boolean;
  readonly perDayHours: Record<DayKey, DayHours>;
  readonly timezone: string;
}

/** Descriptor for one weekday column/toggle. */
export interface DayMeta {
  readonly weekday: number;
  readonly key: DayKey;
  readonly label: string;
}

/** Ordered Sunday-first days matching backend `weekday` (`0 = Sun`) and `anchorDate = '2026-01-04'`. */
export const DAYS_ORDER: readonly DayMeta[] = [
  { weekday: 0, key: 'Sun', label: 'Sunday' },
  { weekday: 1, key: 'Mon', label: 'Monday' },
  { weekday: 2, key: 'Tue', label: 'Tuesday' },
  { weekday: 3, key: 'Wed', label: 'Wednesday' },
  { weekday: 4, key: 'Thu', label: 'Thursday' },
  { weekday: 5, key: 'Fri', label: 'Friday' },
  { weekday: 6, key: 'Sat', label: 'Saturday' },
];

/** Quick-select schedule presets shown inside inline customization. */
export interface SchedulePreset {
  readonly id: string;
  readonly label: string;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly days: readonly DayKey[];
}

/** Built-in working-hours presets. */
export const SCHEDULE_PRESETS: readonly SchedulePreset[] = [
  {
    id: '9-5',
    label: '9 – 5',
    startMinute: 9 * 60,
    endMinute: 17 * 60,
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  },
  {
    id: '8-4',
    label: '8 – 4',
    startMinute: 8 * 60,
    endMinute: 16 * 60,
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  },
  {
    id: '10-6',
    label: '10 – 6',
    startMinute: 10 * 60,
    endMinute: 18 * 60,
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  },
  {
    id: '4day',
    label: '4-day week',
    startMinute: 9 * 60,
    endMinute: 17 * 60,
    days: ['Mon', 'Tue', 'Wed', 'Thu'],
  },
];

/** Curated common IANA timezones shown in the selector. */
export const COMMON_TIMEZONES: readonly { readonly id: string; readonly label: string }[] = [
  { id: 'America/Los_Angeles', label: 'Pacific Time (America/Los_Angeles)' },
  { id: 'America/Denver', label: 'Mountain Time (America/Denver)' },
  { id: 'America/Chicago', label: 'Central Time (America/Chicago)' },
  { id: 'America/New_York', label: 'Eastern Time (America/New_York)' },
  { id: 'Europe/London', label: 'London (Europe/London)' },
  { id: 'Europe/Berlin', label: 'Central Europe (Europe/Berlin)' },
  { id: 'Asia/Tokyo', label: 'Tokyo (Asia/Tokyo)' },
  { id: 'UTC', label: 'UTC' },
];

/** 30-minute time options from 6:00 AM to 11:00 PM. */
export const SCHEDULE_TIME_OPTIONS: readonly {
  readonly minutes: number;
  readonly label: string;
}[] = Array.from({ length: (23 - 6) * 2 + 1 }, (_, idx) => {
  const minutes = 6 * 60 + idx * 30;
  return { minutes, label: formatMinutes(minutes) };
});

/** Format minutes from midnight into e.g. `9:00 AM`. */
export function formatMinutes(minutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, minutes));
  const h24 = Math.floor(clamped / 60);
  const min = clamped % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${min === 0 ? '00' : String(min).padStart(2, '0')} ${period}`;
}

/** Compact block label for the 7-day strip (e.g. `9a` or `9:30a`). */
export function compactHourLabel(minutes: number): string {
  const h24 = Math.floor(minutes / 60);
  const min = minutes % 60;
  const suffix = h24 >= 12 ? 'p' : 'a';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return min === 0 ? `${h12}${suffix}` : `${h12}:${String(min).padStart(2, '0')}${suffix}`;
}

/** Detect the browser's IANA timezone, falling back to `America/Los_Angeles`. */
export function detectBrowserTimezone(): string {
  try {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (detected && detected.trim().length > 0) return detected;
  } catch {
    // Fallback below when Intl timezone lookup throws.
  }
  return 'America/Los_Angeles';
}

/** Create the initial Mon–Fri 9–5 workday draft. */
export function createDefaultScheduleDraft(): ScheduleDraft {
  const defaultHours: DayHours = { startMinute: 9 * 60, endMinute: 17 * 60 };
  return {
    workDays: { Sun: false, Mon: true, Tue: true, Wed: true, Thu: true, Fri: true, Sat: false },
    workStartMinute: 9 * 60,
    workEndMinute: 17 * 60,
    perDayCustom: false,
    perDayHours: {
      Sun: defaultHours,
      Mon: defaultHours,
      Tue: defaultHours,
      Wed: defaultHours,
      Thu: defaultHours,
      Fri: defaultHours,
      Sat: defaultHours,
    },
    timezone: detectBrowserTimezone(),
  };
}

/** Human-readable summary of active working days. */
export function activeDayRangeLabel(workDays: Record<DayKey, boolean>): string {
  const active = DAYS_ORDER.filter((d) => workDays[d.key]).map((d) => d.key);
  if (active.length === 0) return 'No working days';
  const joined = active.join(',');
  if (joined === 'Mon,Tue,Wed,Thu,Fri') return 'Mon – Fri';
  if (joined === 'Mon,Tue,Wed,Thu') return 'Mon – Thu';
  return active.join(', ');
}

/** Resolve the valid start/end minute bounds for one day in the draft. */
export function dayWindowFor(draft: ScheduleDraft, key: DayKey): DayHours {
  const raw = draft.perDayCustom
    ? draft.perDayHours[key]
    : { startMinute: draft.workStartMinute, endMinute: draft.workEndMinute };
  const startMinute = Math.max(0, Math.min(23 * 60 + 30, raw.startMinute));
  const endMinute = Math.max(startMinute + 30, Math.min(24 * 60, raw.endMinute));
  return { startMinute, endMinute };
}

/** Local `YYYY-MM-DD` string in the caller's chosen IANA timezone. */
export function localDateIso(timeZone: string, date: Date = new Date()): string {
  try {
    return date.toLocaleDateString('en-CA', { timeZone });
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/** Build canonical {@link WorkSchedulePlanCreate} + weekly {@link AvailabilityWindow} payloads. */
export function buildSchedulePayloads(draft: ScheduleDraft): {
  readonly workLocationPlan: WorkSchedulePlanCreate;
  readonly windows: AvailabilityWindow[];
} {
  const cycleDays: WorkScheduleCycleDay[] = DAYS_ORDER.map((day) => {
    if (!draft.workDays[day.key]) return { segments: [] };
    const { startMinute, endMinute } = dayWindowFor(draft, day.key);
    return {
      segments: [
        {
          startMinute,
          durationMinutes: endMinute - startMinute,
          location: { type: 'undecided' },
        },
      ],
    };
  });

  const windows: AvailabilityWindow[] = DAYS_ORDER.flatMap((day) => {
    if (!draft.workDays[day.key]) return [];
    const { startMinute, endMinute } = dayWindowFor(draft, day.key);
    return [
      {
        weekday: day.weekday,
        startMinute,
        endMinute,
        kind: 'desk' as const,
        label: null,
      },
    ];
  });

  return {
    workLocationPlan: {
      // 2026-01-04 is a Sunday so cycleDays[0..6] aligns directly with Sun..Sat.
      anchorDate: '2026-01-04',
      timezone: draft.timezone,
      effectiveFrom: localDateIso(draft.timezone),
      effectiveUntil: null,
      cycleDays,
    },
    windows,
  };
}

/**
 * Persist the user's onboarding timezone, default work-location schedule, and weekly desk windows.
 *
 * @throws {Error} when any of the underlying settings endpoints rejects the update.
 */
export async function saveOnboardingSchedule(draft: ScheduleDraft): Promise<void> {
  const { workLocationPlan, windows } = buildSchedulePayloads(draft);

  const hubRes = await api.v1.hub.preferences.$patch({ json: { timezone: draft.timezone } });
  if (!hubRes.ok) {
    throw new Error('Could not save your timezone preference.');
  }

  const readRes = await api.v1.me['work-location'].schedule.$get();
  const etag = readRes.ok ? readRes.headers.get('ETag') : null;
  const planRes = await api.v1.me['work-location'].schedule.$put(
    { json: workLocationPlan },
    etag ? { headers: { 'If-Match': etag } } : undefined,
  );
  if (!planRes.ok) {
    throw new Error('Could not save your default work schedule.');
  }

  const weekRes = await api.v1['schedule-week'].preferences.$put({
    json: { timezone: draft.timezone, windows },
  });
  if (!weekRes.ok) {
    throw new Error('Could not save your weekly availability windows.');
  }
}
