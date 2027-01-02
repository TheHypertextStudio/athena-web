/** Where the graph is being looked at from, and how much each zoom level says. All pure. */
import { headerPixels } from '@docket/work/work-graph-header';
import { type GraphSize, type MapItem, type WorkGraphMap } from '@docket/work/work-graph-map';

/** Screen position of the graph's origin, and how many pixels one graph unit takes. */
export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/** Space at each edge that floating controls cover. */
export interface Insets {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** The space the graph is drawn in. */
export interface Viewport extends GraphSize {
  readonly insets: Insets;
  /** True where only the first rows are on show, so the opening view is as wide as they are. */
  readonly rowsOnly?: boolean | undefined;
}

/** What a person can zoom to. Each name is what becomes readable there. */
export type ZoomLevel = 'groups' | 'containers' | 'tasks' | 'details';

/** How far each kind of content has faded in, from 0 to 1. */
export interface Detail {
  /** Containers inside groups. Below this a group only lists what it holds. */
  readonly containers: number;
  /** Tasks as plain blocks. Below this a container is only its name, on as many lines as fit. */
  readonly blocks: number;
  /** Tasks inside containers. Below 1 they are plain blocks. */
  readonly tasks: number;
  /** The extra lines on a Task, such as what blocks it. */
  readonly more: number;
}

const LEVEL_ZOOM = { groups: 0.23, containers: 0.34, tasks: 0.76, details: 1.2 } as const;
const FADE = {
  containers: [0.115, 0.135],
  /** How much of the room its words need a header has. */
  blocks: [0.65, 0.8],
  tasks: [0.44, 0.53],
  compactTasks: [0.4, 0.48],
  more: [1.25, 1.42],
} as const;

const MIN_ZOOM = 0.04;
const MAX_ZOOM = 2.4;

/** The largest zoom at which a whole graph is opened. */
const MAX_HOME_ZOOM = 1.05;

/** The room left beside and above what a large graph opens on, in the graph's units. */
const START_EDGE = 40;

/** How far below readable a graph may open to fit its whole width. */
const WIDTH_FIRST = 0.8;

/** Blend two numbers. */
export function mix(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

/** How much to show at a zoom. */
export function detailAt(map: WorkGraphMap, zoom: number): Detail {
  const { nested } = map;
  const containers = nested ? fade(zoom, FADE.containers) : 1;
  return {
    containers,
    // Blocks come in as the header has room for the words above them.
    blocks: nested ? fade((map.containerHeader * zoom) / headerPixels(map, zoom), FADE.blocks) : 1,
    tasks: fade(zoom, map.compact ? FADE.compactTasks : FADE.tasks),
    more: fade(zoom, FADE.more),
  };
}

/** The view to open on: everything, or the start of a graph too large to read at once. */
export function homeCamera(map: WorkGraphMap, view: Viewport): Camera {
  if (map.width === 0 || map.height === 0) return { x: 0, y: 0, zoom: 1 };
  const highest = map.nested ? LEVEL_ZOOM.groups : MAX_HOME_ZOOM;
  const fit = Math.min(fitZoom(map, view), highest);
  if (fit >= map.legibleZoom || map.compact)
    return centered({ x: 0, y: 0, ...sizeOf(map) }, fit, view);
  return startCamera(map, view, highest);
}

/** The view that shows all of the graph, however small that makes it. */
export function wholeCamera(map: WorkGraphMap, view: Viewport): Camera {
  if (map.width === 0 || map.height === 0) return { x: 0, y: 0, zoom: 1 };
  const zoom = Math.min(fitZoom(map, view), MAX_HOME_ZOOM);
  return centered({ x: 0, y: 0, ...sizeOf(map) }, zoom, view);
}

/** Zoom by a factor while the point under the pointer stays where it is. */
export function zoomAt(camera: Camera, at: Readonly<Record<'x' | 'y', number>>, factor: number) {
  // Showing a very large graph whole can go below the usual limit. Do not jump back up from there.
  const zoom = between(Math.min(MIN_ZOOM, camera.zoom), camera.zoom * factor, MAX_ZOOM);
  const ratio = zoom / camera.zoom;
  return {
    x: at.x - (at.x - camera.x) * ratio,
    y: at.y - (at.y - camera.y) * ratio,
    zoom,
  };
}

/** The view that brings one item forward, close enough to read what is inside it. */
export function cameraInto(item: MapItem, view: Viewport): Camera {
  if (item.level === 'task') return centered(item, LEVEL_ZOOM.details, view);
  const fit = fitZoom(item, view);
  // A Task's title needs two lines to say much, which 0.76 is just enough for.
  const readable = item.level === 'group' ? 0.3 : 0.76;
  // Opening a box stops short of the zoom where details show, which is for a Task that was picked.
  return startingAt(item, Math.min(MAX_HOME_ZOOM, Math.max(fit, readable)), view);
}
/**
 * The view onto a graph too large to read at once: as wide as what is drawn, at a zoom where names
 * can be read, and starting at the first project nothing blocks.
 */
function startCamera(map: WorkGraphMap, view: Viewport, highest: number): Camera {
  const { insets } = view;
  const boxes = [...map.items.values()].filter((item) => item.level === 'container');
  // The width of what the opening view can show, which is the rows at the top.
  const top = Math.min(...boxes.map((box) => box.y));
  const reach = top + freeHeight(view) / map.legibleZoom;
  const shown = boxes.filter((box) => box.y < reach);
  const across = shown.flatMap((box) => [box.x, box.x + box.width]);
  const near = Math.min(...across) - START_EDGE;
  const far = Math.max(...across) + START_EDGE;
  // All of the width where that stays readable, unless only those rows are on show.
  const whole = !view.rowsOnly && freeWidth(view) / map.width >= map.legibleZoom * WIDTH_FIRST;
  const [left, right] = whole ? [0, map.width] : [near, far];
  // Slightly smaller names are better than cutting off the last box in each row.
  const wide = Math.min(freeWidth(view) / (right - left), highest);
  const zoom = wide < map.legibleZoom * WIDTH_FIRST ? map.legibleZoom : wide;
  const slack = freeWidth(view) - (right - left) * zoom;
  const x = insets.left - left * zoom + Math.max(0, slack / 2);
  // A start is a project that holds others back and waits on none.
  const leading = new Set(map.links.map((link) => link.from));
  const waiting = new Set(
    map.links.flatMap((link) => (link.twoWay ? [link.from, link.to] : [link.to])),
  );
  const first = boxes
    .filter((box) => leading.has(box.id) && !waiting.has(box.id))
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .at(0);
  const down = first === undefined || first.y <= top ? 0 : first.y - START_EDGE;
  return { x, y: insets.top - down * zoom, zoom };
}

const between = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));

function fade(zoom: number, [start, end]: readonly [number, number]): number {
  const t = between(0, (zoom - start) / (end - start), 1);
  return t * t * (3 - 2 * t);
}

const freeWidth = ({ width, insets }: Viewport) => width - insets.left - insets.right;

const freeHeight = ({ height, insets }: Viewport) => height - insets.top - insets.bottom;

function fitZoom(size: GraphSize, view: Viewport): number {
  return Math.min(freeWidth(view) / size.width, freeHeight(view) / size.height);
}

/** Put the middle of a rectangle in the middle of the free space. */
function centered(rect: Pick<MapItem, 'x' | 'y' | 'width' | 'height'>, zoom: number, v: Viewport) {
  return {
    x: v.insets.left + freeWidth(v) / 2 - (rect.x + rect.width / 2) * zoom,
    y: v.insets.top + freeHeight(v) / 2 - (rect.y + rect.height / 2) * zoom,
    zoom,
  };
}

const sizeOf = ({ width, height }: GraphSize): GraphSize => ({ width, height });

/** A box this near the zoom that opening it gives is already open. */
const CLOSE_ENOUGH = 0.9;

/**
 * The view after an item is picked. A box opens up far enough to read what is in it, and a Task
 * comes close enough to read. What can be read already stays the size it is, and only moves if part
 * of it is hidden.
 */
export function cameraPicking(
  map: WorkGraphMap,
  item: MapItem,
  camera: Camera,
  view: Viewport,
): Camera {
  if (item.level === 'task') {
    return detailAt(map, camera.zoom).tasks > 0.5
      ? cameraShowing(item, camera, view)
      : centered(item, LEVEL_ZOOM.tasks, view);
  }
  const into = cameraInto(item, view);
  if (camera.zoom < into.zoom * CLOSE_ENOUGH) return into;
  const fits =
    item.width * camera.zoom <= freeWidth(view) && item.height * camera.zoom <= freeHeight(view);
  // Someone already looking around inside a box stays where they are.
  return fits ? cameraShowing(item, camera, view) : camera;
}

/** The levels this graph has. One that opens with readable Tasks has only the last two. */
export function levelsOf(map: WorkGraphMap, view: Viewport): readonly ZoomLevel[] {
  if (homeCamera(map, view).zoom > FADE.tasks[1]) return ['tasks', 'details'];
  return map.hasGroups
    ? ['groups', 'containers', 'tasks', 'details']
    : ['containers', 'tasks', 'details'];
}

/** The level a zoom shows. */
export function levelAt(map: WorkGraphMap, zoom: number): ZoomLevel {
  if (zoom > 1.1) return 'details';
  if (zoom > (map.compact ? FADE.compactTasks[0] : 0.49)) return 'tasks';
  return map.nested && zoom <= 0.235 ? 'groups' : 'containers';
}

/** What {@link cameraForLevel} works from. */
export interface LevelRequest {
  readonly map: WorkGraphMap;
  readonly level: ZoomLevel;
  readonly camera: Camera;
  readonly view: Viewport;
  readonly selectedId: string | null;
}

/** The view for a zoom level, centred on the selection or on whatever is closest to the middle. */
export function cameraForLevel(request: LevelRequest): Camera {
  const { map, level, camera, view, selectedId } = request;
  if (level === levelsOf(map, view)[0]) return homeCamera(map, view);
  const kind = level === 'containers' ? 'container' : 'task';
  const selected = map.items.get(selectedId ?? '');
  // A small graph opens closer than a level's usual zoom, and going to a level never zooms out of it.
  const zoom = Math.max(LEVEL_ZOOM[level], homeCamera(map, view).zoom);
  if (selected?.level === kind) return centered(selected, zoom, view);
  if (level === 'tasks') {
    // Tasks are read from the first one, so bring in a whole container and not one Task inside it.
    const container = nearest(map, 'container', camera, view);
    return container ? startingAt(container, LEVEL_ZOOM.tasks, view) : camera;
  }
  const target = nearest(map, kind, camera, view);
  return target ? aroundItem(map, target, zoom, view) : camera;
}

/** Move the least distance that brings an item fully into the free space. */
export function cameraShowing(item: MapItem, camera: Camera, view: Viewport): Camera {
  const { insets, width, height } = view;
  const shift = (start: number, size: number, low: number, high: number) => {
    if (start < low || size > high - low) return low - start;
    return start + size > high ? high - start - size : 0;
  };
  const x = item.x * camera.zoom + camera.x;
  const y = item.y * camera.zoom + camera.y;
  return {
    x: camera.x + shift(x, item.width * camera.zoom, insets.left, width - insets.right),
    y: camera.y + shift(y, item.height * camera.zoom, insets.top, height - insets.bottom),
    zoom: camera.zoom,
  };
}

/** A point part way between two views, moving along a straight line across the graph. */
export function cameraBetween(from: Camera, to: Camera, amount: number, view: GraphSize): Camera {
  if (amount >= 1) return to;
  const middle = { x: view.width / 2, y: view.height / 2 };
  const look = (camera: Camera) => ({
    x: (middle.x - camera.x) / camera.zoom,
    y: (middle.y - camera.y) / camera.zoom,
  });
  const zoom = from.zoom * (to.zoom / from.zoom) ** amount;
  const same = Math.abs(to.zoom - from.zoom) < 1e-6;
  const along = same ? amount : (1 / zoom - 1 / from.zoom) / (1 / to.zoom - 1 / from.zoom);
  const start = look(from);
  const end = look(to);
  return {
    x: middle.x - mix(start.x, end.x, along) * zoom,
    y: middle.y - mix(start.y, end.y, along) * zoom,
    zoom,
  };
}

/** The smallest visible item under a screen point, so a Task wins over the Project behind it. */
export function itemAt(
  map: WorkGraphMap,
  camera: Camera,
  at: Readonly<Record<'x' | 'y', number>>,
): MapItem | null {
  const detail = detailAt(map, camera.zoom);
  const x = (at.x - camera.x) / camera.zoom;
  const y = (at.y - camera.y) / camera.zoom;
  const shown = { group: 1, container: detail.containers, task: detail.tasks };
  let best: MapItem | null = null;
  for (const item of map.items.values()) {
    if (shown[item.level] < 0.3) continue;
    if (x < item.x || y < item.y || x > item.x + item.width || y > item.y + item.height) continue;
    if (best === null || item.width * item.height < best.width * best.height) best = item;
  }
  return best;
}

/** An item in the middle, or its whole group where that fits, which is easier to take in. */
function aroundItem(map: WorkGraphMap, item: MapItem, zoom: number, view: Viewport): Camera {
  const group = map.items.get(item.parentId ?? '');
  const whole = group !== undefined && group.width * zoom <= freeWidth(view);
  return whole ? startingAt(group, zoom, view) : centered(item, zoom, view);
}

/** Centre a box, or start at its top left, where the work begins, when it is too big to fit. */
function startingAt(item: MapItem, zoom: number, view: Viewport): Camera {
  const middle = centered(item, zoom, view);
  return {
    x: item.width * zoom > freeWidth(view) ? view.insets.left - item.x * zoom : middle.x,
    y: item.height * zoom > freeHeight(view) ? view.insets.top - item.y * zoom : middle.y,
    zoom,
  };
}

/** The item of a level closest to the middle of the view. */
function nearest(map: WorkGraphMap, level: MapItem['level'], camera: Camera, view: Viewport) {
  const x = (view.insets.left + freeWidth(view) / 2 - camera.x) / camera.zoom;
  const y = (view.insets.top + freeHeight(view) / 2 - camera.y) / camera.zoom;
  let best: MapItem | undefined;
  let distance = Infinity;
  for (const item of map.items.values()) {
    if (item.level !== level) continue;
    const away = Math.hypot(item.x + item.width / 2 - x, item.y + item.height / 2 - y);
    if (away < distance) {
      distance = away;
      best = item;
    }
  }
  return best;
}
