'use client';

import type { SchedulingPreferencesOut, WeekPlanOut } from '@docket/planning/scheduling-contract';
import { focusRing, Surface, Text } from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import type { CSSProperties, JSX, ReactNode } from 'react';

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
  readonly heading?: string;
  readonly action?: ReactNode;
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
    <Surface tone="card" pad="comfortable" shape="large" className="@container min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Text as="h2" token="title-medium">
          {props.heading ?? 'Time by day'}
        </Text>
        {props.action}
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-1">
        <Text as="strong" token="headline-medium" numeric>
          {hours(props.plan.coverage.scheduledMinutes)}
        </Text>
        <Text token="body-medium" tone="muted" numeric>
          of {hours(props.plan.coverage.availableMinutes)} available
        </Text>
      </div>
      <div
        className="mt-2 grid min-w-0 grid-cols-1 gap-0 @2xl:mt-4 @2xl:grid-cols-7 @2xl:gap-3"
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
        'hover:bg-surface-container-high grid min-h-11 min-w-0 cursor-pointer grid-cols-[2.5rem_minmax(0,1fr)_4.5rem] items-center gap-2 rounded-xl px-2 py-1 text-left transition-colors duration-(--dur-fast) ease-(--ease-out) motion-reduce:transition-none @2xl:flex @2xl:flex-col @2xl:gap-2 @2xl:p-2 @2xl:text-center',
        props.selected && 'bg-secondary-container',
      )}
    >
      <Text token="label-medium">{day.weekday}</Text>
      <div
        className="bg-surface-container-highest flex h-3 w-full flex-row overflow-hidden rounded-full @2xl:h-40 @2xl:max-w-12 @2xl:flex-col @2xl:justify-end @2xl:self-center @2xl:rounded-lg"
        aria-hidden
      >
        {day.blocks.map((block, index) => (
          <span
            key={block.calendarItemId ?? `${block.startsAt}-${String(index)}`}
            className={cn(
              'h-full w-(--allocation) shrink-0 @2xl:h-(--allocation) @2xl:w-full',
              shapeVisual(block.shape).accent,
            )}
            style={
              { '--allocation': `${String((block.minutes / props.scale) * 100)}%` } as CSSProperties
            }
          />
        ))}
      </div>
      <span className="flex flex-col gap-0.5 text-right @2xl:text-center">
        <Text as="strong" token="label-medium" numeric>
          {hours(day.scheduled)}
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
