/** What stays bright when something is selected: the work it depends on and the work it holds back. */
import type { MapItem, WorkGraphMap } from '@docket/work/work-graph-map';

import { linkedChain, type WorkGraphModel } from './work-graph-model';

/** The items and lines to keep bright. Everything else fades. */
export interface Highlight {
  readonly items: ReadonlySet<string>;
  readonly links: ReadonlySet<string>;
}

/** The Tasks connected to the selected item. */
function relatedTasks(model: WorkGraphModel, selected: MapItem): ReadonlySet<string> {
  if (selected.level === 'task') {
    return new Set([
      selected.id,
      ...linkedChain(selected.id, model.links.before),
      ...linkedChain(selected.id, model.links.after),
    ]);
  }
  const inside = model.boxes.get(selected.id)?.taskIds ?? [];
  return new Set(
    inside.flatMap((id) => [
      id,
      ...(model.links.before.get(id) ?? []),
      ...(model.links.after.get(id) ?? []),
    ]),
  );
}

/**
 * Work out what to keep bright for a selection.
 *
 * @param model - The work being drawn.
 * @param map - Its layout.
 * @param selectedId - The selected item.
 * @returns the bright items and lines, or null when nothing on the graph is selected.
 */
export function highlightFor(
  model: WorkGraphModel,
  map: WorkGraphMap,
  selectedId: string | null,
): Highlight | null {
  const selected = selectedId === null ? undefined : map.items.get(selectedId);
  if (selected === undefined) return null;
  const items = new Set([selected.id, ...relatedTasks(model, selected)]);
  if (selected.level !== 'task') {
    for (const link of map.links) {
      if (link.from === selected.id) items.add(link.to);
      if (link.to === selected.id) items.add(link.from);
    }
  }
  const holders = new Set<string>();
  for (const id of items) {
    let item = map.items.get(id);
    while (item?.parentId != null) {
      holders.add(item.parentId);
      item = map.items.get(item.parentId);
    }
  }
  const bright = new Set([...items, ...holders]);
  return {
    items: bright,
    links: new Set(
      map.links
        .filter((link) => {
          const ends = link.level === 'task' ? items : bright;
          return ends.has(link.from) && ends.has(link.to);
        })
        .map((link) => link.key),
    ),
  };
}
