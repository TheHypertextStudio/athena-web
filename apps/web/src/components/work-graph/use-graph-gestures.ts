'use client';

/** Connects a graph's element to the gestures in `@docket/work-graph/gestures`. */
import { type GraphTaps, GestureTracker, wheelCamera } from '@docket/work-graph/gestures';
import { type PointerEvent, useEffect, useMemo, useRef } from 'react';

import type { GraphCamera } from './use-graph-camera';

/** Handlers to spread on the graph's element. */
export interface GraphGestures {
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
}

/** Pan and zoom with a wheel or trackpad. React's own wheel handler cannot stop the page scrolling. */
function useWheel(host: HTMLElement | null, jump: GraphCamera['jump']): void {
  useEffect(() => {
    if (host === null) return undefined;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      jump((camera) => wheelCamera(camera, event, host));
    };
    host.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      host.removeEventListener('wheel', onWheel);
    };
  }, [host, jump]);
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
  const tracker = useRef<GestureTracker | null>(null);
  useWheel(host, jump);
  return useMemo(() => {
    const following = (): GestureTracker => (tracker.current ??= new GestureTracker());
    return {
      onPointerDown: (event) => {
        following().down(event);
      },
      onPointerMove: (event) => {
        following().move(event, jump);
      },
      onPointerUp: (event) => {
        following().up(event, taps);
      },
      onPointerCancel: (event) => {
        following().cancel(event);
      },
    };
  }, [jump, taps]);
}
