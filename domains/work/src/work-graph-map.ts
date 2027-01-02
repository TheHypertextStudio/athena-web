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
  linkKey,
} from './work-graph-arrange';
import { betterFit, fitScale, SHAPE_FACTORS, shapedLikeView, shapedWidth } from './work-graph-fit';
import { aroundBoxes } from './work-graph-around';
import { type Columns, CONTAINER_WIDTH, fillColumns, TASK_GAPS } from './work-graph-columns';
import { headerFor } from './work-graph-header';
import { quieted } from './work-graph-quiet';
import { GraphRelations } from './work-graph-relations';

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
  /** What it is called. A long name is given a taller header to wrap in. */
  readonly name?: string | undefined;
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
  /** True when the route runs through the gaps in straight runs with square turns. */
  readonly square: boolean;
  /** True when the two ends block each other, so this one line has an arrowhead at each end. */
  readonly twoWay: boolean;
  /** True when a longer chain already says this, so it is drawn only when an end is selected. */
  readonly implied: boolean;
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
  /**
   * True when what is in a group only appears once it is closer. One group alone has nothing to be
   * told apart from, so it shows its contents at once.
   */
  readonly nested: boolean;
  /** The smallest zoom at which the outermost names can be read. */
  readonly legibleZoom: number;
  /** The height of every container's header. Boxes in a row line up because they share it. */
  readonly containerHeader: number;
  /** How far in from a container's side its Tasks start, which its name lines up with. */
  readonly containerInset: number;
  /** How far below its top a group's name reaches, which lines stay out of. */
  readonly nameStrip: number;
  /** How long each container's name is, in characters. */
  readonly nameLengths: ReadonlyMap<string, number>;
}

/** The size of a Task, and the smaller size and spacing of its subtasks. */
export const TASK_BOX = {
  width: 480,
  height: 64,
  childHeight: 56,
  childGap: 10,
  indent: 30,
} as const;

/** A graph with this many Tasks or fewer may stack them so that all of it can be read at once. */
const READABLE_TASKS = 30;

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
  containerPad: { x: 34, top: 230, bottom: 34 },
  containerMin: { width: 600, height: 0 },
  groupPad: { x: GROUP_SIDE.compact, top: 100, bottom: 34 },
  groupMinWidth: 700,
  containers: { gapX: 100, gapY: 80 },
  outer: { gapX: 64, gapY: 60 },
};

const ROOMY: Spacing = {
  containerPad: { x: 40, top: 220, bottom: 34 },
  containerMin: { width: CONTAINER_WIDTH + 80, height: 0 },
  groupPad: { x: GROUP_SIDE.roomy, top: 440, bottom: 90 },
  groupMinWidth: CONTAINER_WIDTH + 260,
  containers: { gapX: 190, gapY: 110 },
  outer: { gapX: 420, gapY: 260 },
};

/** Gaps between containers when nothing groups them. */
const UNGROUPED: ArrangeOptions = { gapX: 150, gapY: 110 };

/** A box that has been filled but not yet placed. */
interface FilledBox extends GraphBox {
  readonly inside: Arranged;
  /** Items inside, placed relative to this box. */
  readonly items: readonly MapItem[];
}

const move = (item: MapItem, by: GraphPoint): MapItem => ({
  ...item,
  x: item.x + by.x,
  y: item.y + by.y,
});

/** A Task with its subtasks hanging under it. */
function taskTree(root: MapTask, relations: GraphRelations, width: number): FilledBox {
  const items: MapItem[] = [
    {
      id: root.id,
      level: 'task',
      parentId: root.containerId,
      containerId: root.containerId,
      depth: 0,
      x: 0,
      y: 0,
      width,
      height: TASK_BOX.height,
    },
  ];
  let bottom: number = TASK_BOX.height;
  const hang = (parentId: string, depth: number): void => {
    for (const child of relations.children.get(parentId) ?? []) {
      items.push({
        id: child.id,
        level: 'task',
        parentId,
        containerId: root.containerId,
        depth,
        x: depth * TASK_BOX.indent,
        y: bottom + TASK_BOX.childGap,
        // A subtask ends where its Task ends.
        width: Math.max(width / 2, width - depth * TASK_BOX.indent),
        height: TASK_BOX.childHeight,
      });
      bottom += TASK_BOX.childGap + TASK_BOX.childHeight;
      hang(child.id, depth + 1);
    }
  };
  hang(root.id, 1);
  return {
    id: root.id,
    width,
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
const ALIKE = 1.3;

/** The size that boxes share: the largest that is still like the smallest. */
function sharedSize(sizes: readonly number[]): number {
  const limit = sizes.reduce((least, size) => Math.min(least, size), Infinity) * ALIKE;
  return sizes.reduce((most, size) => (size <= limit ? Math.max(most, size) : most), 0);
}

/**
 * Give Projects one width, except those that need clearly more room. Their heights follow what they
 * hold, so that no box has empty space under its Tasks.
 */
function evenWidths(boxes: readonly FilledBox[]): FilledBox[] {
  const width = sharedSize(boxes.map((box) => box.width));
  return boxes.map((box) => resized(box, { width: Math.max(box.width, width) }));
}

/** Make every box that was set in a row as tall as its row. */
function fillRows(boxes: readonly FilledBox[], { rowHeights }: Arranged): FilledBox[] {
  return boxes.map((box) => resized(box, { height: rowHeights.get(box.id) ?? box.height }));
}

const idsOf = (boxes: readonly GraphBox[]): string[] => boxes.map((box) => box.id);

function mustGet(tasks: ReadonlyMap<string, MapTask>, id: string): MapTask {
  const task = tasks.get(id);
  if (task === undefined) throw new Error(`No Task ${id} in this container.`);
  return task;
}

/** Tasks one under another, in the order they can be done. */
function stackTasks(
  tasks: readonly MapTask[],
  links: readonly GraphLink[],
  relations: GraphRelations,
  width: number,
): Columns<FilledBox> {
  const boxes = tasks.map((task) => taskTree(task, relations, width));
  return { boxes, arranged: arrangeBoxes(boxes, links, { ...TASK_GAPS, wrapWidth: 1 }) };
}

function fillContainer(
  container: MapContainer,
  relations: GraphRelations,
  spacing: Spacing,
  stacked: boolean,
): FilledBox {
  const pad = spacing.containerPad;
  const roots = new Map((relations.roots.get(container.id) ?? []).map((task) => [task.id, task]));
  const links = relations.between.tasks.among([...roots.keys()]);
  const { boxes: trees, arranged: inside } = stacked
    ? stackTasks([...roots.values()], links, relations, spacing.containerMin.width - pad.x * 2)
    : fillColumns({
        ids: [...roots.keys()],
        links,
        build: (id, width) => taskTree(mustGet(roots, id), relations, width),
      });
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

/**
 * Boxes with their arrangement. Containers are as tall as the row they were set in. A group ends
 * where its containers end, so that it has no empty space at the bottom.
 */
const inRows = (
  groups: readonly FilledBox[],
  free: readonly FilledBox[],
  arranged: Arranged,
): [readonly FilledBox[], Arranged] => [[...groups, ...fillRows(free, arranged)], arranged];

/** How wide a box must appear for its name to be read. */
const LEGIBLE_WIDTH = 190;

/** The zoom above which names always fit, however narrow the boxes are. */
const LEGIBLE_ZOOM = { groups: 0.1, containers: 0.235 } as const;

/**
 * One group alone shows its containers at once, so their names are what has to be read. At this zoom
 * a long name fits on three lines.
 */
const ONE_GROUP_ZOOM = 0.2;

/** The zoom at which containers in several groups have names and blocks for their Tasks. */
const CONTAINERS_READ = 0.2;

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
  const roomy = () => withHeaders(input, relations, false);
  if (input.tasks.length > READABLE_TASKS) return roomy();
  const compact = withHeaders(input, relations, true);
  const spread = roomy();
  return fitScale(compact, input.view) >= fitScale(spread, input.view) ? compact : spread;
}

/** How many times a layout is measured again for its headers. */
const HEADER_PASSES = 3;

/** The zoom at which containers' names are first read. */
function readingZoom(map: WorkGraphMap, view: GraphSize): number {
  const fit = Math.max(fitScale(map, view), map.legibleZoom);
  // A very large map of several groups opens on them, and their containers are first read closer in.
  return map.nested ? Math.max(fit, CONTAINERS_READ) : fit;
}

/**
 * Lay out until every header is tall enough for the longest name, on as many lines as it takes, with
 * the count on its own line below. A taller header makes the graph appear a little smaller, which can
 * cost a name another line, so it is measured again.
 */
function withHeaders(input: MapInput, relations: GraphRelations, compact: boolean): WorkGraphMap {
  const spacing = compact ? COMPACT : ROOMY;
  let map = assemble(input, relations, compact, spacing);
  for (let pass = 0; pass < HEADER_PASSES; pass += 1) {
    const top = headerFor(map, readingZoom(map, input.view));
    if (top <= map.containerHeader) break;
    const taller = { ...spacing, containerPad: { ...spacing.containerPad, top } };
    map = assemble(input, relations, compact, taller);
  }
  return map;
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
    ...shapedLikeView(boxes, view),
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

/** One way of placing the outermost boxes. */
interface Placed {
  readonly groups: readonly FilledBox[];
  readonly boxes: readonly FilledBox[];
  readonly arranged: Arranged;
  readonly legible: number;
}

/** What filling every group again needs. */
interface Widening {
  readonly groups: readonly FilledBox[];
  readonly containers: ReadonlyMap<string, FilledBox>;
  readonly relations: GraphRelations;
  readonly spacing: Spacing;
}

/** How wide the rows of one group may be. */
type WidthFor = (members: readonly FilledBox[]) => number;

/** Every group again, with its containers in rows. */
function widenGroups({ groups, containers, relations, spacing }: Widening, width: WidthFor) {
  return groups.map((group) => {
    const members = (relations.containersByGroup.get(group.id) ?? []).flatMap(
      (container) => containers.get(container.id) ?? [],
    );
    return fillGroup(group.id, members, relations, spacing, { wrapWidth: width(members) });
  });
}

function assemble(
  input: MapInput,
  relations: GraphRelations,
  compact: boolean,
  spacing: Spacing,
): WorkGraphMap {
  const filledContainers = input.containers.map((container) =>
    fillContainer(container, relations, spacing, compact),
  );
  const containers = new Map(evenWidths(filledContainers).map((box) => [box.id, box]));
  const free = input.containers
    .filter((container) => container.groupId === null)
    .flatMap((container) => containers.get(container.id) ?? []);
  const alone = relations.containersByGroup.size === 1 && free.length === 0;
  const arrange = (groups: readonly FilledBox[]): Placed => {
    const outer = [...groups, ...free];
    const outerLinks = relations.between.groups.among(idsOf(outer));
    const gaps = groups.length === 0 && !compact ? UNGROUPED : spacing.outer;
    const legible = alone && !compact ? ONE_GROUP_ZOOM : legibleZoom(outer, groups.length > 0);
    const [boxes, arranged] = input.lanes
      ? stackLanes(outer, spacing.outer.gapY * (compact ? 1 : 0.77))
      : inRows(groups, free, arrangeOuter(outer, outerLinks, gaps, input.view, legible));
    return { groups, boxes, arranged, legible };
  };
  const filled = fillGroups(containers, relations, spacing, input.lanes);
  const widening = { groups: filled, containers, relations, spacing };
  const best = input.lanes
    ? arrange(filled)
    : betterFit(
        arrange(filled),
        SHAPE_FACTORS.map((factor) =>
          arrange(widenGroups(widening, (members) => shapedWidth(members, input.view, factor))),
        ),
        input.view,
      );
  // One group too large to read whole is as wide as the view at a readable zoom, and scrolls down.
  const tooSmall = alone && !compact && fitScale(best.arranged, input.view) < best.legible;
  const across = (input.view.width * USABLE_WIDTH) / best.legible - spacing.groupPad.x * 2;
  const { groups, boxes, arranged, legible } = tooSmall
    ? arrange(widenGroups(widening, () => across))
    : best;
  const items = new Map(
    placeInside(boxes, arranged, { x: 0, y: 0 }).map((item) => [item.id, item]),
  );
  const routes = new Map<string, readonly GraphPoint[]>([
    ...arranged.routes,
    ...routesOf(groups, items, spacing.groupPad),
    ...routesOf([...containers.values()], items, spacing.containerPad),
  ]);
  const nameStrip = spacing.groupPad.top - spacing.containers.gapY / 2;
  const links = allLinks(input, relations, routes);
  return {
    width: arranged.width,
    height: arranged.height,
    items,
    links: aroundBoxes(items, links, nameStrip),
    compact,
    hasGroups: groups.length > 0,
    nested: groups.length > 1 && !compact,
    legibleZoom: legible,
    containerHeader: spacing.containerPad.top,
    containerInset: spacing.containerPad.x,
    nameStrip,
    nameLengths: new Map(input.containers.map(({ id, name = '' }) => [id, name.length])),
  };
}

function allLinks(
  input: MapInput,
  relations: GraphRelations,
  routes: ReadonlyMap<string, readonly GraphPoint[]>,
): MapLink[] {
  const at = (level: MapLevel) => (link: GraphLink) => {
    const key = linkKey(link.from, link.to);
    const route = routes.get(key);
    const plain = { square: false, twoWay: false, implied: false };
    return { ...link, key, level, count: link.count ?? 1, route, ...plain };
  };
  const grouped = relations.groupLinks.filter(
    (link) =>
      relations.containersByGroup.has(link.from) || relations.containersByGroup.has(link.to),
  );
  return [
    ...quieted(grouped.map(at('group'))),
    ...quieted(relations.containerLinks.map(at('container'))),
    ...input.taskLinks.map(at('task')),
  ];
}
