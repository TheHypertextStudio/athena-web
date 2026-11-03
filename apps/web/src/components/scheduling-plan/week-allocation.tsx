'use client';

import type { SchedulingPreferencesOut, WeekPlanOut } from '@docket/planning/scheduling-contract';
import { focusRing, Surface, Text } from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import type { JSX } from 'react';

import { shapeVisual } from './work-shape-chip';

/** The seven dates covered by a local Monday. */
function weekDates(monday: string): string[] {
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(`${monday}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + index);
    return date.toISOString().slice(0, 10);
  });
}

/** The work minutes the person made available on one local day. */
function availableMinutes(date: string, windows: SchedulingPreferencesOut['windows']): number {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return windows
    .filter((window) => window.weekday === weekday && window.kind !== 'personal')
    .reduce((minutes, window) => minutes + window.endMinute - window.startMinute, 0);
}

/** A compact duration for a day label. */
function hours(minutes: number): string {
  const value = Math.round((minutes / 60) * 10) / 10;
  return `${String(value)}h`;
}

/** The summary chart and selected-day control for a real scheduled week. */
export function WeekAllocation(props: {
  readonly plan: WeekPlanOut;
  readonly windows: SchedulingPreferencesOut['windows'] | undefined;
  readonly selectedDate: string;
  readonly onSelectDate: (date: string) => void;
}): JSX.Element {
  const dates = weekDates(props.plan.weekStartDate);
  const days = dates.map((date) => {
    const blocks = props.plan.blocks.filter((block) => block.date === date);
    const scheduled = blocks.reduce((minutes, block) => minutes + block.minutes, 0);
    const available = props.windows === undefined ? 0 : availableMinutes(date, props.windows);
    const at = new Date(`${date}T12:00:00Z`);
    return {
      date,
      weekday: at.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
      scheduled,
      available,
      blocks,
    };
  });
  const scale = Math.max(60, ...days.map((day) => Math.max(day.available, day.scheduled)));

  return (
    <Surface tone="card" pad="comfortable" shape="large" className="min-w-0">
      <div className="flex min-w-0 flex-col gap-4 @2xl:flex-row @2xl:items-start @2xl:gap-8">
        <div className="min-w-0 shrink-0 @2xl:w-44">
          <Text as="h3" token="title-medium">
            Time by day
          </Text>
          <div className="mt-1 flex items-baseline gap-1">
            <Text as="strong" token="headline-medium" numeric>
              {hours(props.plan.coverage.scheduledMinutes)}
            </Text>
            <Text token="body-medium" tone="muted" numeric>
              of {hours(props.plan.coverage.availableMinutes)} available
            </Text>
          </div>
        </div>
        <div
          className="grid min-w-0 flex-1 grid-cols-4 gap-2 sm:grid-cols-7"
          role="group"
          aria-label="Scheduled time by day"
        >
          {days.map((day) => (
            <DayAllocationButton
              key={day.date}
              day={day}
              scale={scale}
              selected={props.selectedDate === day.date}
              onSelectDate={props.onSelectDate}
            />
          ))}
        </div>
      </div>
    </Surface>
  );
}

interface AllocationDay {
  readonly date: string;
  readonly weekday: string;
  readonly scheduled: number;
  readonly available: number;
  readonly blocks: WeekPlanOut['blocks'];
}

function DayAllocationButton(props: {
  readonly day: AllocationDay;
  readonly scale: number;
  readonly selected: boolean;
  readonly onSelectDate: (date: string) => void;
}): JSX.Element {
  const { day } = props;
  return (
    <button
      type="button"
      aria-pressed={props.selected}
      aria-label={`${day.weekday}, ${day.date}: ${hours(day.scheduled)} scheduled${day.available > 0 ? ` of ${hours(day.available)} available` : ''}`}
      onClick={() => {
        props.onSelectDate(day.date);
      }}
      className={cn(
        focusRing,
        'hover:bg-surface-container-high flex min-w-0 cursor-pointer flex-col gap-2 rounded-xl p-1 text-center transition-colors duration-(--dur-fast) ease-(--ease-out) motion-reduce:transition-none',
        props.selected && 'bg-surface-container-high ring-primary ring-2',
      )}
    >
      <div
        className="bg-surface-container-highest flex h-24 w-full flex-col justify-end overflow-hidden rounded-lg"
        aria-hidden
      >
        {day.blocks.map((block, index) => (
          <span
            key={block.calendarItemId ?? `${block.startsAt}-${String(index)}`}
            className={cn('w-full', shapeVisual(block.shape).accent)}
            style={{ height: `${String((block.minutes / props.scale) * 100)}%` }}
          />
        ))}
      </div>
      <span className="flex flex-col gap-0.5">
        <Text as="strong" token="label-medium" numeric>
          {hours(day.scheduled)}
        </Text>
        <Text token="label-small" tone="muted">
          {day.weekday}
        </Text>
        {day.available > 0 ? (
          <Text token="label-small" tone="muted" numeric>
            of {hours(day.available)}
          </Text>
        ) : null}
      </span>
    </button>
  );
}
