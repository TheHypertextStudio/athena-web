'use client';

/** The zoomable graph itself: a canvas for boxes and lines, words on top, and the gestures. */
import type { MapItem, WorkGraphMap } from '@docket/work/work-graph-map';
import {
  type JSX,
  type KeyboardEvent,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import type { GraphCamera } from './use-graph-camera';
import { useGraphGestures } from './use-graph-gestures';
import { useSettlingMap } from './use-settling-map';
import { itemAt, type Viewport } from '@docket/work-graph/camera';
import { highlightFor } from '@docket/work-graph/highlight';
import { type GraphLookups, WorkGraphLabels } from './work-graph-labels';
import type { ScreenRect } from '@docket/work-graph/lines';
import { keyMove } from '@docket/work-graph/gestures';
import type { WorkGraphModel } from '@docket/work-graph/model';
import { type GraphColors, paintWorkGraph, readGraphColors } from '@docket/work-graph/paint';

/** Props for {@link WorkGraphBoard}. */
export interface WorkGraphBoardProps {
  /** What the graph is of, read out by a screen reader. */
  readonly label: string;
  readonly model: WorkGraphModel;
  readonly map: WorkGraphMap;
  readonly camera: GraphCamera;
  readonly view: Viewport;
  readonly selectedId: string | null;
  readonly lookups: GraphLookups;
  readonly onSelect: (id: string | null) => void;
  /** Called with a Task named at the edge, to select it and go to it. */
  readonly onJump: (id: string) => void;
}

/** Draw one graph and respond to touch, pointer and keyboard. */
export function WorkGraphBoard({
  label,
  model,
  map,
  camera,
  view,
  selectedId,
  lookups,
  onSelect,
  onJump,
}: WorkGraphBoardProps): JSX.Element {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const colors = useGraphColors(host);
  const { place, moving } = useSettlingMap(map);
  const highlight = useMemo(() => highlightFor(model, map, selectedId), [map, model, selectedId]);
  const now = camera.camera;

  // The graph may already be moving when a second tap lands, so that one is for the same item.
  const tapped = useRef<string | null>(null);
  const taps = useMemo(
    () => ({
      onTap: (at: Readonly<Record<'x' | 'y', number>>) => {
        tapped.current = itemAt(map, now, at)?.id ?? null;
        onSelect(tapped.current);
      },
      onDoubleTap: () => {
        onSelect(tapped.current);
      },
    }),
    [map, now, onSelect],
  );
  const gestures = useGraphGestures(host, camera.jump, taps);
  const onKeyDown = useBoardKeys({ camera, view, onSelect });

  const onScreenPlace = useCallback(
    (item: MapItem): ScreenRect => {
      const rect = place(item);
      return {
        x: rect.x * now.zoom + now.x,
        y: rect.y * now.zoom + now.y,
        width: rect.width * now.zoom,
        height: rect.height * now.zoom,
      };
    },
    [now, place],
  );
  useLayoutEffect(() => {
    if (canvas.current === null || colors === null) return;
    const { width, height, insets } = view;
    const frame = { model, map, camera: now, highlight, selectedId, width, height, insets, moving };
    paintWorkGraph(canvas.current, { ...frame, place: onScreenPlace }, colors);
  }, [colors, highlight, map, model, moving, now, onScreenPlace, selectedId, view]);

  return (
    <section
      ref={setHost}
      aria-label={label}
      data-testid="work-graph"
      className="absolute inset-0 cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing"
      onKeyDown={onKeyDown}
      onPointerDown={gestures.onPointerDown}
      onPointerMove={gestures.onPointerMove}
      onPointerUp={gestures.onPointerUp}
      onPointerCancel={gestures.onPointerCancel}
    >
      <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 size-full" />
      <WorkGraphLabels
        model={model}
        map={map}
        camera={now}
        width={view.width}
        height={view.height}
        insets={view.insets}
        place={place}
        highlight={highlight}
        selectedId={selectedId}
        lookups={lookups}
        onSelect={onSelect}
        onJump={onJump}
      />
    </section>
  );
}

/** Read the theme's colours again whenever the theme changes. */
function useGraphColors(host: HTMLElement | null): GraphColors | null {
  const [colors, setColors] = useState<GraphColors | null>(null);
  useLayoutEffect(() => {
    if (host === null) return undefined;
    const read = (): void => {
      setColors(readGraphColors(host));
    };
    read();
    const watcher = new MutationObserver(read);
    watcher.observe(document.documentElement, { attributes: true });
    const system = matchMedia('(prefers-color-scheme: dark)');
    system.addEventListener('change', read);
    return () => {
      watcher.disconnect();
      system.removeEventListener('change', read);
    };
  }, [host]);
  return colors;
}

/** Pan with the arrow keys, zoom with plus and minus, and let go of the selection with Escape. */
function useBoardKeys({
  camera,
  view,
  onSelect,
}: Pick<WorkGraphBoardProps, 'camera' | 'view' | 'onSelect'>): (
  event: KeyboardEvent<HTMLElement>,
) => void {
  return (event) => {
    const move = keyMove(event, view);
    if (move !== null) camera.jump(move);
    else if (event.key === 'Escape') onSelect(null);
    else return;
    event.preventDefault();
  };
}
