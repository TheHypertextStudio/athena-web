/**
 * Keeps a box close around what it holds once the zoom is past the room its name needs.
 *
 * @remarks
 * A header is tall in the layout so that a name can wrap when the map is far away. Closer in, that
 * room would show as a gap, so the top edge of the box is drawn lower. Nothing inside moves.
 */
import { headerPixels } from '@docket/work/work-graph-header';
import type { MapItem, WorkGraphMap } from '@docket/work/work-graph-map';

/** The layout height of a group's header in graph units, which `work-graph-map.ts` places contents under. */
export const GROUP_HEADER = { compact: 100, roomy: 440 } as const;

/** The most of a group's header ever drawn, in screen pixels. */
export const GROUP_KEPT = 84;

/**
 * How many pixels to take off the top of a box at a zoom.
 *
 * @param map - The map the box belongs to.
 * @param item - A group, a container or a task. Tasks are never trimmed.
 * @param zoom - Screen pixels for each graph unit.
 */
export function headerTrim(map: WorkGraphMap, item: MapItem, zoom: number): number {
  if (item.level === 'task') return 0;
  const container = Math.max(0, map.containerHeader * zoom - headerPixels(map, zoom));
  if (item.level !== 'group') return container;
  // A group starts above its containers' headers, so it follows their trimmed edge down.
  const group = map.compact ? GROUP_HEADER.compact : GROUP_HEADER.roomy;
  return Math.max(0, group * zoom - GROUP_KEPT) + container;
}

/** A box on screen with its top edge brought down to what it holds. */
export function hugged<T extends { readonly y: number; readonly height: number }>(
  rect: T,
  map: WorkGraphMap,
  item: MapItem,
  zoom: number,
): T {
  // An empty box still keeps an edge below its words.
  const trim = Math.min(headerTrim(map, item, zoom), rect.height * 0.9);
  return trim === 0 ? rect : { ...rect, y: rect.y + trim, height: rect.height - trim };
}
