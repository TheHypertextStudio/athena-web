'use client';

/**
 * Plot-track row helper extracted from {@link TimelineCanvas} so each row stays within the
 * canvas's complexity and line-count budgets.
 */
import { cn } from '@docket/ui';
import type { JSX, PointerEvent as ReactPointerEvent } from 'react';

import type { ViewDisplayState } from '@/components/views/field-catalog';

import type { Violation } from './cascade';
import TimelineBar from './timeline-bar';
import type { TimelineCatalog, TimelineSpan } from './timeline-catalog';
import { edgeKey } from './timeline-edges';
import type { RowTrack } from './timeline-layout';
import type { DragMode, useTimelineDrag } from './use-timeline-drag';
import type { TimelineViewport } from './use-timeline-viewport';

interface UnscheduledTrackRenderProps {
  readonly display: ViewDisplayState;
  readonly schedulable: boolean;
  readonly noun: string;
  readonly label: string;
  readonly emptyLabel: string | undefined;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onActivate: () => void;
}

/** Props for rendering one plot-area track row. */
export interface RenderPlotTrackInput<T> {
  readonly track: RowTrack<T>;
  readonly catalog: TimelineCatalog<T>;
  readonly display: ViewDisplayState;
  readonly window: TimelineViewport['window'];
  readonly noun: string;
  readonly canSchedule: boolean;
  readonly allEdges: readonly Violation[];
  readonly violationKeys: ReadonlySet<string>;
  readonly drag: ReturnType<typeof useTimelineDrag>['drag'];
  readonly hoveredId: string | null;
  readonly onHover: (id: string | null) => void;
  readonly onLanePointerDown: (
    event: ReactPointerEvent<HTMLElement>,
    id: string,
    schedulable: boolean,
  ) => void;
  readonly onStartDrag: (
    event: ReactPointerEvent<HTMLElement>,
    id: string,
    mode: DragMode,
    span: TimelineSpan,
  ) => void;
  readonly onActivate: (id: string) => void;
  readonly describe: (catalog: TimelineCatalog<T>, row: T, span: TimelineSpan) => string;
  readonly renderUnscheduled: (props: UnscheduledTrackRenderProps) => JSX.Element;
}

function resolvePlotTrackState<T>(input: RenderPlotTrackInput<T>) {
  const { track, catalog, canSchedule, allEdges, violationKeys, drag } = input;
  const violated = allEdges.some(
    (edge) =>
      edge.blockedId === track.id && violationKeys.has(edgeKey(edge.blockerId, edge.blockedId)),
  );
  const isDragged = drag?.id === track.id;
  return {
    violated,
    live: isDragged ? drag.span : track.span,
    dragging: isDragged && drag.moved,
    schedulable: canSchedule && (catalog.schedulable?.(track.row) ?? true),
    dimmed: catalog.dimmed?.(track.row) ?? false,
  };
}

/** Render one plotted bar or empty lane row inside the timeline canvas. */
export function renderPlotTrack<T>(input: RenderPlotTrackInput<T>): JSX.Element {
  const { track, catalog, display, window, noun, hoveredId, onHover, onActivate } = input;
  const { violated, live, dragging, schedulable, dimmed } = resolvePlotTrackState(input);
  return (
    <div
      key={`row-${track.id}`}
      data-timeline-track="row"
      data-dimmed={dimmed ? 'true' : undefined}
      className={cn(
        'absolute inset-x-0 transition-opacity',
        hoveredId === track.id && 'bg-surface-container/40',
        dimmed && 'opacity-35',
      )}
      style={{ top: track.top, height: track.height }}
      onMouseEnter={() => {
        onHover(track.id);
      }}
      onMouseLeave={() => {
        onHover(null);
      }}
    >
      {live === null ? (
        input.renderUnscheduled({
          display,
          schedulable,
          noun,
          label: catalog.label(track.row),
          emptyLabel: catalog.emptyLaneLabel?.(track.row),
          onPointerDown: (event) => {
            input.onLanePointerDown(event, track.id, schedulable);
          },
          onActivate: () => {
            onActivate(track.id);
          },
        })
      ) : (
        <TimelineBar
          id={track.id}
          label={catalog.label(track.row)}
          span={live}
          tint={catalog.tint(track.row)}
          progress={catalog.progress(track.row)}
          badges={catalog.badges?.(track.row)}
          markers={catalog.markers(track.row)}
          window={window}
          display={display}
          description={input.describe(catalog, track.row, live)}
          violated={violated}
          dragging={dragging}
          schedulable={schedulable}
          onDragStart={(event, mode) => {
            if (schedulable && track.span) input.onStartDrag(event, track.id, mode, track.span);
          }}
          onActivate={() => {
            onActivate(track.id);
          }}
        />
      )}
    </div>
  );
}
