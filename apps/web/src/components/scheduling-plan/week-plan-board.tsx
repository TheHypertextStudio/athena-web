'use client';

/**
 * The generated week, as a seven-day allocation chart and one day's schedule.
 *
 * @remarks
 * This is the surface the whole feature is for: one glance that answers "is the week actually
 * planned, and does it contain all the different kinds of time I need?". So the board leads with
 * the scheduled work, states the coverage honestly (including protected time it
 * deliberately left alone and any hole it could not fill), and lists anything it could not place
 * with the reason — rather than showing a tidy grid that quietly omits what went wrong.
 *
 * The chart carries the broad distribution. Selecting a day reveals readable block titles and
 * details below it instead of shrinking seven schedules into narrow columns.
 */
import type {
  SchedulingPreferencesOut,
  UnplacedDemandOut,
  WeekPlanOut,
} from '@docket/planning/scheduling-contract';
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Stack,
  Surface,
  Text,
  Toolbar,
} from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import { MapPin, Users } from '@docket/ui/icons';
import { type JSX, useState } from 'react';

import { shapeVisual, WorkShapeChip, WorkShapeLegend } from './work-shape-chip';
import { WeekAllocation } from './week-allocation';

/** Stable machine code → application-owned sentence. Never a server string. */
const UNPLACED_COPY: Readonly<Record<UnplacedDemandOut['reason'], string>> = {
  no_matching_window: 'There was no window of the right kind for it this week.',
  window_too_short: 'Every window left was shorter than one session needs.',
  missing_location: 'It needs a location before it can be scheduled.',
  missing_attendees: 'It needs at least one person before it can be scheduled.',
  no_source_event: 'It follows an event, and there was no event to follow.',
  week_full: 'The week filled up before it got a turn.',
};

/**
 * Local weekday/day-of-month labels for a column header.
 *
 * @remarks
 * Read at noon UTC and formatted in UTC on purpose: the date string is already the plan's own
 * local date, so re-projecting it through a timezone would shift the label off by a day at the
 * edges. Noon is far enough from either boundary that no offset can move it.
 */
function dayLabel(date: string): { weekday: string; day: string } {
  const at = new Date(`${date}T12:00:00Z`);
  return {
    weekday: at.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
    day: at.toLocaleDateString('en-US', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
  };
}

/** A block's local clock reading, in the plan's own timezone. */
function clock(iso: string, timezone: string): string {
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: timezone,
  });
}

/** Human duration: "20m", "1h", "2h 30m". */
function duration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${String(rest)}m`;
  if (rest === 0) return `${String(hours)}h`;
  return `${String(hours)}h ${String(rest)}m`;
}

/** Props for {@link WeekPlanBoard}. */
export interface WeekPlanBoardProps {
  readonly plan: WeekPlanOut;
  readonly windows?: SchedulingPreferencesOut['windows'] | undefined;
  readonly reviewing?: boolean;
  readonly previewing?: boolean;
  readonly applying?: boolean;
  readonly onPreview?: () => void;
  readonly onApply?: () => void;
  readonly onCancelReview?: () => void;
}

/**
 * The week board.
 *
 * @param props - The real week and review actions.
 * @returns the board.
 */
export function WeekPlanBoard(props: WeekPlanBoardProps): JSX.Element {
  const { plan } = props;
  const days = Array.from({ length: 7 }, (_, index) => {
    const at = new Date(`${plan.weekStartDate}T12:00:00Z`);
    at.setUTCDate(at.getUTCDate() + index);
    return at.toISOString().slice(0, 10);
  });
  const [chosenDate, setChosenDate] = useState(plan.weekStartDate);
  const selectedDate = days.includes(chosenDate) ? chosenDate : plan.weekStartDate;

  return (
    <Stack gap={6} className="w-full min-w-0">
      <WeekBoardToolbar {...props} />

      <WeekAllocation
        plan={plan}
        windows={props.windows}
        selectedDate={selectedDate}
        onSelectDate={setChosenDate}
      />

      {plan.blocks.length === 0 ? (
        <Surface tone="card" pad="comfortable" shape="large">
          <Stack gap={2}>
            <Text token="title-medium">No blocks this week</Text>
            <Text token="body-medium" tone="muted">
              Review a schedule to place your saved commitments into available time.
            </Text>
          </Stack>
        </Surface>
      ) : (
        <div className="min-w-0" data-testid="week-plan-grid">
          <DayColumn
            date={selectedDate}
            timezone={plan.timezone}
            blocks={plan.blocks.filter((block) => block.date === selectedDate)}
          />
        </div>
      )}

      {plan.unplaced.length > 0 ? <UnplacedList unplaced={plan.unplaced} /> : null}
      {plan.blocks.length > 0 ? (
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button variant="ghost">Schedule details</Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <Stack gap={4} className="pt-3">
              <WorkShapeLegend shapes={plan.shapesPresent} />
              <CoverageSummary plan={plan} />
            </Stack>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </Stack>
  );
}

function WeekBoardToolbar(props: WeekPlanBoardProps): JSX.Element {
  const title = props.reviewing === true ? 'Review this schedule' : 'Your week';
  let detail = `${String(props.plan.blocks.length)} scheduled blocks`;
  if (props.reviewing === true) detail = 'Check the days and anything Docket could not place.';
  else if (props.plan.blocks.length === 0) detail = 'Nothing scheduled yet.';

  return (
    <Toolbar
      controlSize="md"
      leading={
        <Stack gap={1} className="min-w-0">
          <Text as="h2" token="title-large" className="sm:text-headline-small">
            {title}
          </Text>
          <Text token="body-small" tone="muted">
            {detail}
          </Text>
        </Stack>
      }
      trailing={
        props.reviewing === true ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="ghost"
              onClick={props.onCancelReview}
              disabled={props.applying === true}
            >
              Back
            </Button>
            <Button onClick={props.onApply} disabled={props.applying === true}>
              {props.applying === true ? 'Adding…' : 'Add to calendar'}
            </Button>
          </div>
        ) : props.onPreview === undefined ? null : (
          <Button onClick={props.onPreview} disabled={props.previewing === true}>
            {props.previewing === true ? 'Preparing…' : 'Review schedule'}
          </Button>
        )
      }
    />
  );
}

/** The coverage report, stated plainly rather than as a bare percentage. */
function CoverageSummary({ plan }: { plan: WeekPlanOut }): JSX.Element {
  const { coverage } = plan;
  return (
    <div className="bg-surface-container-low grid grid-cols-2 gap-4 rounded-xl p-4 @2xl:grid-cols-4">
      <Stack gap={1}>
        <Text token="label-medium" tone="muted">
          Scheduled time
        </Text>
        <Text token="title-medium" numeric>
          {coverage.coveragePercent.toFixed(1)}%
        </Text>
        <Text token="body-small" tone="muted" numeric>
          {duration(coverage.scheduledMinutes)} of {duration(coverage.availableMinutes)}
        </Text>
      </Stack>
      <Stack gap={1}>
        <Text token="label-medium" tone="muted">
          Kept for yourself
        </Text>
        <Text token="title-medium" numeric>
          {duration(coverage.protectedMinutes)}
        </Text>
        <Text token="body-small" tone="muted">
          Never scheduled into
        </Text>
      </Stack>
      <Stack gap={1}>
        <Text token="label-medium" tone="muted">
          Longest open stretch
        </Text>
        <Text token="title-medium" numeric>
          {duration(coverage.largestGapMinutes)}
        </Text>
        <Text token="body-small" tone={coverage.withinThreshold ? 'muted' : 'error'}>
          {coverage.withinThreshold ? 'Within your limit' : 'Over your limit'}
        </Text>
      </Stack>
      <Stack gap={1}>
        <Text token="label-medium" tone="muted">
          Open stretches
        </Text>
        <Text token="title-medium" numeric>
          {String(coverage.gaps.length)}
        </Text>
        <Text token="body-small" tone="muted">
          {coverage.gaps.length === 0 ? 'No long gaps' : 'Shown in your calendar'}
        </Text>
      </Stack>
    </div>
  );
}

/** One day column. */
function DayColumn(props: {
  readonly date: string;
  readonly timezone: string;
  readonly blocks: WeekPlanOut['blocks'];
}): JSX.Element {
  const label = dayLabel(props.date);
  return (
    <Stack gap={2} className="min-w-0" data-testid="week-plan-day" data-date={props.date}>
      <Stack gap={0} className="px-1">
        <Text token="label-large">{label.weekday}</Text>
        <Text token="body-small" tone="muted">
          {label.day}
        </Text>
      </Stack>
      {props.blocks.length === 0 ? (
        <div className="bg-surface-container-low rounded-xl px-3 py-4">
          <Text token="body-small" tone="muted">
            Clear
          </Text>
        </div>
      ) : (
        <div className="grid min-w-0 gap-2 @2xl:grid-cols-2">
          {props.blocks.map((block) => (
            <BlockCard
              key={block.calendarItemId ?? `${block.shape}-${block.startsAt}`}
              block={block}
              timezone={props.timezone}
            />
          ))}
        </div>
      )}
    </Stack>
  );
}

/** One scheduled block. */
function BlockCard(props: {
  readonly block: WeekPlanOut['blocks'][number];
  readonly timezone: string;
}): JSX.Element {
  const { block } = props;
  const visual = shapeVisual(block.shape);
  return (
    <article
      className="bg-surface-container-low relative flex min-w-0 flex-col gap-2 overflow-hidden rounded-xl px-3 py-3 pl-4"
      data-testid="week-plan-block"
      data-work-shape={block.shape}
      data-origin={block.origin}
    >
      <span aria-hidden className={cn('absolute inset-y-0 left-0 w-1', visual.accent)} />
      <Stack gap={0} className="min-w-0">
        <Text token="body-small" tone="muted" numeric>
          {clock(block.startsAt, props.timezone)} · {duration(block.minutes)}
        </Text>
        <Text token="title-small" className="break-words">
          {block.title}
        </Text>
      </Stack>
      <WorkShapeChip shape={block.shape} controlSize="xs" />
      {block.organizationName === null ? null : (
        <Text token="body-small" tone="muted" truncate>
          {block.organizationName}
        </Text>
      )}
      {block.location === null ? null : (
        <div className="text-on-surface-variant flex min-w-0 items-center gap-1">
          <MapPin fontSize="inherit" aria-hidden />
          <Text token="body-small" tone="muted" truncate>
            {block.location}
          </Text>
        </div>
      )}
      {block.attendees.length === 0 ? null : (
        <div className="text-on-surface-variant flex min-w-0 items-center gap-1">
          <Users fontSize="inherit" aria-hidden />
          <Text token="body-small" tone="muted" truncate>
            {block.attendees.join(', ')}
          </Text>
        </div>
      )}
      {block.anchorCalendarItemId === null ? null : (
        <Text token="label-small" tone="muted">
          Follows the block above it
        </Text>
      )}
    </article>
  );
}

/** Everything the planner could not place, and why — never silently omitted. */
function UnplacedList(props: { readonly unplaced: readonly UnplacedDemandOut[] }): JSX.Element {
  return (
    <Stack gap={3} className="bg-surface-container-low rounded-xl p-4">
      <Text as="h3" token="title-small">
        Not scheduled this week
      </Text>
      <Stack gap={2} as="ul">
        {props.unplaced.map((item, index) => (
          <li
            key={`${item.commitmentId ?? item.title}-${String(index)}`}
            className="flex min-w-0 flex-col gap-1"
          >
            <Text token="title-small" className="break-words">
              {item.title}
            </Text>
            <div>
              <WorkShapeChip shape={item.shape} controlSize="xs" />
            </div>
            <Text token="body-small" tone="muted">
              {UNPLACED_COPY[item.reason]}
              {item.placedSessions > 0
                ? ` ${String(item.placedSessions)} of ${String(item.requestedSessions)} sessions did fit.`
                : ''}
            </Text>
          </li>
        ))}
      </Stack>
    </Stack>
  );
}
