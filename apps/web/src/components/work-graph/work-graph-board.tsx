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
import { cameraInto, itemAt, type Viewport, zoomAt } from './work-graph-camera';
import { highlightFor } from './work-graph-highlight';
import { type GraphLookups, WorkGraphLabels } from './work-graph-labels';
import type { ScreenRect } from './work-graph-lines';
import type { WorkGraphModel } from './work-graph-model';
import { type GraphColors, paintWorkGraph, readGraphColors } from './work-graph-paint';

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

const PAN_STEP = 80;

const PAN_KEYS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [PAN_STEP, 0],
  ArrowRight: [-PAN_STEP, 0],
  ArrowUp: [0, PAN_STEP],
  ArrowDown: [0, -PAN_STEP],
};

const ZOOM_KEYS: Readonly<Record<string, number>> = { '+': 1.25, '=': 1.25, '-': 0.8 };

/** Pan with the arrow keys, zoom with plus and minus, and let go of the selection with Escape. */
function useBoardKeys({
  camera,
  view,
  onSelect,
}: Pick<WorkGraphBoardProps, 'camera' | 'view' | 'onSelect'>): (
  event: KeyboardEvent<HTMLElement>,
) => void {
  return (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const pan = PAN_KEYS[event.key];
    const zoom = ZOOM_KEYS[event.key];
    if (pan !== undefined) {
      camera.jump((now) => ({ ...now, x: now.x + pan[0], y: now.y + pan[1] }));
    } else if (zoom !== undefined) {
      const middle = { x: view.width / 2, y: view.height / 2 };
      camera.jump((now) => zoomAt(now, middle, zoom));
    } else if (event.key === 'Escape') {
      onSelect(null);
    } else {
      return;
    }
    event.preventDefault();
  };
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
}: WorkGraphBoardProps): JSX.Element {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const colors = useGraphColors(host);
  const { place, moving } = useSettlingMap(map);
  const highlight = useMemo(() => highlightFor(model, map, selectedId), [map, model, selectedId]);
  const now = camera.camera;

  const taps = useMemo(
    () => ({
      onTap: (at: Readonly<Record<'x' | 'y', number>>) => {
        onSelect(itemAt(map, now, at)?.id ?? null);
      },
      onDoubleTap: (at: Readonly<Record<'x' | 'y', number>>) => {
        const item = itemAt(map, now, at);
        if (item) camera.glide(cameraInto(item, view));
      },
    }),
    [camera, map, now, onSelect, view],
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
    const { width, height } = view;
    const frame = { model, map, camera: now, highlight, selectedId, width, height, moving };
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
        place={place}
        highlight={highlight}
        selectedId={selectedId}
        lookups={lookups}
        onSelect={(id) => {
          onSelect(id);
          const item = map.items.get(id);
          if (item) camera.glide(cameraInto(item, view));
        }}
      />
    </section>
  );
}
