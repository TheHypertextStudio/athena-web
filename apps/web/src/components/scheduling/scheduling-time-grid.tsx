'use client';

import { CRITICAL_PAINT } from '@docket/ui/primitives';
import { type JSX, type ReactNode, useMemo } from 'react';

import { SchedulingNowContext } from './scheduling-now';
import {
  deriveScheduleTicks,
  scheduleWallPositionForInstant,
  type ScheduleTick,
  type ScheduleTickLabelStyle,
} from './scheduling-time-axis';
import type { ScheduleLane } from './scheduling-types';

/** Props for the shared adaptive wall-clock grid. */
export interface SchedulingTimeGridProps {
  /** Lanes whose dates determine transition and current-time annotations. */
  readonly lanes: readonly ScheduleLane[];
  /** IANA timezone shared by every rendered clock position. */
  readonly displayTimezone: string;
  /** Continuous vertical scale in pixels per hour. */
  readonly pixelsPerHour: number;
  /** Precision of the rendered hour labels. Defaults to the full `exact` form. */
  readonly labelStyle?: ScheduleTickLabelStyle | undefined;
  /** Optional deterministic ISO instant for the current-time indicator. */
  readonly now?: string | undefined;
  /** Width of the sticky time-label gutter. */
  readonly gutterWidth: number;
  /** Full width occupied by all lane cells. */
  readonly contentWidth: number;
  /** Width of one arbitrary lane. */
  readonly laneWidth: number;
  /** Timed lane cells and items rendered over the grid. */
  readonly children: ReactNode;
}

/** Convert wall-clock minutes to an exact grid position at the active scalar zoom. */
function tickTop(wallMinutes: number, pixelsPerHour: number): number {
  return (wallMinutes / 60) * pixelsPerHour;
}

/** Anchor boundary labels inside the grid without moving their ticks. */
function tickLabelTranslation(wallMinutes: number): string {
  if (wallMinutes === 0) return 'translate-y-0';
  if (wallMinutes === 1_440) return '-translate-y-full';
  return '-translate-y-1/2';
}

/** One contiguous daylight-saving anomaly rendered as a single lane band. */
interface ScheduleTransitionBand {
  readonly transition: Exclude<ScheduleTick['transition'], 'normal'>;
  readonly startWallMinutes: number;
  readonly endWallMinutes: number;
}

/** Coalesce consecutive anomalous snap ticks into one exact wall-clock band. */
function transitionBands(ticks: readonly ScheduleTick[]): ScheduleTransitionBand[] {
  const bands: ScheduleTransitionBand[] = [];
  ticks.forEach((tick, index) => {
    if (tick.transition === 'normal') return;
    const endWallMinutes = ticks[index + 1]?.wallMinutes ?? tick.wallMinutes;
    const previous = bands.at(-1);
    if (previous?.transition === tick.transition && previous.endWallMinutes === tick.wallMinutes) {
      bands[bands.length - 1] = { ...previous, endWallMinutes };
      return;
    }
    bands.push({
      transition: tick.transition,
      startWallMinutes: tick.wallMinutes,
      endWallMinutes,
    });
  });
  return bands;
}

/** Compact, duration-accurate copy for a daylight-saving wall-clock anomaly. */
function transitionLabel(band: ScheduleTransitionBand): string {
  const minutes = band.endWallMinutes - band.startWallMinutes;
  const duration =
    minutes === 60
      ? 'hour'
      : minutes > 0 && minutes % 60 === 0
        ? `${String(minutes / 60)} hours`
        : `${String(minutes)} minutes`;
  return `${band.transition === 'skipped' ? 'Skipped' : 'Repeated'} ${duration} · DST`;
}

/**
 * Render adaptive labels, major/minor rules, DST annotations, and a deterministic current line.
 *
 * @remarks
 * The renderer never owns lanes or items. With zero lanes, invalid `now`, or no `now`, the full
 * 24-hour grid remains present and only the optional current-time annotation is omitted.
 */
export function SchedulingTimeGrid({
  lanes,
  displayTimezone,
  pixelsPerHour,
  labelStyle = 'exact',
  now,
  gutterWidth,
  contentWidth,
  laneWidth,
  children,
}: SchedulingTimeGridProps): JSX.Element {
  const currentPosition = now ? scheduleWallPositionForInstant(now, displayTimezone) : null;
  const referenceDate = lanes[0]?.date ?? currentPosition?.date ?? '1970-01-01';
  const ticks = useMemo(
    () =>
      deriveScheduleTicks({
        date: referenceDate,
        timezone: displayTimezone,
        pixelsPerHour,
        labelStyle,
      }),
    [displayTimezone, labelStyle, pixelsPerHour, referenceDate],
  );
  const transitionsByDate = useMemo(() => {
    const transitions = new Map<string, ScheduleTransitionBand[]>();
    for (const date of new Set(lanes.map((lane) => lane.date))) {
      transitions.set(
        date,
        transitionBands(deriveScheduleTicks({ date, timezone: displayTimezone, pixelsPerHour })),
      );
    }
    return transitions;
  }, [displayTimezone, lanes, pixelsPerHour]);
  const gridHeight = 24 * pixelsPerHour;

  return (
    <div className="relative flex" style={{ height: gridHeight }}>
      <div
        // No rule down the gutter: the labels sit on `bg-surface` with real padding, which reads as
        // a gutter without drawing a line through the middle of the schedule.
        className="bg-surface sticky left-0 z-[50] shrink-0"
        style={{ width: gutterWidth }}
      >
        {ticks
          .filter((tick) => tick.kind === 'major')
          .map((tick) => (
            <span
              key={tick.wallMinutes}
              // Keep hour labels on one line so the compact gutter reserves a stable inset.
              className={`text-on-surface-variant text-label-large absolute whitespace-nowrap tabular-nums ${tickLabelTranslation(tick.wallMinutes)} ${labelStyle === 'hour' ? 'right-1' : 'right-2'}`}
              data-schedule-label={tick.wallMinutes}
              style={{ top: tickTop(tick.wallMinutes, pixelsPerHour) }}
            >
              {tick.label}
            </span>
          ))}
      </div>

      <div
        className="relative shrink-0"
        data-schedule-lane-region=""
        style={{ width: contentWidth, height: gridHeight }}
      >
        {ticks.map((tick) => (
          <div
            key={tick.wallMinutes}
            aria-hidden="true"
            // Only hour (major) ticks draw a visible rule, softened so the grid reads as a
            // quiet scaffold rather than harsh banding. Half-hour (minor) ticks keep their
            // positioned element and data attributes (geometry + e2e hooks) but no line.
            className={
              tick.kind === 'major'
                ? 'border-outline-variant/30 pointer-events-none absolute inset-x-0 border-t'
                : 'pointer-events-none absolute inset-x-0'
            }
            data-hour-line={tick.wallMinutes % 60 === 0 ? tick.wallMinutes / 60 : undefined}
            data-schedule-tick={tick.kind}
            data-schedule-tick-minutes={tick.wallMinutes}
            style={{ top: tickTop(tick.wallMinutes, pixelsPerHour) }}
          />
        ))}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 flex"
          data-schedule-transition-layer=""
        >
          {lanes.map((lane) => (
            <div
              key={lane.id}
              className="relative shrink-0"
              style={{ width: laneWidth, height: gridHeight }}
            >
              {(transitionsByDate.get(lane.date) ?? []).map((band) => (
                <span
                  key={`${String(band.startWallMinutes)}:${band.transition}`}
                  // The dashed edge is kept deliberately: it marks a wall-clock anomaly, which is
                  // meaning, not decoration — unlike the structural rules removed elsewhere.
                  className="text-on-surface-variant bg-surface-container-high/50 border-outline-variant text-label-medium absolute inset-x-1 overflow-hidden border-y border-dashed px-1"
                  data-schedule-transition={band.transition}
                  data-schedule-transition-lane={lane.id}
                  style={{
                    top: tickTop(band.startWallMinutes, pixelsPerHour),
                    height: tickTop(band.endWallMinutes - band.startWallMinutes, pixelsPerHour),
                  }}
                >
                  {transitionLabel(band)}
                </span>
              ))}
            </div>
          ))}
        </div>
        <SchedulingNowContext value={now}>{children}</SchedulingNowContext>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-5 flex"
          data-schedule-current-layer=""
        >
          {lanes.map((lane) => (
            <div
              key={lane.id}
              className="relative shrink-0"
              style={{ width: laneWidth, height: gridHeight }}
            >
              {currentPosition?.date === lane.date ? (
                <span
                  className={`${CRITICAL_PAINT.line} absolute inset-x-0 h-0.5`}
                  data-current-time-line={lane.id}
                  style={{ top: tickTop(currentPosition.wallMinutes, pixelsPerHour) }}
                />
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
