/** Place boxes left to right by dependency, and wrap them into rows when a single line is too wide. */
import dagre from 'dagre';

/** A position in the graph's own units, which zoom never changes. */
export interface GraphPoint {
  readonly x: number;
  readonly y: number;
}

/** A box whose size is known and whose place is not. */
export interface GraphBox {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

/** One line between two boxes, from what comes first to what comes after. */
export interface GraphLink {
  readonly from: string;
  readonly to: string;
  /**
   * How many dependencies this line stands for. When boxes block each other in a loop, the lighter
   * lines are the ones drawn backwards.
   */
  readonly count?: number;
}

/** How to space boxes, and when to stop putting them side by side. */
export interface ArrangeOptions {
  readonly gapX: number;
  readonly gapY: number;
  /** Always wrap into rows no wider than this. */
  readonly wrapWidth?: number | undefined;
  /** Wrap when the natural arrangement is wider than this many times its height. */
  readonly maxAspect?: number | undefined;
}

/** Where every box went, and the bends of the lines that were routed around other boxes. */
export interface Arranged {
  readonly width: number;
  readonly height: number;
  readonly at: ReadonlyMap<string, GraphPoint>;
  /** Keyed by {@link linkKey}. Empty after wrapping, when lines are drawn directly. */
  readonly routes: ReadonlyMap<string, readonly GraphPoint[]>;
  /** How tall the row is that a box was set in. Boxes placed by their lines are left out. */
  readonly rowHeights: ReadonlyMap<string, number>;
}

/** The stable key of a line. */
export function linkKey(from: string, to: string): string {
  return `${from}>${to}`;
}

/** Lines by where they start, to find the few between some boxes without reading them all. */
export class LinkIndex {
  private readonly after = new Map<string, GraphLink[]>();

  /** @param links - Every line. */
  constructor(links: readonly GraphLink[]) {
    for (const link of links) {
      const known = this.after.get(link.from);
      if (known === undefined) this.after.set(link.from, [link]);
      else known.push(link);
    }
  }

  /** The lines whose two ends are both among `ids`. */
  among(ids: readonly string[]): GraphLink[] {
    const present = new Set(ids);
    return ids.flatMap((id) => (this.after.get(id) ?? []).filter((link) => present.has(link.to)));
  }
}

const NOTHING: Arranged = {
  width: 0,
  height: 0,
  at: new Map(),
  routes: new Map(),
  rowHeights: new Map(),
};

/** How much wider than tall a block of unconnected boxes should be. */
const LOOSE_ASPECT = 1.7;

/** Where dagre put boxes and bent lines, in the order they were given. */
interface RankedShape {
  readonly at: readonly GraphPoint[];
  readonly routes: readonly (readonly GraphPoint[])[];
}

/** Boxes and lines with their names replaced by numbers. */
interface Shape {
  readonly boxes: readonly GraphBox[];
  readonly links: readonly (readonly [from: number, to: number, weight: number])[];
  readonly options: ArrangeOptions;
}

function rankShape({ boxes, links, options }: Shape): RankedShape {
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({
    rankdir: 'LR',
    nodesep: options.gapY,
    ranksep: options.gapX,
    acyclicer: 'greedy',
  });
  graph.setDefaultEdgeLabel(() => ({}));
  const name = (index: number) => `n${String(index)}`;
  boxes.forEach(({ width, height }, index) => {
    graph.setNode(name(index), { width, height });
  });
  for (const [from, to, weight] of links) graph.setEdge(name(from), name(to), { weight });
  dagre.layout(graph);
  return {
    at: boxes.map((box, index) => {
      const node = graph.node(name(index));
      return { x: node.x - box.width / 2, y: node.y - box.height / 2 };
    }),
    routes: links.map(([from, to]) =>
      graph.edge(name(from), name(to)).points.map(({ x, y }) => ({ x, y })),
    ),
  };
}

/** How many shapes to remember. A shape is small, and most Projects share a few of them. */
const REMEMBERED = 4000;

const shapes = new Map<string, RankedShape>();

/**
 * Place boxes so that what comes first is to the left of what comes after.
 *
 * @remarks
 * Boxes with no line go in rows underneath. When the result would be too wide, every box goes in
 * rows instead, still in dependency order.
 */
export function arrangeBoxes(
  boxes: readonly GraphBox[],
  links: readonly GraphLink[],
  options: ArrangeOptions,
): Arranged {
  return arrangeEachWay(boxes, links, options, [options.wrapWidth])[0] ?? NOTHING;
}

/**
 * Place the same boxes once for each row width. See {@link arrangeBoxes}.
 *
 * @remarks
 * Working out the dependency order is the slow part, and it is the same for every width.
 */
export function arrangeEachWay(
  boxes: readonly GraphBox[],
  links: readonly GraphLink[],
  options: ArrangeOptions,
  wrapWidths: readonly (number | undefined)[],
): Arranged[] {
  if (boxes.length === 0) return wrapWidths.map(() => NOTHING);
  const linkedIds = new Set(links.flatMap((link) => [link.from, link.to]));
  const linked = boxes.filter((box) => linkedIds.has(box.id));
  const loose = boxes.filter((box) => !linkedIds.has(box.id));
  if (linked.length > MOST_RANKED)
    return wrapWidths.map((w) => flowInOrder(boxes, links, options, w));
  const ranked = rank(linked, links, options);
  return wrapWidths.map((wrapWidth) => placeRanked({ linked, loose, ranked }, options, wrapWidth));
}

/**
 * Rank a shape, or repeat the answer for one that was ranked before.
 *
 * @remarks
 * A company has thousands of Projects, and most hold a pair or a short chain of linked Tasks.
 * Remembering shapes also makes a filter or an edit fast, because most of the graph is unchanged.
 */
function rankOnce(shape: Shape): RankedShape {
  const { boxes, links, options } = shape;
  const key = [
    options.gapX,
    options.gapY,
    boxes.map((box) => `${String(box.width)}x${String(box.height)}`).join(' '),
    links.map((link) => link.join('-')).join(' '),
  ].join('|');
  const known = shapes.get(key);
  if (known !== undefined) return known;
  const ranked = rankShape(shape);
  if (shapes.size >= REMEMBERED) shapes.clear();
  shapes.set(key, ranked);
  return ranked;
}

function rank(
  boxes: readonly GraphBox[],
  links: readonly GraphLink[],
  options: ArrangeOptions,
): Arranged {
  if (boxes.length === 0) return NOTHING;
  const position = new Map(boxes.map((box, index) => [box.id, index]));
  const lines = links.flatMap((link) => {
    const from = position.get(link.from);
    const to = position.get(link.to);
    return from === undefined || to === undefined ? [] : [{ link, from, to }];
  });
  const ranked = rankOnce({
    boxes,
    links: lines.map(({ link, from, to }) => [from, to, link.count ?? 1]),
    options,
  });
  const at = new Map<string, GraphPoint>();
  let width = 0;
  let height = 0;
  boxes.forEach((box, index) => {
    const point = ranked.at[index] ?? { x: 0, y: 0 };
    at.set(box.id, point);
    width = Math.max(width, point.x + box.width);
    height = Math.max(height, point.y + box.height);
  });
  const routes = new Map(
    lines.map(({ link }, index) => [linkKey(link.from, link.to), ranked.routes[index] ?? []]),
  );
  return { width, height, at, routes, rowHeights: new Map() };
}

/** Reading order for boxes that were ranked: left to right, then top to bottom. */
function readingOrder(boxes: readonly GraphBox[], ranked: Arranged): GraphBox[] {
  const spot = (box: GraphBox) => {
    const point = ranked.at.get(box.id) ?? { x: 0, y: 0 };
    return { center: point.x + box.width / 2, y: point.y };
  };
  return [...boxes].sort((left, right) => {
    const a = spot(left);
    const b = spot(right);
    return a.center - b.center || a.y - b.y;
  });
}

/** Set boxes in rows like words in a paragraph, starting below `top`. */
function flow(boxes: readonly GraphBox[], limit: number, top: number, gap: number): Arranged {
  const at = new Map<string, GraphPoint>();
  const rowHeights = new Map<string, number>();
  let members: string[] = [];
  let x = 0;
  let y = top;
  let row = 0;
  let width = 0;
  const closeRow = (): void => {
    for (const id of members) rowHeights.set(id, row);
    members = [];
  };
  for (const box of boxes) {
    if (x > 0 && x + box.width > limit + 1) {
      closeRow();
      x = 0;
      y += row + gap;
      row = 0;
    }
    at.set(box.id, { x, y });
    members.push(box.id);
    x += box.width + gap;
    row = Math.max(row, box.height);
    width = Math.max(width, x - gap);
  }
  closeRow();
  return { width, height: y + row, at, routes: new Map(), rowHeights };
}

function looseWidth(boxes: readonly GraphBox[], gap: number): number {
  const area = boxes.reduce((sum, box) => sum + (box.width + gap) * (box.height + gap), 0);
  return Math.sqrt(area * LOOSE_ASPECT);
}

/**
 * How many linked boxes to place by their lines. Beyond this the lines cross too much to follow, no
 * screen can hold the result, and ranking takes many seconds.
 */
const MOST_RANKED = 80;

/**
 * Put ids in dependency order, for a list read from top to bottom.
 *
 * @remarks
 * Ids keep the order given wherever no line decides it. When ids block each other in a loop, the one
 * in the loop that is held back least goes first, and whatever the loop blocks comes after it.
 *
 * @param ids - What to order.
 * @param links - Lines between them. Lines to anything else are ignored.
 */
export function dependencyOrder(ids: readonly string[], links: readonly GraphLink[]): string[] {
  const waiting = new Map(ids.map((id) => [id, 0]));
  const hold = (id: string, change: number): void => {
    const count = waiting.get(id);
    if (count !== undefined) waiting.set(id, count + change);
  };
  const inside = links.filter(
    ({ from, to }) => from !== to && waiting.has(from) && waiting.has(to),
  );
  const after = new Map<string, GraphLink[]>(ids.map((id) => [id, []]));
  for (const link of inside) {
    after.get(link.from)?.push(link);
    hold(link.to, link.count ?? 1);
  }
  const order: string[] = [];
  while (waiting.size > 0) {
    const next = firstFree(waiting) ?? leastHeld(firstLoop([...waiting.keys()], inside), waiting);
    order.push(next);
    waiting.delete(next);
    for (const link of after.get(next) ?? []) hold(link.to, -(link.count ?? 1));
  }
  return order;
}

/** Rows in dependency order, for more boxes than can be ranked. */
function flowInOrder(
  boxes: readonly GraphBox[],
  links: readonly GraphLink[],
  options: ArrangeOptions,
  wrapWidth: number | undefined,
): Arranged {
  const byId = new Map(boxes.map((box) => [box.id, box]));
  const ordered = dependencyOrder([...byId.keys()], links).flatMap((id) => byId.get(id) ?? []);
  const widest = boxes.reduce((most, box) => Math.max(most, box.width), 0);
  const limit = Math.max(wrapWidth ?? looseWidth(boxes, options.gapY), widest);
  return flow(ordered, limit, 0, options.gapY);
}

/** Boxes sorted by whether a line touches them, with the linked ones ranked. */
interface RankedBoxes {
  readonly linked: readonly GraphBox[];
  readonly loose: readonly GraphBox[];
  readonly ranked: Arranged;
}

function placeRanked(
  { linked, loose, ranked }: RankedBoxes,
  options: ArrangeOptions,
  wrapWidth: number | undefined,
): Arranged {
  const tooWide =
    options.maxAspect !== undefined &&
    linked.length > 1 &&
    ranked.width > ranked.height * options.maxAspect;
  const widest = [...linked, ...loose].reduce((most, box) => Math.max(most, box.width), 0);
  if (wrapWidth !== undefined || tooWide) {
    const all = [...readingOrder(linked, ranked), ...loose];
    const limit = Math.max(wrapWidth ?? looseWidth(all, options.gapY), widest);
    return flow(all, limit, 0, options.gapY);
  }
  if (loose.length === 0) return ranked;
  const top = linked.length > 0 ? ranked.height + options.gapY * 1.4 : 0;
  const limit = Math.max(ranked.width, looseWidth(loose, options.gapY), widest);
  const rows = flow(loose, limit, top, options.gapY);
  return {
    width: Math.max(ranked.width, rows.width),
    height: rows.height,
    at: new Map([...ranked.at, ...rows.at]),
    routes: ranked.routes,
    rowHeights: rows.rowHeights,
  };
}

/** The first id that nothing holds back. */
function firstFree(waiting: ReadonlyMap<string, number>): string | undefined {
  for (const [id, count] of waiting) if (count === 0) return id;
  return undefined;
}

/** The id held back least. */
function leastHeld(ids: readonly string[], waiting: ReadonlyMap<string, number>): string {
  let best = '';
  let least = Infinity;
  for (const id of ids) {
    const count = waiting.get(id) ?? 0;
    if (count >= least) continue;
    best = id;
    least = count;
  }
  return best;
}

/** Everything that `next` leads to from `start`, and `start` itself, without going through `skip`. */
function reached(
  start: string,
  next: ReadonlyMap<string, readonly string[]>,
  skip: ReadonlySet<string>,
): ReadonlySet<string> {
  const found = new Set<string>();
  const waiting = [start];
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    if (skip.has(id) || found.has(id)) continue;
    found.add(id);
    waiting.push(...(next.get(id) ?? []));
  }
  return found;
}

/** The members of a loop that nothing outside it holds back. Everything in `ids` is held back. */
function firstLoop(ids: readonly string[], links: readonly GraphLink[]): readonly string[] {
  const here = new Set(ids);
  const after = new Map<string, string[]>(ids.map((id) => [id, []]));
  const before = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const { from, to } of links) {
    if (!here.has(from) || !here.has(to)) continue;
    after.get(from)?.push(to);
    before.get(to)?.push(from);
  }
  // Follow the lines from every id in turn. The last start not reached before leads to all the rest.
  const seen = new Set<string>();
  let start = ids[0] ?? '';
  for (const id of ids) {
    if (seen.has(id)) continue;
    start = id;
    for (const other of reached(id, after, seen)) seen.add(other);
  }
  const loop = reached(start, before, new Set());
  return ids.filter((id) => loop.has(id));
}
