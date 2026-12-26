'use client';

/** Drag, pinch, wheel, tap and double-tap on the graph, for a mouse, a trackpad, a pen or fingers. */
import type { GraphPoint } from '@docket/work/work-graph-arrange';
import { type PointerEvent, useEffect, useMemo, useRef } from 'react';

import type { GraphCamera } from './use-graph-camera';
import { zoomAt } from './work-graph-camera';

/** What a tap does. The point is in screen pixels from the graph's top left. */
export interface GraphTaps {
  readonly onTap: (at: GraphPoint) => void;
  readonly onDoubleTap: (at: GraphPoint) => void;
}

/** Handlers to spread on the graph's element. */
export interface GraphGestures {
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
}

/** A press that travels further than this is a drag. */
const TAP_SLOP = 5;
const DOUBLE_TAP_MS = 340;
const DOUBLE_TAP_SLOP = 24;

interface GestureState {
  readonly points: Map<number, GraphPoint>;
  travelled: number;
  pinch: { readonly distance: number; readonly middle: GraphPoint } | null;
  lastTap: { readonly time: number; readonly at: GraphPoint } | null;
}

const distance = (a: GraphPoint, b: GraphPoint) => Math.hypot(a.x - b.x, a.y - b.y);

function pointIn(element: Element, event: Pick<MouseEvent, 'clientX' | 'clientY'>): GraphPoint {
  const box = element.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

/** Pan and zoom with a wheel or trackpad. React's own wheel handler cannot stop the page scrolling. */
function useWheel(host: HTMLElement | null, jump: GraphCamera['jump']): void {
  useEffect(() => {
    if (host === null) return undefined;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const at = pointIn(host, event);
        // A mouse wheel moves in large steps and a trackpad pinch in small ones.
        const speed = Math.abs(event.deltaY) > 40 ? 0.003 : 0.011;
        jump((camera) => zoomAt(camera, at, Math.exp(-event.deltaY * speed)));
        return;
      }
      jump((camera) => ({
        ...camera,
        x: camera.x - event.deltaX,
        y: camera.y - event.deltaY,
      }));
    };
    host.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      host.removeEventListener('wheel', onWheel);
    };
  }, [host, jump]);
}

/** Drag with one pointer, or drag and zoom with two. */
function trackMove(state: GestureState, id: number, to: GraphPoint, jump: GraphCamera['jump']) {
  const from = state.points.get(id);
  if (from === undefined) return;
  state.points.set(id, to);
  if (state.points.size === 1) {
    state.travelled += distance(from, to);
    if (state.travelled <= TAP_SLOP) return;
    jump((camera) => ({ ...camera, x: camera.x + to.x - from.x, y: camera.y + to.y - from.y }));
    return;
  }
  const [a, b] = [...state.points.values()];
  if (a === undefined || b === undefined) return;
  const pinch = {
    distance: Math.max(1, distance(a, b)),
    middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
  };
  const last = state.pinch;
  state.pinch = pinch;
  if (last === null) return;
  jump((camera) =>
    zoomAt(
      {
        ...camera,
        x: camera.x + pinch.middle.x - last.middle.x,
        y: camera.y + pinch.middle.y - last.middle.y,
      },
      pinch.middle,
      pinch.distance / last.distance,
    ),
  );
}

function endPress(state: GestureState, at: GraphPoint, taps: GraphTaps): void {
  if (state.travelled > TAP_SLOP) return;
  const now = performance.now();
  const last = state.lastTap;
  if (last && now - last.time < DOUBLE_TAP_MS && distance(last.at, at) < DOUBLE_TAP_SLOP) {
    state.lastTap = null;
    taps.onDoubleTap(at);
    return;
  }
  state.lastTap = { time: now, at };
  taps.onTap(at);
}

/**
 * Connect gestures on an element to the camera.
 *
 * @param host - The element that receives the wheel.
 * @param jump - Moves the camera at once.
 * @param taps - What taps do.
 * @returns the pointer handlers for the same element.
 */
export function useGraphGestures(
  host: HTMLElement | null,
  jump: GraphCamera['jump'],
  taps: GraphTaps,
): GraphGestures {
  const state = useRef<GestureState>({
    points: new Map(),
    travelled: 0,
    pinch: null,
    lastTap: null,
  });
  useWheel(host, jump);
  return useMemo(() => {
    const release = (event: PointerEvent<HTMLElement>): boolean => {
      state.current.pinch = null;
      return state.current.points.delete(event.pointerId);
    };
    return {
      onPointerDown: (event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const { points } = state.current;
        points.set(event.pointerId, pointIn(event.currentTarget, event));
        state.current.travelled = points.size === 1 ? 0 : Infinity;
        state.current.pinch = null;
      },
      onPointerMove: (event) => {
        trackMove(state.current, event.pointerId, pointIn(event.currentTarget, event), jump);
      },
      onPointerUp: (event) => {
        if (release(event)) endPress(state.current, pointIn(event.currentTarget, event), taps);
      },
      onPointerCancel: release,
    };
  }, [jump, taps]);
}
