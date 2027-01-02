/** The shape of one dependency line, in screen pixels. Pure, so every surface can share it. */
import type { GraphPoint } from '@docket/work/work-graph-arrange';
import type { MapLevel } from '@docket/work/work-graph-map';

/** A rectangle on screen. */
export interface ScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A curve with two control points. The arrowhead points from `bendEnd` to `end`. */
export interface LineCurve {
  readonly start: GraphPoint;
  readonly bendStart: GraphPoint;
  readonly bendEnd: GraphPoint;
  readonly end: GraphPoint;
}

/** What a line joins and how closely it is being looked at. */
export interface LineInput {
  readonly from: ScreenRect;
  readonly to: ScreenRect;
  readonly level: MapLevel;
  readonly zoom: number;
  /** Sideways shift, used when another line runs the opposite way between the same two boxes. */
  readonly offset: number;
}

/** Boxes in one column that are further apart than this have something between them. */
const NEAR: Readonly<Record<MapLevel, number>> = { task: 40, container: 130, group: 280 };

/** Draw a direct line between two boxes, leaving and arriving on the sides that face each other. */
export function lineCurve(input: LineInput): LineCurve {
  const { from, to, level, zoom } = input;
  const shared = to.x < right(from) && from.x < right(to);
  const below = shared && to.y > bottom(from);
  const above = shared && from.y > bottom(to);
  if (!below && !above) return sideways(input);
  const gap = (below ? to.y - bottom(from) : from.y - bottom(to)) / zoom;
  const sameColumn = Math.abs(from.x - to.x) < from.width * 0.35;
  return gap >= NEAR[level] && sameColumn ? aroundRight(input, gap) : upOrDown(input, below);
}
/**
 * Pin the ends of a line that runs in straight runs to the sides of its boxes it leaves and enters.
 * The run at each end stays straight when the box on screen is not quite where the layout put it.
 * A box is drawn shorter than its place when it hugs what it holds, so a run that would meet empty
 * space beside it moves to where the box is.
 */
export function squareLine(
  points: readonly GraphPoint[],
  from: ScreenRect,
  to: ScreenRect,
): readonly GraphPoint[] {
  const path = withTurn(
    points.map((point) => ({ ...point })),
    from,
    to,
  );
  pin(path, from);
  path.reverse();
  pin(path, to);
  return path.reverse();
}

/** How far from a box's corner a line meets its side. */
const FROM_CORNER = 14;

/** Pin a routed line's two ends to its boxes, which keep their exact sides at any zoom. */
export function routedLine(
  route: readonly GraphPoint[],
  from: ScreenRect,
  to: ScreenRect,
): readonly GraphPoint[] {
  return [
    { x: right(from), y: down(from, 0.5) },
    ...route.slice(1, -1),
    { x: to.x, y: down(to, 0.5) },
  ];
}

/** Whether any part of a rectangle, or the space between two, can be seen. */
export function onScreen(
  rects: readonly ScreenRect[],
  size: Pick<ScreenRect, 'width' | 'height'>,
): boolean {
  const margin = 40;
  return (
    Math.min(...rects.map((rect) => rect.x)) < size.width + margin &&
    Math.min(...rects.map((rect) => rect.y)) < size.height + margin &&
    Math.max(...rects.map(right)) > -margin &&
    Math.max(...rects.map(bottom)) > -margin
  );
}

/** The height nearest to `y` at which a line meets the side of a box as it is drawn. */
function alongSide(y: number, box: ScreenRect): number {
  const inset = Math.min(FROM_CORNER, box.height / 2);
  return Math.min(Math.max(y, box.y + inset), bottom(box) - inset);
}
/** Give a single level run a step halfway when its two boxes are no longer level with each other. */
function withTurn(path: MovablePoint[], from: ScreenRect, to: ScreenRect): MovablePoint[] {
  const [first, last] = path;
  if (path.length !== 2 || first === undefined || last === undefined) return path;
  if (Math.abs(last.y - first.y) >= Math.abs(last.x - first.x)) return path;
  const [start, end] = [alongSide(first.y, from), alongSide(last.y, to)];
  if (start === end) return path;
  const x = (first.x + last.x) / 2;
  return [first, { x, y: start }, { x, y: end }, last];
}

/** A point whose place is still being settled. */
interface MovablePoint {
  x: number;
  y: number;
}

/** Move the first point of a path onto a side of a box, keeping the first run straight. */
function pin(path: MovablePoint[], box: ScreenRect): void {
  const [first, next] = path;
  if (first === undefined || next === undefined) return;
  if (Math.abs(next.y - first.y) < Math.abs(next.x - first.x)) {
    const level = path.length > 2 || alongSide(first.y, box) === first.y;
    if (level) first.y = next.y = alongSide(first.y, box);
    first.x = next.x > first.x ? right(box) : box.x;
  } else {
    first.y = next.y > first.y ? bottom(box) : box.y;
  }
}

const right = (rect: ScreenRect) => rect.x + rect.width;

const bottom = (rect: ScreenRect) => rect.y + rect.height;

const down = (rect: ScreenRect, share: number) => rect.y + rect.height * share;

/** Go around the right side of whatever sits between two boxes in one column. */
function aroundRight({ from, to, level, zoom }: LineInput, gap: number): LineCurve {
  const task = level === 'task';
  const room = Math.min(task ? 34 : 60, Math.max(task ? 18 : 26, gap * 0.1));
  const x = Math.max(right(from), right(to)) + room * Math.min(1, Math.max(zoom, 0.4)) * 1.3;
  const start = { x: right(from), y: down(from, 0.7) };
  const end = { x: right(to), y: down(to, 0.28) };
  return { start, bendStart: { x, y: start.y }, bendEnd: { x, y: end.y }, end };
}

function upOrDown({ from, to, level, offset }: LineInput, below: boolean): LineCurve {
  const left = Math.max(from.x, to.x);
  const shared = Math.min(right(from), right(to)) - left;
  const middle = shared > 40 && level !== 'task' ? left + shared / 2 + offset : null;
  const start = {
    x: middle ?? from.x + from.width / 2,
    y: below ? bottom(from) : from.y,
  };
  const end = { x: middle ?? to.x + to.width / 2, y: below ? to.y : bottom(to) };
  const pull = Math.min(Math.abs(end.y - start.y) * 0.5, 90) * (below ? 1 : -1);
  return {
    start,
    bendStart: { x: start.x, y: start.y + pull },
    bendEnd: { x: end.x, y: end.y - pull },
    end,
  };
}

function sideways({ from, to }: LineInput): LineCurve {
  const back = right(to) < from.x;
  const start = back ? { x: from.x, y: down(from, 0.7) } : { x: right(from), y: down(from, 0.5) };
  const end = back ? { x: right(to), y: down(to, 0.7) } : { x: to.x, y: down(to, 0.5) };
  const gap = back ? start.x - end.x : end.x - start.x;
  // A line needs room to turn, but a turn longer than a narrow gap would fold back on itself.
  const least = gap > 0 ? Math.min(24, gap * 0.7) : 24;
  const pull = Math.max(least, Math.abs(gap) * 0.45) * (back ? -1 : 1);
  return {
    start,
    bendStart: { x: start.x + pull, y: start.y },
    bendEnd: { x: end.x - pull, y: end.y },
    end,
  };
}
