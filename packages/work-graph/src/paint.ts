/**
 * Paint the parts of the graph that carry no words: containers, lines, and Tasks seen from afar.
 *
 * @remarks
 * A canvas draws thousands of these in one frame, which is what lets a whole company's work pan and
 * zoom smoothly. Words are ordinary elements placed on top, so they can be read, focused and
 * selected like the rest of the app.
 */
import {
  GROUP_SIDE,
  type MapItem,
  type MapLink,
  type WorkGraphMap,
} from '@docket/work/work-graph-map';

import { type Camera, type Detail, detailAt, mix } from './camera';
import type { Highlight } from './highlight';
import { type ContainerContents, type GraphIndex, indexOf } from './graph-index';
import { type LineCurve, lineCurve, onScreen, routedLine, type ScreenRect } from './lines';
import type { WorkGraphModel } from './model';

/** Resolved colours. A canvas cannot read CSS variables, so the caller looks them up. */
export interface GraphColors {
  readonly group: string;
  readonly container: string;
  readonly open: string;
  readonly blocked: string;
  readonly completed: string;
  readonly line: string;
  readonly bright: string;
}

/** The tokens behind {@link GraphColors}. */
export const GRAPH_COLOR_TOKENS: Readonly<Record<keyof GraphColors, string>> = {
  group: '--color-surface-container-low',
  container: '--color-surface-container-high',
  open: '--color-state-started',
  blocked: '--color-outline',
  completed: '--color-state-completed',
  line: '--color-outline',
  bright: '--color-primary',
};

/** Everything one frame needs. */
export interface GraphFrame {
  readonly model: WorkGraphModel;
  readonly map: WorkGraphMap;
  readonly camera: Camera;
  readonly highlight: Highlight | null;
  readonly selectedId: string | null;
  readonly width: number;
  readonly height: number;
  /** Where each item is right now, which differs from the layout while items slide. */
  readonly place: (item: MapItem) => ScreenRect;
  /** True while items slide, when routed lines would point at the wrong places. */
  readonly moving: boolean;
}

/** How faint an item or line becomes when something unrelated is selected. */
const FADED = { item: 0.38, line: 0.14 } as const;

/**
 * Paint one frame.
 *
 * @param canvas - The canvas, which is resized to match the frame and the screen's pixel density.
 * @param frame - What to draw and from where.
 * @param colors - Resolved theme colours.
 */
export function paintWorkGraph(
  canvas: HTMLCanvasElement,
  frame: GraphFrame,
  colors: GraphColors,
): void {
  const context = canvas.getContext('2d');
  if (context === null) return;
  const density = window.devicePixelRatio || 1;
  const width = Math.round(frame.width * density);
  const height = Math.round(frame.height * density);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.setTransform(density, 0, 0, density, 0, 0);
  context.clearRect(0, 0, frame.width, frame.height);
  new Painter(context, frame, colors).paint();
}

/** Read the theme's current colours. */
export function readGraphColors(host: Element): GraphColors {
  const style = getComputedStyle(host);
  const read = (key: keyof GraphColors) => style.getPropertyValue(GRAPH_COLOR_TOKENS[key]).trim();
  return {
    group: read('group'),
    container: read('container'),
    open: read('open'),
    blocked: read('blocked'),
    completed: read('completed'),
    line: read('line'),
    bright: read('bright'),
  };
}

/** How round boxes are, in pixels. */
const CORNER = { container: 12, largest: 32 } as const;

/**
 * How round a group is. Its corner runs parallel to the corner of the container inside it, which
 * takes that container's radius and the space between the two.
 */
export function groupCorner(map: Pick<WorkGraphMap, 'compact'>, zoom: number): number {
  const side = map.compact ? GROUP_SIDE.compact : GROUP_SIDE.roomy;
  return Math.min(CORNER.largest, CORNER.container + side * zoom);
}

/** Draws one frame. A class only so that the many small steps can share the frame. */
class Painter {
  private readonly detail: Detail;
  private readonly index: GraphIndex;

  constructor(
    private readonly context: CanvasRenderingContext2D,
    private readonly frame: GraphFrame,
    private readonly colors: GraphColors,
  ) {
    this.detail = detailAt(frame.map, frame.camera.zoom);
    this.index = indexOf(frame.map);
  }

  paint(): void {
    const { map } = this.frame;
    const { index } = this;
    const { containers, containerLinks, blocks, tasks } = this.detail;
    // Lines between boxes go behind them, so that they never cross a title or a Task.
    for (const link of index.groupLinks) this.link(link, map.hasGroups ? 1 - containerLinks : 0);
    const around = groupCorner(map, this.frame.camera.zoom);
    for (const item of index.groups) this.box(item, around, this.colors.group, 1);
    for (const link of index.containerLinks) this.link(link, containerLinks * (1 - tasks));
    if (containers < 0.02) return;
    for (const item of index.containers)
      this.box(item, CORNER.container, this.colors.container, containers);
    if (blocks >= 0.02) this.contents(this.visibleContents());
  }

  /** What the containers on screen hold. While items slide, any of them may be on screen. */
  private visibleContents(): readonly ContainerContents[] {
    const { containers, contents } = this.index;
    return containers
      .filter((item) => this.frame.moving || onScreen([this.frame.place(item)], this.frame))
      .flatMap((item) => contents.get(item.id) ?? []);
  }

  private contents(seen: readonly ContainerContents[]): void {
    const { blocks, tasks } = this.detail;
    const { outside } = this.frame.model;
    const items = seen.flatMap((inside) => inside.tasks);
    for (const item of items) if (!outside.has(item.id)) this.block(item, blocks * (1 - tasks));
    // Between containers, one thicker line stands for these until Tasks can be read.
    const crossing = tasks * (this.frame.map.compact ? 0.6 : 0.8);
    if (crossing >= 0.02) for (const link of this.index.crossingLinks) this.link(link, crossing);
    for (const inside of seen) {
      for (const link of inside.links) this.link(link, mix(0.45, 1, tasks) * blocks);
      for (const item of inside.tasks) this.branch(item);
    }
    // Work from outside the view keeps its dashed edge when its words appear, and it comes after the
    // lines so that none of them crosses those words.
    for (const item of items) if (outside.has(item.id)) this.block(item, blocks);
  }

  private strength(id: string): number {
    const { highlight } = this.frame;
    return highlight === null || highlight.items.has(id) ? 1 : FADED.item;
  }

  private outline(rect: ScreenRect, radius: number): void {
    const { context } = this;
    context.beginPath();
    const corner = Math.min(radius, rect.width / 3, rect.height / 3);
    context.roundRect(rect.x, rect.y, rect.width, rect.height, corner);
  }

  private box(item: MapItem, radius: number, fill: string, alpha: number): void {
    const rect = this.frame.place(item);
    if (!onScreen([rect], this.frame)) return;
    const { context } = this;
    context.globalAlpha = alpha * this.strength(item.id);
    context.fillStyle = fill;
    this.outline(rect, radius);
    context.fill();
    context.globalAlpha = 1;
    if (item.id !== this.frame.selectedId) return;
    context.strokeStyle = this.colors.bright;
    context.lineWidth = 2;
    context.stroke();
  }

  /** A Task as a plain block, coloured by whether it can be worked on. */
  private block(item: MapItem, alpha: number): void {
    if (alpha < 0.02) return;
    const rect = this.frame.place(item);
    if (!onScreen([rect], this.frame)) return;
    const { context, colors } = this;
    context.globalAlpha = alpha * this.strength(item.id);
    this.outline(rect, mix(5, 6, this.detail.tasks));
    if (this.frame.model.outside.has(item.id)) {
      context.fillStyle = colors.container;
      context.fill();
      context.strokeStyle = colors.line;
      context.lineWidth = 1;
      context.setLineDash([4, 3]);
      context.stroke();
      context.setLineDash([]);
    } else {
      context.fillStyle = this.blockColor(item.id);
      context.fill();
    }
    context.globalAlpha = 1;
  }

  private blockColor(id: string): string {
    const task = this.frame.model.tasks.get(id);
    if (task?.category === 'completed') return this.colors.completed;
    return task?.blocked === true || task?.category === 'canceled'
      ? this.colors.blocked
      : this.colors.open;
  }

  private link(link: MapLink, alpha: number): void {
    const { map, highlight, camera } = this.frame;
    const from = map.items.get(link.from);
    const to = map.items.get(link.to);
    if (alpha < 0.02 || from === undefined || to === undefined) return;
    const ends = [this.frame.place(from), this.frame.place(to)] as const;
    if (!onScreen(ends, this.frame)) return;
    this.ink(link, alpha, highlight === null ? null : highlight.links.has(link.key));
    const head = link.level === 'task' ? mix(3, 7, this.detail.tasks) : 8;
    const route = this.frame.moving ? undefined : link.route;
    if (route !== undefined && route.length > 3) {
      const points = route.map(({ x, y }) => ({
        x: x * camera.zoom + camera.x,
        y: y * camera.zoom + camera.y,
      }));
      this.routed(routedLine(points, ...ends), head);
    } else {
      this.direct(lineCurve(this.lineEnds(link, ends)), head);
    }
    this.context.globalAlpha = 1;
  }

  /** Set the pen for a line. `bright` is null when nothing is selected. */
  private ink(link: MapLink, alpha: number, bright: boolean | null): void {
    const { context } = this;
    context.globalAlpha = alpha * (bright === false ? FADED.line : 1);
    context.strokeStyle = context.fillStyle = bright ? this.colors.bright : this.colors.line;
    const many = Math.min(3.8, 1.4 + Math.log2(link.count) * 0.6);
    const width = link.level === 'task' ? mix(1, 1.5, this.detail.tasks) : many;
    context.lineWidth = width + (bright ? 0.6 : 0);
  }

  private lineEnds(link: MapLink, [from, to]: readonly [ScreenRect, ScreenRect]) {
    const both = this.index.twoWay.has(link.key);
    const offset = both ? (link.from < link.to ? 16 : -16) : 0;
    return { from, to, level: link.level, zoom: this.frame.camera.zoom, offset };
  }

  private direct({ start, bendStart, bendEnd, end }: LineCurve, head: number): void {
    const { context } = this;
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.bezierCurveTo(bendStart.x, bendStart.y, bendEnd.x, bendEnd.y, end.x, end.y);
    context.stroke();
    this.arrow(bendEnd, end, head);
  }

  private routed(points: ReturnType<typeof routedLine>, head: number): void {
    const { context } = this;
    const [first] = points;
    const last = points.at(-1);
    const before = points.at(-2);
    if (first === undefined || last === undefined || before === undefined) return;
    context.beginPath();
    context.moveTo(first.x, first.y);
    points.slice(1, -1).forEach((point, index) => {
      const next = points[index + 2] ?? last;
      const stop = next === last ? last : { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 };
      context.quadraticCurveTo(point.x, point.y, stop.x, stop.y);
    });
    context.stroke();
    this.arrow(before, last, head);
  }

  private arrow(from: LineCurve['start'], tip: LineCurve['end'], size: number): void {
    const length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
    const x = ((tip.x - from.x) / length) * size;
    const y = ((tip.y - from.y) / length) * size;
    const { context } = this;
    context.beginPath();
    context.moveTo(tip.x, tip.y);
    context.lineTo(tip.x - x - y * 0.55, tip.y - y + x * 0.55);
    context.lineTo(tip.x - x + y * 0.55, tip.y - y - x * 0.55);
    context.fill();
  }

  /** The square line that hangs a subtask under its parent. It has no arrow: it is not an order. */
  private branch(item: MapItem): void {
    const parent = item.depth > 0 ? this.frame.map.items.get(item.parentId ?? '') : undefined;
    if (parent === undefined) return;
    const from = this.frame.place(parent);
    const to = this.frame.place(item);
    if (!onScreen([from, to], this.frame)) return;
    const { context } = this;
    const { zoom } = this.frame.camera;
    const x = from.x + 14 * zoom;
    const y = to.y + to.height / 2;
    context.globalAlpha =
      this.strength(item.id) * mix(0.5, 1, this.detail.tasks) * this.detail.blocks;
    context.strokeStyle = this.colors.line;
    context.lineWidth = mix(1, 1.5, this.detail.tasks);
    context.beginPath();
    context.moveTo(x, from.y + from.height);
    context.lineTo(x, y - 6 * zoom);
    context.quadraticCurveTo(x, y, x + 6 * zoom, y);
    context.lineTo(to.x, y);
    context.stroke();
    context.globalAlpha = 1;
  }
}
