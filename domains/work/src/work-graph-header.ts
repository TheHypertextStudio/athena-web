/** How tall a container's header is, so its name and count are read whole. */
import type { WorkGraphMap } from './work-graph-map';

/** The width of one character of a name, in screen pixels. */
const CHARACTER = 7.4;
/** The height of one line of a label, in screen pixels. */
const NAME_LINE = 20;
/** The space above and below a header's words, and the progress bar under them. */
const HEADER_EDGES = 24;
/** The space at each side of a name, together. */
const NAME_SIDES = 24;
const MOST_NAME_LINES = 4;
/** The tallest a header is laid out, in the graph's units. */
const TALLEST_HEADER = 580;
/** A header is measured a little below the zoom it is read at, so rounding never cuts a name. */
const MEASURE_SHORT = 0.95;

const measured = new WeakMap<WorkGraphMap, { zoom: number; pixels: number }>();

/**
 * How many screen pixels a header needs at a zoom: every line of the name that wraps the most, and
 * the count and progress bar below it. The answer for the last zoom is kept, as every box asks in every frame.
 */
export function headerPixels(map: WorkGraphMap, zoom: number): number {
  const known = measured.get(map);
  if (known?.zoom === zoom) return known.pixels;
  let lines = 1;
  for (const [id, length] of map.nameLengths) {
    const room = (map.items.get(id)?.width ?? 0) * zoom - NAME_SIDES;
    const needed = Math.ceil((length * CHARACTER) / Math.max(1, room));
    lines = Math.max(lines, Math.min(MOST_NAME_LINES, needed));
  }
  const pixels = HEADER_EDGES + NAME_LINE * (lines + 1);
  measured.set(map, { zoom, pixels });
  return pixels;
}

/** The header, in the graph's units, that holds the longest name at the zoom a layout is read at. */
export function headerFor(map: WorkGraphMap, readAt: number): number {
  const zoom = readAt * MEASURE_SHORT;
  return Math.min(TALLEST_HEADER, Math.ceil(headerPixels(map, zoom) / zoom));
}
