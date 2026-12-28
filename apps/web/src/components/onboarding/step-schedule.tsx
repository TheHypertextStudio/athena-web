'use client';

/**
 * `onboarding/step-schedule` — calm visual 7-day workday overview with open-canvas customization.
 */
import { CheckCircle2 } from '@docket/ui/icons/check-circle-2';
import { Badge, Button, Select, Surface, Text } from '@docket/ui/primitives';
import type { JSX } from 'react';

import {
  COMMON_TIMEZONES,
  DAYS_ORDER,
  SCHEDULE_PRESETS,
  SCHEDULE_TIME_OPTIONS,
  activeDayRangeLabel,
  compactHourLabel,
  dayWindowFor,
  formatMinutes,
  type DayKey,
  type ScheduleDraft,
  type SchedulePreset,
} from './schedule-model';

const MIN_SPAN = 6 * 60;
const MAX_SPAN = 23 * 60;
const TOTAL_SPAN = MAX_SPAN - MIN_SPAN;

/** Props for {@link StepSchedule}. */
export interface StepScheduleProps {
  /** Current workday schedule draft. */
  readonly value: ScheduleDraft;
  /** Invoked whenever the user edits days, hours, or timezone. */
  readonly onChange: (next: ScheduleDraft) => void;
  /** Whether the inline customization controls are expanded below the visual strip. */
  readonly editing: boolean;
  /** Expand or collapse inline customization controls. */
  readonly onEditingChange: (next: boolean) => void;
  /** Shows a Google Calendar discovery badge when calendar sync ran earlier in onboarding. */
  readonly calendarConnected?: boolean;
}

function presetMatches(draft: ScheduleDraft, preset: SchedulePreset): boolean {
  if (draft.perDayCustom) return false;
  if (draft.workStartMinute !== preset.startMinute || draft.workEndMinute !== preset.endMinute) {
    return false;
  }
  const active = DAYS_ORDER.filter((d) => draft.workDays[d.key]).map((d) => d.key);
  return active.join(',') === preset.days.join(',');
}

function summaryHeadline(draft: ScheduleDraft): string {
  const days = activeDayRangeLabel(draft.workDays);
  if (draft.perDayCustom) return `Custom hours · ${days}`;
  return `${days}, ${formatMinutes(draft.workStartMinute)} – ${formatMinutes(draft.workEndMinute)}`;
}

function timezoneOptionsFor(
  current: string,
): readonly { readonly id: string; readonly label: string }[] {
  if (COMMON_TIMEZONES.some((tz) => tz.id === current)) return COMMON_TIMEZONES;
  return [{ id: current, label: current }, ...COMMON_TIMEZONES];
}

interface WeekOverviewStripProps {
  readonly draft: ScheduleDraft;
}

function WeekOverviewStrip({ draft }: WeekOverviewStripProps): JSX.Element {
  return (
    <div className="grid max-w-xl grid-cols-7 gap-2.5">
      {DAYS_ORDER.map((day) => {
        const active = draft.workDays[day.key];
        const win = dayWindowFor(draft, day.key);
        const startClamped = Math.max(MIN_SPAN, Math.min(MAX_SPAN - 30, win.startMinute));
        const endClamped = Math.max(startClamped + 30, Math.min(MAX_SPAN, win.endMinute));
        const topPct = ((startClamped - MIN_SPAN) / TOTAL_SPAN) * 100;
        const heightPct = Math.max(24, ((endClamped - startClamped) / TOTAL_SPAN) * 100);

        return (
          <div key={day.key} className="flex flex-col items-center gap-2">
            <Text token="label-large" tone={active ? 'default' : 'muted'}>
              {day.key}
            </Text>
            <Surface
              tone={active ? 'card' : 'well'}
              shape="medium"
              className="relative h-24 w-full overflow-hidden"
            >
              {active ? (
                <div
                  className="bg-primary-container text-on-primary-container text-label-medium absolute inset-x-1 flex items-center justify-center rounded-lg"
                  style={{ top: `${topPct.toFixed(1)}%`, height: `${heightPct.toFixed(1)}%` }}
                >
                  {compactHourLabel(win.startMinute)}
                </div>
              ) : (
                <div className="flex h-full items-center justify-center">
                  <Text token="label-medium" tone="muted">
                    Off
                  </Text>
                </div>
              )}
            </Surface>
          </div>
        );
      })}
    </div>
  );
}

interface UniformHoursEditorProps {
  readonly draft: ScheduleDraft;
  readonly onChange: (next: ScheduleDraft) => void;
}

function UniformHoursEditor({ draft, onChange }: UniformHoursEditorProps): JSX.Element {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <Text token="label-large">Working hours</Text>
        <Button
          type="button"
          variant="link"
          controlSize="sm"
          onClick={() => {
            onChange({ ...draft, perDayCustom: true });
          }}
        >
          Set different hours per day
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label htmlFor="sched-start" className="text-on-surface-variant text-label-large block">
            Start
          </label>
          <Select
            id="sched-start"
            value={String(draft.workStartMinute)}
            onChange={(event) => {
              const startMinute = Number(event.target.value);
              const endMinute = Math.max(startMinute + 30, draft.workEndMinute);
              onChange({ ...draft, workStartMinute: startMinute, workEndMinute: endMinute });
            }}
          >
            {SCHEDULE_TIME_OPTIONS.map((opt) => (
              <option key={opt.minutes} value={opt.minutes}>
                {opt.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1">
          <label htmlFor="sched-end" className="text-on-surface-variant text-label-large block">
            End
          </label>
          <Select
            id="sched-end"
            value={String(draft.workEndMinute)}
            onChange={(event) => {
              const endMinute = Math.max(draft.workStartMinute + 30, Number(event.target.value));
              onChange({ ...draft, workEndMinute: endMinute });
            }}
          >
            {SCHEDULE_TIME_OPTIONS.map((opt) => (
              <option key={opt.minutes} value={opt.minutes}>
                {opt.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </div>
  );
}

interface PerDayOption {
  readonly key: DayKey;
  readonly label: string;
}

interface PerDaySlot {
  readonly startMinute: number;
  readonly endMinute: number;
}

interface PerDayRowProps {
  readonly day: PerDayOption;
  readonly slot: PerDaySlot;
  readonly onChange: (startMinute: number, endMinute: number) => void;
}

function PerDayRow({ day, slot, onChange }: PerDayRowProps): JSX.Element {
  return (
    <Surface
      tone="card"
      shape="medium"
      pad="comfortable"
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <Text token="label-large" className="w-24">
        {day.label}
      </Text>
      <div className="flex flex-1 items-center justify-end gap-2">
        <div className="w-32">
          <Select
            aria-label={`${day.label} start time`}
            controlSize="sm"
            value={String(slot.startMinute)}
            onChange={(event) => {
              onChange(Number(event.target.value), slot.endMinute);
            }}
          >
            {SCHEDULE_TIME_OPTIONS.map((opt) => (
              <option key={opt.minutes} value={opt.minutes}>
                {opt.label}
              </option>
            ))}
          </Select>
        </div>
        <Text token="body-medium" tone="muted">
          to
        </Text>
        <div className="w-32">
          <Select
            aria-label={`${day.label} end time`}
            controlSize="sm"
            value={String(slot.endMinute)}
            onChange={(event) => {
              onChange(slot.startMinute, Number(event.target.value));
            }}
          >
            {SCHEDULE_TIME_OPTIONS.map((opt) => (
              <option key={opt.minutes} value={opt.minutes}>
                {opt.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </Surface>
  );
}

interface PerDayHoursEditorProps {
  readonly draft: ScheduleDraft;
  readonly onChange: (next: ScheduleDraft) => void;
}

function PerDayHoursEditor({ draft, onChange }: PerDayHoursEditorProps): JSX.Element {
  const activeDays = DAYS_ORDER.filter((d) => draft.workDays[d.key]);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <Text token="label-large">Hours by day</Text>
        <Button
          type="button"
          variant="link"
          controlSize="sm"
          onClick={() => {
            onChange({ ...draft, perDayCustom: false });
          }}
        >
          Use same hours every day
        </Button>
      </div>
      {activeDays.length === 0 ? (
        <Text as="p" token="body-medium" tone="muted">
          Select at least one working day above.
        </Text>
      ) : (
        <div className="space-y-2">
          {activeDays.map((day) => (
            <PerDayRow
              key={day.key}
              day={day}
              slot={draft.perDayHours[day.key]}
              onChange={(startMinute, endMinute) => {
                onChange({
                  ...draft,
                  perDayHours: {
                    ...draft.perDayHours,
                    [day.key]: { startMinute, endMinute: Math.max(startMinute + 30, endMinute) },
                  },
                });
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface WorkingDaysPickerProps {
  readonly workDays: Record<DayKey, boolean>;
  readonly onToggleDay: (day: DayKey) => void;
}

function WorkingDaysPicker({ workDays, onToggleDay }: WorkingDaysPickerProps): JSX.Element {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <Text token="label-large">Working days</Text>
        <Text token="body-medium" tone="muted">
          {activeDayRangeLabel(workDays)}
        </Text>
      </div>
      <div className="grid grid-cols-7 gap-2">
        {DAYS_ORDER.map((day) => {
          const active = workDays[day.key];
          return (
            <Button
              key={day.key}
              type="button"
              aria-label={day.label}
              aria-pressed={active}
              variant={active ? 'default' : 'secondary'}
              controlSize="sm"
              onClick={() => {
                onToggleDay(day.key);
              }}
            >
              {day.key}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

interface ScheduleCustomizePanelProps {
  readonly value: ScheduleDraft;
  readonly onChange: (next: ScheduleDraft) => void;
  readonly onApplyPreset: (preset: SchedulePreset) => void;
  readonly onToggleDay: (day: DayKey) => void;
}

function ScheduleCustomizePanel({
  value,
  onChange,
  onApplyPreset,
  onToggleDay,
}: ScheduleCustomizePanelProps): JSX.Element {
  const tzOptions = timezoneOptionsFor(value.timezone);
  return (
    <div className="max-w-xl space-y-6 pt-2">
      <div className="flex flex-wrap items-center gap-2">
        {SCHEDULE_PRESETS.map((preset) => {
          const active = presetMatches(value, preset);
          return (
            <Button
              key={preset.id}
              type="button"
              controlSize="sm"
              variant={active ? 'default' : 'secondary'}
              aria-pressed={active}
              onClick={() => {
                onApplyPreset(preset);
              }}
            >
              {preset.label}
            </Button>
          );
        })}
      </div>
      <WorkingDaysPicker workDays={value.workDays} onToggleDay={onToggleDay} />
      {value.perDayCustom ? (
        <PerDayHoursEditor draft={value} onChange={onChange} />
      ) : (
        <UniformHoursEditor draft={value} onChange={onChange} />
      )}
      <div className="space-y-1.5">
        <label htmlFor="sched-tz" className="text-on-surface text-label-large block">
          Timezone
        </label>
        <div className="max-w-xs">
          <Select
            id="sched-tz"
            value={value.timezone}
            onChange={(event) => {
              onChange({ ...value, timezone: event.target.value });
            }}
          >
            {tzOptions.map((tz) => (
              <option key={tz.id} value={tz.id}>
                {tz.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </div>
  );
}

/**
 * Work schedule step: opens on a calm 7-day visual overview on the open white canvas, with
 * inline open-canvas customization underneath when expanded.
 */
export function StepSchedule({
  value,
  onChange,
  editing,
  onEditingChange,
  calendarConnected = false,
}: StepScheduleProps): JSX.Element {
  function applyPreset(preset: SchedulePreset): void {
    const nextDays: Record<DayKey, boolean> = {
      Sun: false,
      Mon: false,
      Tue: false,
      Wed: false,
      Thu: false,
      Fri: false,
      Sat: false,
    };
    for (const dayKey of preset.days) {
      nextDays[dayKey] = true;
    }
    onChange({
      ...value,
      perDayCustom: false,
      workDays: nextDays,
      workStartMinute: preset.startMinute,
      workEndMinute: preset.endMinute,
    });
  }

  return (
    <div className="space-y-6">
      {calendarConnected ? (
        <Badge variant="secondary" className="gap-1.5 px-3 py-1">
          <CheckCircle2 aria-hidden="true" className="text-primary size-3.5" />
          Discovered from Google Calendar
        </Badge>
      ) : null}
      <div className="space-y-1">
        <Text as="p" token="headline-small">
          {summaryHeadline(value)}
        </Text>
        <Text as="p" token="body-medium" tone="muted">
          {value.timezone}
        </Text>
      </div>
      <WeekOverviewStrip draft={value} />
      {!editing ? (
        <div>
          <Button
            type="button"
            variant="secondary"
            controlSize="sm"
            onClick={() => {
              onEditingChange(true);
            }}
          >
            Customize schedule
          </Button>
        </div>
      ) : (
        <ScheduleCustomizePanel
          value={value}
          onChange={onChange}
          onApplyPreset={applyPreset}
          onToggleDay={(day) => {
            onChange({ ...value, workDays: { ...value.workDays, [day]: !value.workDays[day] } });
          }}
        />
      )}
    </div>
  );
}
