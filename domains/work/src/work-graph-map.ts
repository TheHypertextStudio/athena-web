/**
 * Lay out a whole work graph once, in units that zoom never changes.
 *
 * @remarks
 * Three levels nest: groups hold containers, containers hold Tasks, and Tasks hold their subtasks
 * as an indented tree. What the levels stand for is the caller's choice, so grouping by Initiative,
 * Team, Milestone or a field that does not exist yet all use the same code.
 *
 * Zooming changes only how much each item says. Nothing moves, so a person keeps their place.
 */
import {
  arrangeBoxes,
  type ArrangeOptions,
  type Arranged,
  type GraphBox,
  type GraphLink,
  type GraphPoint,
  arrangeEachWay,
  LinkIndex,
  linkKey,
} from './work-graph-arrange';

/** A Task to place, with the Task it is a subtask of when that Task is also shown. */
export interface MapTask {
  readonly id: string;
  readonly parentId: string | null;
  readonly containerId: string;
}

/** A box that holds Tasks. */
export interface MapContainer {
  readonly id: string;
  readonly groupId: string | null;
}

/** A width and a height. */
export interface GraphSize {
  readonly width: number;
  readonly height: number;
}

/** What to draw and the space it has to fit in. */
export interface MapInput {
  readonly tasks: readonly MapTask[];
  readonly containers: readonly MapContainer[];
  /** Task to Task, both present in `tasks`. */
  readonly taskLinks: readonly GraphLink[];
  /** Container to container, both present in `containers`. */
  readonly containerLinks: readonly GraphLink[];
  /** Stack the groups as full-width lanes. */
  readonly lanes: boolean;
  /** The size of the space, in screen pixels. */
  readonly view: GraphSize;
}

/** Which level an item belongs to. */
export type MapLevel = 'group' | 'container' | 'task';

/** One placed item. */
export interface MapItem extends GraphBox, GraphPoint {
  readonly level: MapLevel;
  /** What holds it: a group, a container, or for a subtask the Task it is part of. */
  readonly parentId: string | null;
  /** The container a Task is drawn in, or the item itself for a container. */
  readonly containerId: string | null;
  /** How many Tasks sit between this subtask and its container. Zero for other items. */
  readonly depth: number;
}

/** One line. A line between containers or groups stands for `count` dependencies. */
export interface MapLink extends GraphLink {
  readonly key: string;
  readonly level: MapLevel;
  readonly count: number;
  readonly route: readonly GraphPoint[] | undefined;
}

/** A finished layout. */
export interface WorkGraphMap {
  readonly width: number;
  readonly height: number;
  readonly items: ReadonlyMap<string, MapItem>;
  readonly links: readonly MapLink[];
  /** True when Tasks are stacked, which keeps a small graph readable without zooming. */
  readonly compact: boolean;
  readonly hasGroups: boolean;
  /** The smallest zoom at which the outermost names can be read. */
  readonly legibleZoom: number;
}

/** The size of a Task, and the smaller size and spacing of its subtasks. */
export const TASK_BOX = {
  width: 240,
  height: 72,
  childHeight: 64,
  childGap: 10,
  indent: 30,
} as const;

/** A graph with this many Tasks or fewer may stack them so that all of it can be read at once. */
const READABLE_TASKS = 30;

/** How far a single-screen graph may be enlarged. */
const MAX_FIT = 1.05;

/** The space between a group's sides and the containers in it, in a compact layout and a roomy one. */
export const GROUP_SIDE = { compact: 34, roomy: 90 } as const;

/** Room kept clear inside a box. The top holds its title. */
interface Padding {
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
}

interface Spacing {
  readonly containerPad: Padding;
  readonly containerMin: GraphSize;
  readonly groupPad: Padding;
  readonly groupMinWidth: number;
  readonly containers: ArrangeOptions;
  readonly outer: ArrangeOptions;
}

const COMPACT: Spacing = {
  containerPad: { x: 34, top: 92, bottom: 34 },
  containerMin: { width: 320, height: 0 },
  groupPad: { x: GROUP_SIDE.compact, top: 100, bottom: 34 },
  groupMinWidth: 420,
  containers: { gapX: 90, gapY: 60 },
  outer: { gapX: 64, gapY: 60 },
};

const ROOMY: Spacing = {
  containerPad: { x: 40, top: 130, bottom: 34 },
  containerMin: { width: 620, height: 280 },
  groupPad: { x: GROUP_SIDE.roomy, top: 400, bottom: 90 },
  groupMinWidth: 1300,
  containers: { gapX: 190, gapY: 110 },
  outer: { gapX: 420, gapY: 260 },
};

/** Gaps between containers when nothing groups them. */
const UNGROUPED: ArrangeOptions = { gapX: 150, gapY: 110 };

/** Space between Tasks, wide enough for a line and its arrow. */
const TASKS: ArrangeOptions = { gapX: 74, gapY: 26 };

/** A box that has been filled but not yet placed. */
interface FilledBox extends GraphBox {
  readonly inside: Arranged;
  /** Items inside, placed relative to this box. */
  readonly items: readonly MapItem[];
}

/** One line standing for several. */
interface CountedLink extends GraphLink {
  count: number;
}

/** Count how many links join each pair once their ends are replaced by what holds them. */
function rollUp(links: readonly GraphLink[], holder: (id: string) => string | undefined) {
  const pairs = new Map<string, CountedLink>();
  for (const link of links) {
    const from = holder(link.from);
    const to = holder(link.to);
    if (from === undefined || to === undefined || from === to) continue;
    const key = linkKey(from, to);
    const pair = pairs.get(key);
    if (pair) pair.count += 1;
    else pairs.set(key, { from, to, count: 1 });
  }
  return [...pairs.values()];
}

const move = (item: MapItem, by: GraphPoint): MapItem => ({
  ...item,
  x: item.x + by.x,
  y: item.y + by.y,
});

/**
 * What holds what, and which boxes the dependencies join.
 *
 * @remarks
 * Every arrangement of a graph needs these facts, and so does a list of it on a phone.
 */
export class GraphRelations {
  /** Subtasks by the Task they are part of. */
  readonly children: ReadonlyMap<string, readonly MapTask[]>;
  /** Tasks that are nobody's subtask here, by container. */
  readonly roots: ReadonlyMap<string, readonly MapTask[]>;
  readonly containersByGroup: ReadonlyMap<string, readonly MapContainer[]>;
  readonly groupOf: ReadonlyMap<string, string>;
  readonly containerLinks: readonly Readonly<CountedLink>[];
  readonly groupLinks: readonly Readonly<CountedLink>[];
  readonly rootLinks: readonly GraphLink[];
  /** The lines above, to look up by the boxes they join. */
  readonly between: Readonly<Record<'groups' | 'containers' | 'tasks', LinkIndex>>;

  /** @param input - The boxes, Tasks and dependencies. */
  constructor(input: Omit<MapInput, 'view'>) {
    const byId = new Map(input.tasks.map((task) => [task.id, task]));
    const rootOf = (id: string): string => {
      const seen = new Set([id]);
      let current = byId.get(id);
      while (current?.parentId && byId.has(current.parentId) && !seen.has(current.parentId)) {
        seen.add(current.parentId);
        current = byId.get(current.parentId);
      }
      return current?.id ?? id;
    };
    const rootIds = new Map(input.tasks.map((task) => [task.id, rootOf(task.id)]));
    this.children = groupBy(input.tasks, (task) =>
      rootIds.get(task.id) === task.id ? null : task.parentId,
    );
    this.roots = groupBy(input.tasks, (task) =>
      rootIds.get(task.id) === task.id ? task.containerId : null,
    );
    this.containersByGroup = groupBy(input.containers, (container) => container.groupId);
    this.groupOf = new Map(
      input.containers.flatMap((container) =>
        container.groupId === null ? [] : [[container.id, container.groupId] as const],
      ),
    );
    // A subtask is drawn with its parent, so it belongs to whatever container the parent is in.
    const containerOf = new Map(
      input.tasks.map((task) => [
        task.id,
        byId.get(rootIds.get(task.id) ?? task.id)?.containerId ?? task.containerId,
      ]),
    );
    this.rootLinks = rollUp(input.taskLinks, (id) => rootIds.get(id));
    const crossing = [
      ...input.taskLinks.flatMap(({ from, to }) => {
        const start = containerOf.get(from);
        const end = containerOf.get(to);
        return start === undefined || end === undefined ? [] : [{ from: start, to: end }];
      }),
      ...input.containerLinks,
    ];
    this.containerLinks = rollUp(crossing, (id) => id);
    this.groupLinks = rollUp(crossing, (id) => this.groupOf.get(id) ?? id);
    this.between = {
      groups: new LinkIndex(this.groupLinks),
      containers: new LinkIndex(this.containerLinks),
      tasks: new LinkIndex(this.rootLinks),
    };
  }
}

function groupBy<Item>(items: readonly Item[], keyOf: (item: Item) => string | null) {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (key === null) continue;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/** A Task with its subtasks hanging under it. */
function taskTree(root: MapTask, relations: GraphRelations): FilledBox {
  const items: MapItem[] = [
    {
      id: root.id,
      level: 'task',
      parentId: root.containerId,
      containerId: root.containerId,
      depth: 0,
      x: 0,
      y: 0,
      width: TASK_BOX.width,
      height: TASK_BOX.height,
    },
  ];
  let bottom: number = TASK_BOX.height;
  let deepest = 0;
  const hang = (parentId: string, depth: number): void => {
    for (const child of relations.children.get(parentId) ?? []) {
      deepest = Math.max(deepest, depth);
      items.push({
        id: child.id,
        level: 'task',
        parentId,
        containerId: root.containerId,
        depth,
        x: depth * TASK_BOX.indent,
        y: bottom + TASK_BOX.childGap,
        width: TASK_BOX.width,
        height: TASK_BOX.childHeight,
      });
      bottom += TASK_BOX.childGap + TASK_BOX.childHeight;
      hang(child.id, depth + 1);
    }
  };
  hang(root.id, 1);
  return {
    id: root.id,
    width: TASK_BOX.width + deepest * TASK_BOX.indent,
    height: bottom,
    inside: { width: 0, height: 0, at: new Map(), routes: new Map(), rowHeights: new Map() },
    items,
  };
}

/** Move the contents of placed boxes to where their boxes ended up. */
function placeInside(boxes: readonly FilledBox[], arranged: Arranged, offset: GraphPoint) {
  return boxes.flatMap((box) => {
    const at = arranged.at.get(box.id) ?? { x: 0, y: 0 };
    return box.items.map((item) => move(item, { x: at.x + offset.x, y: at.y + offset.y }));
  });
}

/** The same box at another size. What is in it stays where it is. */
function resized(box: FilledBox, size: Partial<GraphSize>): FilledBox {
  const items = box.items.map((item) => (item.id === box.id ? { ...item, ...size } : item));
  return { ...box, ...size, items };
}

/** A box up to this many times the smallest one shares a size with it. */
const ALIKE = 2.5;

/** The size that boxes share: the largest that is still like the smallest. */
function sharedSize(sizes: readonly number[]): number {
  const limit = sizes.reduce((least, size) => Math.min(least, size), Infinity) * ALIKE;
  return sizes.reduce((most, size) => (size <= limit ? Math.max(most, size) : most), 0);
}

/**
 * Give Projects one size, except those that need clearly more room.
 *
 * @remarks
 * A box is as large as the Tasks in it need. Before those are drawn, two boxes that differ a little
 * look like a mistake, so only a large difference is kept.
 */
function evenSizes(boxes: readonly FilledBox[]): FilledBox[] {
  const width = sharedSize(boxes.map((box) => box.width));
  const height = sharedSize(boxes.map((box) => box.height));
  return boxes.map((box) =>
    resized(box, { width: Math.max(box.width, width), height: Math.max(box.height, height) }),
  );
}

/** Make every box that was set in a row as tall as its row. */
function fillRows(boxes: readonly FilledBox[], { rowHeights }: Arranged): FilledBox[] {
  return boxes.map((box) => resized(box, { height: rowHeights.get(box.id) ?? box.height }));
}

const idsOf = (boxes: readonly GraphBox[]): string[] => boxes.map((box) => box.id);

function fillContainer(
  container: MapContainer,
  relations: GraphRelations,
  spacing: Spacing,
  stacked: boolean,
): FilledBox {
  const trees = (relations.roots.get(container.id) ?? []).map((task) => taskTree(task, relations));
  const inside = arrangeBoxes(trees, relations.between.tasks.among(idsOf(trees)), {
    ...TASKS,
    ...(stacked ? { wrapWidth: 1 } : {}),
  });
  const pad = spacing.containerPad;
  const width = Math.max(spacing.containerMin.width, inside.width + pad.x * 2);
  const height = Math.max(spacing.containerMin.height, inside.height + pad.top + pad.bottom);
  const self: MapItem = {
    id: container.id,
    level: 'container',
    parentId: container.groupId,
    containerId: container.id,
    depth: 0,
    x: 0,
    y: 0,
    width,
    height,
  };
  return {
    id: container.id,
    width,
    height,
    inside,
    items: [self, ...placeInside(trees, inside, { x: pad.x, y: pad.top })],
  };
}

function fillGroup(
  id: string,
  containers: readonly FilledBox[],
  relations: GraphRelations,
  spacing: Spacing,
  wrap: Pick<ArrangeOptions, 'wrapWidth' | 'maxAspect'>,
): FilledBox {
  const inside = arrangeBoxes(containers, relations.between.containers.among(idsOf(containers)), {
    ...spacing.containers,
    ...wrap,
  });
  const pad = spacing.groupPad;
  const width = Math.max(spacing.groupMinWidth, inside.width + pad.x * 2);
  const height = inside.height + pad.top + pad.bottom;
  const self: MapItem = {
    id,
    level: 'group',
    parentId: null,
    containerId: null,
    depth: 0,
    x: 0,
    y: 0,
    width,
    height,
  };
  return {
    id,
    width,
    height,
    inside,
    items: [self, ...placeInside(fillRows(containers, inside), inside, { x: pad.x, y: pad.top })],
  };
}

/** Every line inside `boxes`, moved to where its box was placed. */
function routesOf(
  boxes: readonly FilledBox[],
  items: ReadonlyMap<string, MapItem>,
  pad: Padding,
): [string, readonly GraphPoint[]][] {
  return boxes.flatMap((box) => {
    const at = items.get(box.id) ?? { x: 0, y: 0 };
    return [...box.inside.routes].map(([key, points]): [string, readonly GraphPoint[]] => [
      key,
      points.map((point) => ({ x: point.x + at.x + pad.x, y: point.y + at.y + pad.top })),
    ]);
  });
}

/** Lanes: every group as wide as the widest, one under another. */
function stackLanes(boxes: readonly FilledBox[], gap: number): [readonly FilledBox[], Arranged] {
  const width = Math.max(0, ...boxes.map((box) => box.width));
  const at = new Map<string, GraphPoint>();
  let y = 0;
  const widened = boxes.map((box) => {
    at.set(box.id, { x: 0, y });
    y += box.height + gap;
    return resized(box, { width });
  });
  return [
    widened,
    { width, height: Math.max(0, y - gap), at, routes: new Map(), rowHeights: new Map() },
  ];
}

/** Boxes with their arrangement, each as tall as the row it was set in. */
const inRows = (
  boxes: readonly FilledBox[],
  arranged: Arranged,
): [readonly FilledBox[], Arranged] => [fillRows(boxes, arranged), arranged];

/** How large the arrangement appears once it is fitted to the view. */
function fitScale(size: GraphSize, view: GraphSize): number {
  return Math.min(view.width / size.width, view.height / size.height, MAX_FIT);
}

/** How wide a box must appear for its name to be read. */
const LEGIBLE_WIDTH = 190;

/** The zoom above which names always fit, however narrow the boxes are. */
const LEGIBLE_ZOOM = { groups: 0.1, containers: 0.235 } as const;

/** Below this even the widest boxes run together. */
const SMALLEST_ZOOM = 0.04;

/**
 * The smallest zoom at which most of the outermost boxes can be told apart by name. A graph too
 * large to fit at this zoom is laid out to be scrolled down instead.
 */
function legibleZoom(boxes: readonly GraphBox[], hasGroups: boolean): number {
  if (!hasGroups) return LEGIBLE_ZOOM.containers;
  const widths = boxes.map((box) => box.width).sort((left, right) => left - right);
  const middle = widths[Math.floor(widths.length / 2)] ?? LEGIBLE_WIDTH;
  return Math.min(LEGIBLE_ZOOM.groups, Math.max(SMALLEST_ZOOM, LEGIBLE_WIDTH / middle));
}

/** Part of the view's width that is free of margins. */
const USABLE_WIDTH = 0.94;

/**
 * Lay out a work graph.
 *
 * @remarks
 * A small graph is laid out twice, once with Tasks stacked and once spread out by dependency, and
 * the version whose text appears larger on the given view is kept.
 *
 * @param input - What to draw. Every id must be unique across groups, containers and Tasks.
 * @returns the layout. The same input always gives the same result.
 */
export function layoutWorkGraph(input: MapInput): WorkGraphMap {
  const relations = new GraphRelations(input);
  const roomy = () => assemble(input, relations, false);
  if (input.tasks.length > READABLE_TASKS) return roomy();
  const compact = assemble(input, relations, true);
  const spread = roomy();
  return fitScale(compact, input.view) >= fitScale(spread, input.view) ? compact : spread;
}

/** Try a dependency layout and several row widths, and keep the one that appears largest. */
function arrangeOuter(
  boxes: readonly FilledBox[],
  links: readonly GraphLink[],
  gaps: ArrangeOptions,
  view: GraphSize,
  legible: number,
): Arranged {
  const total = boxes.reduce((sum, box) => sum + box.width + gaps.gapY, 0);
  const [natural, ...rows] = arrangeEachWay(boxes, links, gaps, [
    undefined,
    ...[1, 2, 3, 4, 5, 6].map((count) => total / count),
    (view.width * USABLE_WIDTH) / legible,
  ]);
  const scrolled = rows.pop();
  if (natural === undefined || scrolled === undefined) return arrangeBoxes(boxes, links, gaps);
  let best = natural;
  // Following the arrows reads better, so rows have to win by a clear margin.
  let bestScale = fitScale(natural, view) * 1.12;
  for (const candidate of rows) {
    const scale = fitScale(candidate, view);
    if (scale > bestScale) {
      best = candidate;
      bestScale = scale;
    }
  }
  return fitScale(best, view) < legible ? scrolled : best;
}

/** How a group wraps its containers. A lane is allowed to be much wider than a free group. */
function groupWrap(lanes: boolean): Pick<ArrangeOptions, 'maxAspect'> {
  return { maxAspect: lanes ? 5 : 2.2 };
}

function fillGroups(
  containers: ReadonlyMap<string, FilledBox>,
  relations: GraphRelations,
  spacing: Spacing,
  lanes: boolean,
): FilledBox[] {
  const fill = (id: string, wrap: Pick<ArrangeOptions, 'wrapWidth' | 'maxAspect'>) => {
    const members = (relations.containersByGroup.get(id) ?? []).flatMap(
      (container) => containers.get(container.id) ?? [],
    );
    return fillGroup(id, members, relations, spacing, wrap);
  };
  const ids = [...relations.containersByGroup.keys()];
  const groups = ids.map((id) => fill(id, groupWrap(lanes)));
  if (!lanes) return groups;
  // Lanes share a width, so a short lane may spread out into the space beside it.
  const widest = Math.max(0, ...groups.map((group) => group.inside.width));
  return groups.map((group) =>
    group.inside.width < widest * 0.75 ? fill(group.id, { wrapWidth: widest }) : group,
  );
}

function assemble(input: MapInput, relations: GraphRelations, compact: boolean): WorkGraphMap {
  const spacing = compact ? COMPACT : ROOMY;
  const filled = input.containers.map((container) =>
    fillContainer(container, relations, spacing, compact),
  );
  const containers = new Map(evenSizes(filled).map((box) => [box.id, box]));
  const groups = fillGroups(containers, relations, spacing, input.lanes);
  const free = input.containers
    .filter((container) => container.groupId === null)
    .flatMap((container) => containers.get(container.id) ?? []);
  const outer = [...groups, ...free];
  const outerLinks = relations.between.groups.among(idsOf(outer));
  const gaps = groups.length === 0 && !compact ? UNGROUPED : spacing.outer;
  const legible = legibleZoom(outer, groups.length > 0);
  const [boxes, arranged] = input.lanes
    ? stackLanes(outer, spacing.outer.gapY * (compact ? 1 : 0.77))
    : inRows(outer, arrangeOuter(outer, outerLinks, gaps, input.view, legible));
  const items = new Map(
    placeInside(boxes, arranged, { x: 0, y: 0 }).map((item) => [item.id, item]),
  );
  const routes = new Map<string, readonly GraphPoint[]>([
    ...arranged.routes,
    ...routesOf(groups, items, spacing.groupPad),
    ...routesOf([...containers.values()], items, spacing.containerPad),
  ]);
  return {
    width: arranged.width,
    height: arranged.height,
    items,
    links: allLinks(input, relations, routes),
    compact,
    hasGroups: groups.length > 0,
    legibleZoom: legible,
  };
}

function allLinks(
  input: MapInput,
  relations: GraphRelations,
  routes: ReadonlyMap<string, readonly GraphPoint[]>,
): MapLink[] {
  const at = (level: MapLevel) => (link: GraphLink) => {
    const key = linkKey(link.from, link.to);
    return { ...link, key, level, count: link.count ?? 1, route: routes.get(key) };
  };
  const grouped = relations.groupLinks.filter(
    (link) =>
      relations.containersByGroup.has(link.from) || relations.containersByGroup.has(link.to),
  );
  return [
    ...grouped.map(at('group')),
    ...relations.containerLinks.map(at('container')),
    ...input.taskLinks.map(at('task')),
  ];
}
