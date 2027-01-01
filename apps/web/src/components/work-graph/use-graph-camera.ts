'use client';

/** The camera as React state, with moves that glide unless the person prefers reduced motion. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { prefersReducedMotion } from '@/lib/motion';

import { type Camera, cameraBetween, type Viewport } from '@docket/work-graph/camera';
import { animateFor, easeCamera, GLIDE_MS } from '@docket/work-graph/motion';

/** A camera and the two ways to move it. */
export interface GraphCamera {
  readonly camera: Camera;
  /** Move at once, for a drag, a pinch or a wheel. */
  readonly jump: (next: (camera: Camera) => Camera) => void;
  /** Travel there, for a button or a double-click. */
  readonly glide: (to: Camera) => void;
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
        move(cameraBetween(from, to, easeCamera(progress), size.current));
      });
    },
    [move],
  );
  return useMemo(() => ({ camera, jump, glide }), [camera, glide, jump]);
}
