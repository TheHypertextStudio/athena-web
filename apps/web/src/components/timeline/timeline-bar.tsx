'use client';

/**
 * `timeline` — one plotted bar: the row's span, its contents, and its drag affordances.
 *
 * @remarks
 * The bar is the timeline's primary object, so it carries real information rather than being a
 * plain coloured pill: the row's name sits *inside* it, a completion fill reads behind that name,
 * checkpoint markers ride along it, and its tone encodes the row's semantic state. All of that is
 * legible without consulting a legend.
 *
 * Geometry comes entirely from `timeline-geometry.ts`, and the three tokens stay separate here:
 * the bar is drawn at a constant {@link BAR_HEIGHT} and centered in whatever row track the active
 * density produced, while the pointer target is grown independently of both. The invisible edge
 * handles straddle each boundary so they remain grabbable even on a bar narrower than the handles
 * themselves.
 *
 * A row carrying only one date is an *anchor*, not a duration, and renders as a diamond at that
 * instant — the previous lens stretched it into a 2%-wide stub that was indistinguishable from a
 * rendering bug.
 *
 * The bar has **no outline**: separation from the plot area is tonal (see `timeline-tint.ts`).
 * While it is being dragged it drops to half opacity, because the object the pointer is actually
 * carrying is the preview card, and two solid copies of one row read as two rows.
 */
import { cn } from '@docket/ui';
import { Badge, CRITICAL_PAINT } from '@docket/ui/primitives';
import type { CSSProperties, JSX, PointerEvent as ReactPointerEvent } from 'react';

import { CURSOR_DRAGGABLE } from '@/lib/actions/cursor';
import type { ViewDisplayState } from '@/components/views/field-catalog';

import type { DragMode } from './use-timeline-drag';
import {
  type TimelineBarBadge,
  type TimelineMarker,
  type TimelineSpan,
  type TimelineTint,
  isAnchor,
} from './timeline-catalog';
import { BAR_HEIGHT, EDGE_HANDLE_WIDTH, MARKER_SIZE, barInsetFor } from './timeline-geometry';
import {
  BAR_SURFACE_CLASS,
  PROGRESS_FILL_CLASS,
  TINT_ANCHOR_BORDER_CLASS,
  TINT_DOT_CLASS,
} from './timeline-tint';
import { type TimeWindow, pct } from './time-scale';

/** The narrowest a bar is drawn, in pixels, so a one-day span stays visible and grabbable. */
const MIN_BAR_PX = 8;

/** Props for {@link TimelineBar}. */
export interface TimelineBarProps {
  /** The row's stable id. */
  id: string;
  /** The row's display name, rendered inside the bar. */
  label: string;
  /** The span to draw — the live drag preview while a drag is in progress. */
  span: TimelineSpan;
  /** The row's semantic tone. */
  tint: TimelineTint;
  /** Completion in 0–1, or `null` when the row has no measurable progress. */
  progress: number | null;
  /** Optional compact status badges drawn at the bar's trailing edge. */
  badges?: readonly TimelineBarBadge[] | undefined;
  /** The row's dated checkpoints. */
  markers: readonly TimelineMarker[];
  /** The viewport the bar positions against. */
  window: TimeWindow;
  /** The active presentation toggles (drive geometry and which contents are drawn). */
  display: ViewDisplayState;
  /** An accessible description of the bar (name, status, span, tone). */
  description: string;
  /** Whether this bar currently violates a dependency constraint. */
  violated: boolean;
  /** Whether this bar is the one being dragged. */
  dragging: boolean;
  /** Whether the row may be rescheduled at all (drives the cursor affordance). */
  schedulable: boolean;
  /** Open a drag from a pointer-down on the body or an edge handle. */
  onDragStart: (event: ReactPointerEvent<HTMLElement>, mode: DragMode) => void;
  /** Activate the row (open its detail) — a click that was not a drag. */
  onActivate: () => void;
}

/**
 * Render one positioned bar with its progress fill, markers, and drag handles.
 *
 * Below @2xl the bar is drawn bare, because the label column is the one place a narrow timeline
 * names a row; repeating the name inside a short bar only cut it to a word.
 *
 * @param props - The {@link TimelineBarProps}.
 * @returns the rendered bar.
 */
export default function TimelineBar({
  id,
  label,
  span,
  tint,
  progress,
  badges = [],
  markers,
  window,
  display,
  description,
  violated,
  dragging,
  schedulable,
  onDragStart,
  onActivate,
}: TimelineBarProps): JSX.Element {
  const left = pct(span.start, window);
  const right = pct(span.end, window);
  const anchor = isAnchor(span);
  const inset = barInsetFor(display);

  // A stable, per-entity transition name so a row morphs between lenses instead of hard-swapping.
  const style: CSSProperties = {
    left: `${left}%`,
    top: `${inset}px`,
    height: `${BAR_HEIGHT}px`,
    viewTransitionName: `entity-${id}`,
  };

  if (anchor) {
    return (
      <button
        type="button"
        aria-label={description}
        title={description}
        onPointerDown={(event) => {
          onDragStart(event, 'move');
        }}
        onClick={onActivate}
        className={cn(
          'focus-visible:ring-ring absolute z-[1] flex -translate-x-1/2 items-center justify-center rounded-[3px] border-2 transition-opacity focus-visible:ring-2 focus-visible:outline-none',
          // Same tonal step as the bar body (see `BAR_SURFACE_CLASS`) — an anchor is a bar with a
          // zero-width span, not a different kind of object.
          'bg-surface-container-high',
          schedulable && CURSOR_DRAGGABLE,
          TINT_ANCHOR_BORDER_CLASS[tint],
          violated && ['ring-2', CRITICAL_PAINT.ring],
          dragging && 'opacity-40',
        )}
        style={{
          ...style,
          height: `${MARKER_SIZE * 1.6}px`,
          width: `${MARKER_SIZE * 1.6}px`,
          top: `${inset + (BAR_HEIGHT - MARKER_SIZE * 1.6) / 2}px`,
          rotate: '45deg',
        }}
      />
    );
  }

  return (
    <div className="absolute" style={{ ...style, width: `max(${right - left}%, ${MIN_BAR_PX}px)` }}>
      <button
        type="button"
        aria-label={description}
        title={description}
        onPointerDown={(event) => {
          onDragStart(event, 'move');
        }}
        onClick={onActivate}
        className={cn(
          'focus-visible:ring-ring text-label-large group hover:bg-surface-container-highest relative flex h-full w-full min-w-0 items-center gap-2 overflow-hidden rounded-md px-2.5 text-left transition-colors focus-visible:z-10 focus-visible:ring-2 focus-visible:outline-none',
          BAR_SURFACE_CLASS,
          schedulable && CURSOR_DRAGGABLE,
          violated && `${CRITICAL_PAINT.ring} ring-1`,
          dragging && 'opacity-40',
        )}
      >
        <TimelineBarFill show={display.progress} progress={progress} />
        <TimelineBarContents label={label} tint={tint} badges={badges} />
      </button>

      {schedulable ? <TimelineResizeHandles onDragStart={onDragStart} /> : null}

      {display.markers ? (
        <TimelineBarMarkers markers={markers} left={left} right={right} window={window} />
      ) : null}
    </div>
  );
}

interface TimelineBarFillProps {
  readonly show: boolean;
  readonly progress: number | null;
}

/** Completion fill rendered behind a bar's label. */
function TimelineBarFill({ show, progress }: TimelineBarFillProps): JSX.Element | null {
  if (!show || progress === null) return null;
  return (
    <span
      aria-hidden="true"
      className={cn('absolute inset-y-0 left-0', PROGRESS_FILL_CLASS)}
      style={{ width: `${Math.round(progress * 100)}%` }}
    />
  );
}

interface TimelineBarContentsProps {
  readonly label: string;
  readonly tint: TimelineTint;
  readonly badges: readonly TimelineBarBadge[];
}

/**
 * The status dot, name, and badges inside a bar on a wide timeline.
 *
 * Badges come first on a short bar, because the label column already names the row. The name joins
 * them once there is room for both. A badge that doesn't fit wraps onto a second line, which the
 * fixed height hides, so a badge is shown whole or not at all.
 */
function TimelineBarContents({ label, tint, badges }: TimelineBarContentsProps): JSX.Element {
  const dot = (
    <span
      aria-hidden="true"
      className={cn('relative size-2 shrink-0 rounded-full', TINT_DOT_CLASS[tint])}
    />
  );
  if (badges.length === 0) {
    return (
      <span className="relative hidden min-w-0 items-center gap-2 @2xl:flex">
        {dot}
        <span className="truncate">{label}</span>
      </span>
    );
  }
  return (
    <span className="relative hidden min-w-0 flex-1 @2xl:block">
      <span className="@container/bar flex items-center gap-2">
        {dot}
        <span className="hidden min-w-0 flex-1 truncate @3xs/bar:inline">{label}</span>
        <span className="ml-auto hidden h-5 flex-wrap justify-end gap-1 overflow-hidden @[5.5rem]/bar:flex">
          {badges.map((badge) => (
            <Badge
              key={badge.id}
              variant={badge.tone === 'critical' ? 'destructive' : 'secondary'}
              className="h-5 px-1.5 py-0"
            >
              {badge.label}
            </Badge>
          ))}
        </span>
      </span>
    </span>
  );
}

interface TimelineResizeHandlesProps {
  readonly onDragStart: (event: ReactPointerEvent<HTMLElement>, mode: DragMode) => void;
}

/** Invisible resize handles straddling each boundary of a schedulable bar. */
function TimelineResizeHandles({ onDragStart }: TimelineResizeHandlesProps): JSX.Element {
  return (
    <>
      <span
        role="presentation"
        onPointerDown={(event) => {
          onDragStart(event, 'resize-start');
        }}
        className="absolute inset-y-0 z-[2] cursor-ew-resize"
        style={{ left: `${-EDGE_HANDLE_WIDTH / 2}px`, width: `${EDGE_HANDLE_WIDTH}px` }}
      />
      <span
        role="presentation"
        onPointerDown={(event) => {
          onDragStart(event, 'resize-end');
        }}
        className="absolute inset-y-0 z-[2] cursor-ew-resize"
        style={{ right: `${-EDGE_HANDLE_WIDTH / 2}px`, width: `${EDGE_HANDLE_WIDTH}px` }}
      />
    </>
  );
}

interface TimelineBarMarkersProps {
  readonly markers: readonly TimelineMarker[];
  readonly left: number;
  readonly right: number;
  readonly window: TimeWindow;
}

/** Checkpoint diamonds straddling a bar's baseline so the bar label stays legible. */
function TimelineBarMarkers({
  markers,
  left,
  right,
  window,
}: TimelineBarMarkersProps): JSX.Element {
  return (
    <>
      {markers.map((marker) => {
        const at = pct(marker.at, window);
        if (at < left || at > right) return null;
        const within = right > left ? ((at - left) / (right - left)) * 100 : 0;
        return (
          <span
            key={marker.id}
            aria-hidden="true"
            title={marker.name}
            className="ring-on-surface/30 bg-surface pointer-events-none absolute top-full z-[3] -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] ring-1"
            style={{
              left: `${within}%`,
              width: `${MARKER_SIZE}px`,
              height: `${MARKER_SIZE}px`,
            }}
          />
        );
      })}
    </>
  );
}
