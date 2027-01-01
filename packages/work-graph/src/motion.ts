/** How the graph moves: the camera's glide, and items sliding to new places. */
import type { MapItem, WorkGraphMap } from '@docket/work/work-graph-map';

import { mix } from './camera';
import type { ScreenRect } from './lines';

/** How long the camera takes to travel, in milliseconds. */
export const GLIDE_MS = 440;
/** How long items take to settle, in milliseconds. */
export const SLIDE_MS = 480;

/** Start and stop gently, for the camera. */
export const easeCamera = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** Start fast and settle, for items. */
export const easeSlide = (t: number): number => 1 - (1 - t) ** 3;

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

/** Where an item is on its way from an earlier layout to its own. */
export function placeBetween(
  from: WorkGraphMap['items'],
  item: MapItem,
  progress: number,
): ScreenRect {
  const start = from.get(item.id) ?? opening(item);
  return {
    x: mix(start.x, item.x, progress),
    y: mix(start.y, item.y, progress),
    width: mix(start.width, item.width, progress),
    height: mix(start.height, item.height, progress),
  };
}

/** The rectangle of an item that was not there before: it opens out from its own middle. */
const opening = (item: MapItem): ScreenRect => ({
  x: item.x + item.width / 2,
  y: item.y + item.height / 2,
  width: 1,
  height: 1,
});
