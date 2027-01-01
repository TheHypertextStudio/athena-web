/** A layout sorted for drawing, so that a frame only reads the part of the graph it can show. */
import { linkKey } from '@docket/work/work-graph-arrange';
import type { MapItem, MapLink, WorkGraphMap } from '@docket/work/work-graph-map';

/** What one container holds. */
export interface ContainerContents {
  readonly tasks: readonly MapItem[];
  /** Lines between Tasks of this container. */
  readonly links: readonly MapLink[];
}

/** A layout, sorted. */
export interface GraphIndex {
  readonly groups: readonly MapItem[];
  readonly containers: readonly MapItem[];
  readonly contents: ReadonlyMap<string, ContainerContents>;
  readonly containersIn: ReadonlyMap<string, readonly MapItem[]>;
  readonly groupLinks: readonly MapLink[];
  readonly containerLinks: readonly MapLink[];
  /** Lines between Tasks of different containers. */
  readonly crossingLinks: readonly MapLink[];
  /** The keys of lines whose boxes are also joined the other way. */
  readonly twoWay: ReadonlySet<string>;
}

/** Add to the list under a key. */
function push<T>(lists: Map<string, T[]>, key: string, value: T): void {
  const list = lists.get(key);
  if (list === undefined) lists.set(key, [value]);
  else list.push(value);
}

function sortItems(map: WorkGraphMap) {
  const groups: MapItem[] = [];
  const containers: MapItem[] = [];
  const containersIn = new Map<string, MapItem[]>();
  const tasksIn = new Map<string, MapItem[]>();
  for (const item of map.items.values()) {
    if (item.level === 'group') groups.push(item);
    else if (item.level === 'task') push(tasksIn, item.containerId ?? '', item);
    else {
      containers.push(item);
      push(containersIn, item.parentId ?? '', item);
    }
  }
  return { groups, containers, containersIn, tasksIn };
}

function sortLinks(map: WorkGraphMap) {
  const boxLinks: Record<'group' | 'container', MapLink[]> = { group: [], container: [] };
  const crossingLinks: MapLink[] = [];
  const linksIn = new Map<string, MapLink[]>();
  for (const link of map.links) {
    if (link.level !== 'task') {
      boxLinks[link.level].push(link);
      continue;
    }
    const from = map.items.get(link.from)?.containerId ?? '';
    if (from === (map.items.get(link.to)?.containerId ?? '')) push(linksIn, from, link);
    else crossingLinks.push(link);
  }
  return { groupLinks: boxLinks.group, containerLinks: boxLinks.container, crossingLinks, linksIn };
}

function build(map: WorkGraphMap): GraphIndex {
  const { tasksIn, ...items } = sortItems(map);
  const { linksIn, ...links } = sortLinks(map);
  const keys = new Set(map.links.map((link) => link.key));
  const twoWay = map.links.filter((link) => keys.has(linkKey(link.to, link.from)));
  return {
    ...items,
    ...links,
    contents: new Map(
      [...tasksIn].map(([id, tasks]) => [id, { tasks, links: linksIn.get(id) ?? [] }]),
    ),
    twoWay: new Set(twoWay.map((link) => link.key)),
  };
}

const known = new WeakMap<WorkGraphMap, GraphIndex>();

/** Sort a layout. The answer is kept for as long as the layout is. */
export function indexOf(map: WorkGraphMap): GraphIndex {
  const existing = known.get(map);
  if (existing !== undefined) return existing;
  const index = build(map);
  known.set(map, index);
  return index;
}
