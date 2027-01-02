/**
 * Run each line between boxes through the gaps, in straight runs and square turns, so that no line
 * passes behind a box. Positions are in the graph's own units.
 */
import type { GraphPoint } from './work-graph-arrange';

/** Something a line may not pass through. */
export interface Obstacle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A box a line ends on, known by its id. */
export interface RouteEnd extends Obstacle {
  readonly id: string;
}

/** A line to run from one box to another. Both boxes are obstacles too. */
export interface RouteRequest {
  readonly key: string;
  readonly from: RouteEnd;
  readonly to: RouteEnd;
}

/** How far a line keeps from a box unless told otherwise. */
const CLEAR = 28;

/** How far apart lines run side by side in a gap, and how many find room beside one box. */
const LANE = 22;
const LANES = 4;

/** A sidestep up to this long is removed, and an end stays this far from its side's corners. */
const JOG = 6 * LANE;
const ON_SIDE = 12;

/** Where along a side a line may leave or arrive, the middle first. */
const ALONG = [0.5, 0.3, 0.7] as const;

/** How much longer a step counts when another line is already on it. */
const SHARED = 10;

/** What leaving or arriving off the middle of a side costs, and at a point another line uses. */
const OFF_MIDDLE = 30;
const TAKEN = 2000;

/** What a turn costs, as a length. */
const BEND = 140;

/** What crossing an unrelated line costs, as a length. */
const CROSSING = 90;

/** Beyond these the lines are too many to follow, and are drawn directly instead. */
const MOST_OBSTACLES = 200;
const MOST_LINES = 80;

/** East, south, west, north. */
const STEP = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;

/** The cost of leaving by each side, which favours reading from left to right and top to bottom. */
const LEAVE_BY = [0, 60, 160, 100] as const;
/** The cost of arriving while travelling each way. */
const ARRIVE = [0, 60, 160, 100] as const;

/**
 * Route every line around every obstacle.
 *
 * @param obstacles - Every box, including the ones the lines join.
 * @param requests - The lines, in the order they claim the gaps.
 * @param clear - How far the lines keep from the boxes, for boxes placed close together.
 * @returns the corners of each line by its key. A line with no way through is left out, as is every
 * line when there are too many boxes to follow.
 */
export function routeAround(
  obstacles: readonly Obstacle[],
  requests: readonly RouteRequest[],
  clear: number = CLEAR,
): Map<string, readonly GraphPoint[]> {
  const routes = new Map<string, readonly GraphPoint[]>();
  if (obstacles.length > MOST_OBSTACLES || requests.length > MOST_LINES) return routes;
  const grid = new Grid(obstacles, clear);
  const used: Used = new Set();
  for (const request of requests) {
    const found = new Search(grid, used, request).run();
    if (found !== null) routes.set(request.key, traced(grid, used, found, request));
  }
  return routes;
}

/** A side of a box: the point on it, the point a step away, and the way out. */
interface Port {
  readonly on: GraphPoint;
  readonly stub: GraphPoint;
  readonly way: number;
  /** What using it costs before any other line has. */
  readonly extra: number;
}

function ports(box: Obstacle, clear: number): Port[] {
  return ALONG.flatMap((share) => {
    const x = box.x + box.width * share;
    const y = box.y + box.height * share;
    const sides = [
      { x: box.x + box.width, y },
      { x, y: box.y + box.height },
      { x: box.x, y },
      { x, y: box.y },
    ];
    return sides.map((on, way) => {
      const [dx, dy] = STEP[way] ?? STEP[0];
      const stub = { x: on.x + dx * clear, y: on.y + dy * clear };
      return { on, way, stub, extra: share === 0.5 ? 0 : OFF_MIDDLE };
    });
  });
}

const unique = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

/** The runs every box needs: the one a line leaves it by on each side, and one to each port. */
const neededBeside = (start: number, end: number, clear: number): number[] => [
  start - clear,
  end + clear,
  ...ALONG.map((share) => start + (end - start) * share),
];

/** Further runs beside a box, for lines that would otherwise share one. */
const spareBeside = (start: number, end: number, clear: number): number[] =>
  Array.from({ length: LANES - 1 }, (_, lane) => [
    start - clear - (lane + 1) * LANE,
    end + clear + (lane + 1) * LANE,
  ]).flat();

/** The runs along one axis. A spare one too close to another to be told apart is left out. */
function runs(spans: readonly (readonly [number, number])[], clear: number): number[] {
  const kept = unique(spans.flatMap(([start, end]) => neededBeside(start, end, clear)));
  for (const spare of unique(spans.flatMap(([start, end]) => spareBeside(start, end, clear)))) {
    if (kept.every((run) => Math.abs(run - spare) >= LANE - 2)) kept.push(spare);
  }
  return unique(kept);
}

/** The lines a route may follow: several beside every side of every box, and one to each port. */
class Grid {
  readonly xs: readonly number[];
  readonly ys: readonly number[];

  constructor(
    private readonly obstacles: readonly Obstacle[],
    readonly clear: number,
  ) {
    this.xs = runs(
      obstacles.map((o) => [o.x, o.x + o.width] as const),
      clear,
    );
    // No line runs above the first row. Toolbars float there.
    const first = Math.min(...obstacles.map((o) => o.y));
    this.ys = runs(
      obstacles.map((o) => [o.y, o.y + o.height] as const),
      clear,
    ).filter((y) => y >= first);
  }

  point(node: number): GraphPoint {
    const columns = this.xs.length;
    return { x: this.xs[node % columns] ?? 0, y: this.ys[Math.floor(node / columns)] ?? 0 };
  }

  node({ x, y }: GraphPoint): number {
    return this.ys.indexOf(y) * this.xs.length + this.xs.indexOf(x);
  }

  /** Whether a node is outside every box, where a line would run past the edge of the graph. */
  outside(node: number): boolean {
    const { x, y } = this.point(node);
    return (
      this.obstacles.every((o) => x < o.x) ||
      this.obstacles.every((o) => x > o.x + o.width) ||
      this.obstacles.every((o) => y < o.y) ||
      this.obstacles.every((o) => y > o.y + o.height)
    );
  }

  /** The next node one step away, or null off the grid. */
  next(node: number, way: number): number | null {
    const columns = this.xs.length;
    const [dx, dy] = STEP[way] ?? STEP[0];
    const column = (node % columns) + dx;
    const row = Math.floor(node / columns) + dy;
    if (column < 0 || column >= columns || row < 0 || row >= this.ys.length) return null;
    return row * columns + column;
  }

  /** Whether the straight run between two points stays clear of every box. */
  open(a: GraphPoint, b: GraphPoint): boolean {
    const keep = this.clear / 2;
    return this.obstacles.every(
      (o) =>
        Math.max(a.x, b.x) <= o.x - keep ||
        Math.min(a.x, b.x) >= o.x + o.width + keep ||
        Math.max(a.y, b.y) <= o.y - keep ||
        Math.min(a.y, b.y) >= o.y + o.height + keep,
    );
  }
}

/** A place reached while searching: a node and the way the line was going. */
interface Reached {
  readonly node: number;
  readonly way: number;
  readonly cost: number;
  readonly before: Reached | null;
  /** The port the route left by. */
  readonly start: Port;
  /** Set on the last step, into the target. */
  readonly end: Port | null;
}

/** Cheapest first. */
class Queue {
  private readonly heap: Reached[] = [];

  push(item: Reached): void {
    const { heap } = this;
    let at = heap.push(item) - 1;
    while (at > 0) {
      const above = (at - 1) >> 1;
      const parent = heap[above];
      if (parent === undefined || parent.cost <= item.cost) break;
      heap[at] = parent;
      at = above;
    }
    heap[at] = item;
  }

  pop(): Reached | undefined {
    const { heap } = this;
    const first = heap[0];
    const last = heap.pop();
    if (last === undefined || heap.length === 0) return first;
    let at = 0;
    for (;;) {
      let below = at * 2 + 1;
      const right = heap[below + 1];
      if (right !== undefined && right.cost < (heap[below]?.cost ?? Infinity)) below += 1;
      const child = heap[below];
      if (child === undefined || child.cost >= last.cost) break;
      heap[at] = child;
      at = below;
    }
    heap[at] = last;
    return first;
  }
}

/** The steps lines already run along, the nodes they cross, and the ports they use. */
type Used = Set<string>;

const stepKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
/** A node as crossed by a line going one way: east or west, or north or south. */
const nodeKey = (node: number, way: number) => `${node}/${way % 2}`;
const portKey = ({ on }: Port) => `${on.x},${on.y}`;

/** One search from a box to another. */
class Search {
  private readonly queue = new Queue();
  private readonly done = new Set<number>();
  private readonly goals: ReadonlyMap<number, Port>;

  constructor(
    private readonly grid: Grid,
    private readonly used: Used,
    private readonly request: RouteRequest,
  ) {
    const open = (port: Port) => grid.open(port.stub, port.stub);
    this.goals = new Map(
      ports(request.to, grid.clear)
        .filter(open)
        .map((port) => [grid.node(port.stub), port]),
    );
    for (const start of ports(request.from, grid.clear).filter(open)) {
      this.queue.push({
        node: grid.node(start.stub),
        way: start.way,
        cost: (LEAVE_BY[start.way] ?? 0) + this.portCost(start),
        before: null,
        start,
        end: null,
      });
    }
  }

  run(): Reached | null {
    for (let at = this.queue.pop(); at !== undefined; at = this.queue.pop()) {
      if (at.end !== null) return at;
      const state = at.node * STEP.length + at.way;
      if (this.done.has(state)) continue;
      this.done.add(state);
      this.arrive(at);
      for (let way = 0; way < STEP.length; way += 1) this.step(at, way);
    }
    return null;
  }

  private arrive(at: Reached): void {
    const end = this.goals.get(at.node);
    if (end === undefined) return;
    const inward = (end.way + 2) % STEP.length;
    if (inward === (at.way + 2) % STEP.length) return;
    const turn = inward === at.way ? 0 : BEND;
    const cost = at.cost + turn + (ARRIVE[inward] ?? 0) + this.portCost(end);
    this.queue.push({ ...at, cost, before: at, end });
  }

  private portCost(port: Port): number {
    return port.extra + (this.used.has(portKey(port)) ? TAKEN : 0);
  }

  /** How much longer a step counts when it runs past the edge of the graph. */
  private edge(node: number): number {
    return this.grid.outside(node) ? 6 : 1;
  }

  private step(at: Reached, way: number): void {
    // A line never turns straight back on itself.
    if (way === (at.way + 2) % STEP.length) return;
    const node = this.grid.next(at.node, way);
    if (node === null) return;
    const from = this.grid.point(at.node);
    const to = this.grid.point(node);
    if (!this.grid.open(from, to)) return;
    const length = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
    // Two lines on one run cannot be told apart.
    const slow = this.used.has(stepKey(at.node, node)) ? SHARED : this.edge(node);
    const crossing = this.used.has(nodeKey(node, way + 1)) ? CROSSING : 0;
    const cost = at.cost + length * slow + crossing + (way === at.way ? 0 : BEND);
    this.queue.push({ ...at, node, way, cost, before: at });
  }
}

/** Leave out points in the middle of a straight run. */
function corners(points: readonly GraphPoint[]): GraphPoint[] {
  return points.filter((point, index) => {
    const before = points[index - 1];
    const after = points[index + 1];
    if (before === undefined || after === undefined) return true;
    const straight =
      (before.x === point.x && point.x === after.x) ||
      (before.y === point.y && point.y === after.y);
    return !straight;
  });
}

function traced(grid: Grid, used: Used, found: Reached, ends: RouteRequest): GraphPoint[] {
  const nodes: number[] = [];
  for (let at = found.before; at !== null; at = at.before) nodes.unshift(at.node);
  nodes.forEach((node, index) => {
    const next = nodes[index + 1];
    if (next === undefined) return;
    const way = Math.abs(next - node) === 1 ? 0 : 1;
    for (const key of [stepKey(node, next), nodeKey(node, way), nodeKey(next, way)]) used.add(key);
  });
  used.add(portKey(found.start));
  if (found.end !== null) used.add(portKey(found.end));
  const end = found.end?.on ?? found.start.on;
  const points = corners([found.start.on, ...nodes.map((node) => grid.point(node)), end]);
  return unjogged(unjogged(points, ends.to).reverse(), ends.from).reverse();
}

/**
 * Drop a small sidestep just before the end of a line, by moving the end along its box side to meet
 * the run before it. Two ports on different boxes rarely align exactly.
 */
function unjogged(points: GraphPoint[], box: Obstacle): GraphPoint[] {
  const [end, corner, turn] = [points.at(-1), points.at(-2), points.at(-3)];
  if (points.length < 4 || end === undefined || corner === undefined || turn === undefined) {
    return points;
  }
  const along = end.x === corner.x ? 'x' : 'y';
  if (Math.abs(corner[along] - turn[along]) > JOG) return points;
  const [start, size] = along === 'x' ? [box.x, box.width] : [box.y, box.height];
  if (turn[along] < start + ON_SIDE || turn[along] > start + size - ON_SIDE) return points;
  return corners([...points.slice(0, -2), { ...end, [along]: turn[along] }]);
}
