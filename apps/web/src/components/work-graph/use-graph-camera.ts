'use client';

/** The camera as React state, with moves that glide unless the person prefers reduced motion. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { prefersReducedMotion } from '@/lib/motion';

import { type Camera, cameraBetween, type Viewport } from './work-graph-camera';

const GLIDE_MS = 440;

/** A camera and the two ways to move it. */
export interface GraphCamera {
  readonly camera: Camera;
  /** Move at once, for a drag, a pinch or a wheel. */
  readonly jump: (next: (camera: Camera) => Camera) => void;
  /** Travel there, for a button or a double-click. */
  readonly glide: (to: Camera) => void;
}

const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * Run a callback every frame for a while.
 *
 * @returns a function that stops it early.
 */
export function animateFor(duration: number, step: (progress: number) => void): () => void {
  const started = performance.now();
  let handle = requestAnimationFrame(function tick(now) {
    const progress = Math.min(1, Math.max(0, now - started) / duration);
    step(progress);
    if (progress < 1) handle = requestAnimationFrame(tick);
  });
  return () => {
    cancelAnimationFrame(handle);
  };
}

/**
 * Hold the camera for one graph.
 *
 * @param view - The space the graph is drawn in.
 */
export function useGraphCamera(view: Viewport): GraphCamera {
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, zoom: 0.2 });
  const current = useRef(camera);
  const stop = useRef<(() => void) | null>(null);
  const size = useRef(view);
  useEffect(() => {
    size.current = view;
  }, [view]);
  useEffect(() => () => stop.current?.(), []);

  const move = useCallback((next: Camera): void => {
    current.current = next;
    setCamera(next);
  }, []);
  const jump = useCallback(
    (next: (camera: Camera) => Camera): void => {
      stop.current?.();
      move(next(current.current));
    },
    [move],
  );
  const glide = useCallback(
    (to: Camera): void => {
      stop.current?.();
      if (prefersReducedMotion()) {
        move(to);
        return;
      }
      const from = current.current;
      stop.current = animateFor(GLIDE_MS, (progress) => {
        move(cameraBetween(from, to, ease(progress), size.current));
      });
    },
    [move],
  );
  return useMemo(() => ({ camera, jump, glide }), [camera, glide, jump]);
}
