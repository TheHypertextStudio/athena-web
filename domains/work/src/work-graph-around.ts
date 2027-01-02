/** The lines between boxes, run through the gaps, overall and for whatever is selected. */
import type { GraphPoint } from './work-graph-arrange';
import type { MapItem, MapLink, WorkGraphMap } from './work-graph-map';
import { type Obstacle, routeAround, type RouteRequest } from './work-graph-route';

/** How far a line keeps from a Task, which sits closer to its neighbours than a box does. */
const TASK_CLEAR = 12;

/**
 * Route the lines between boxes that are drawn with nothing selected.
 *
 * @param items - Every placed item, by id.
 * @param links - Every line.
 * @param nameStrip - How far below its top a group's name reaches.
 * @returns the lines, those between boxes carrying their route.
 */
export function aroundBoxes(
  items: ReadonlyMap<string, MapItem>,
  links: readonly MapLink[],
  nameStrip: number,
): MapLink[] {
  const drawn = (level: MapLink['level']) =>
    requestsFor(
      items,
      links.filter((link) => link.level === level && !link.implied),
    );
  const outer = [...items.values()].filter((item) => item.parentId === null);
  const routes = new Map([
    ...routeAround(outer, drawn('group')),
    ...routeAround(containerObstacles(items, nameStrip), drawn('container')),
  ]);
  return links.map((link) => {
    const route = routes.get(link.key);
    return route === undefined ? link : { ...link, route, square: true };
  });
}

function requestsFor(
  items: ReadonlyMap<string, MapItem>,
  links: readonly MapLink[],
): RouteRequest[] {
  return links.flatMap((link) => {
    const from = items.get(link.from);
    const to = items.get(link.to);
    return from === undefined || to === undefined ? [] : [{ key: link.key, from, to }];
  });
}

const withRoutes = (
  links: readonly MapLink[],
  routes: ReadonlyMap<string, readonly GraphPoint[]>,
): MapLink[] =>
  links.map((link) => {
    const route = routes.get(link.key);
    return route === undefined ? link : { ...link, route, square: true };
  });

/** The boxes that lines between containers keep out of, with the strip each group's name is on. */
function containerObstacles(
  items: ReadonlyMap<string, MapItem>,
  nameStrip: number,
): readonly Obstacle[] {
  const all = [...items.values()];
  const names = all
    .filter((item) => item.level === 'group')
    .map((group) => ({ ...group, height: nameStrip }));
  return [...all.filter((item) => item.level === 'container'), ...names];
}

/** Lines from one Task keep out of every other box, and of the Tasks in the boxes they reach. */
function taskRoutes(map: WorkGraphMap, links: readonly MapLink[]): MapLink[] {
  const ends = new Set(
    links.flatMap((link) => [link.from, link.to].map((id) => map.items.get(id)?.containerId ?? '')),
  );
  const obstacles = [...map.items.values()].flatMap((item): Obstacle[] => {
    const entered = ends.has(item.containerId ?? '');
    if (item.level === 'task') return entered ? [item] : [];
    if (item.level === 'group') return [{ ...item, height: map.nameStrip }];
    return entered ? [{ ...item, height: map.containerHeader }] : [item];
  });
  return withRoutes(links, routeAround(obstacles, requestsFor(map.items, links), TASK_CLEAR));
}

function routedFocus(map: WorkGraphMap, item: MapItem): readonly MapLink[] {
  const touching = map.links.filter(
    (link) => link.level === item.level && (link.from === item.id || link.to === item.id),
  );
  if (item.level === 'task') return taskRoutes(map, touching);
  const obstacles =
    item.level === 'group'
      ? [...map.items.values()].filter((other) => other.parentId === null)
      : containerObstacles(map.items, map.nameStrip);
  return withRoutes(touching, routeAround(obstacles, requestsFor(map.items, touching)));
}

const focused = new WeakMap<WorkGraphMap, Map<string, readonly MapLink[]>>();

/**
 * The lines to draw for a selected item: only those that touch it, each routed on its own path.
 *
 * @returns the lines, or null when the item is not on the graph. The answer is kept with the layout.
 */
export function focusLinks(map: WorkGraphMap, id: string): readonly MapLink[] | null {
  const item = map.items.get(id);
  if (item === undefined) return null;
  const known = focused.get(map) ?? new Map<string, readonly MapLink[]>();
  focused.set(map, known);
  const links = known.get(id) ?? routedFocus(map, item);
  known.set(id, links);
  return links;
}
