/**
 * What the words on the graph say, and where they go.
 *
 * @remarks
 * Text keeps one size on screen at every zoom. What changes is how much there is of it: a line is
 * shown whole or left out, so nothing is ever cut through the middle.
 */
import type { WorkGraphTask } from '@docket/work/work-graph-contract';
import type { MapItem, WorkGraphMap } from '@docket/work/work-graph-map';

import type { Camera, Detail, ZoomLevel } from './camera';
import type { WorkGraphField } from './catalog';
import { type FactBook, factRows, type TaskFact, taskFacts } from './facts';
import { indexOf } from './graph-index';
import type { Highlight } from './highlight';
import { onScreen, type ScreenRect } from './lines';
import { type GraphBoxInfo, openBlockers, type WorkGraphModel } from './model';
import { fitTitle, LINE, type TextBox, titleLinesNeeded, topPadding } from './text';

/** One label's place and strength. */
export interface LabelFrame extends ScreenRect {
  readonly opacity: number;
}

/** What labels are placed from. */
export interface LabelView {
  readonly model: WorkGraphModel;
  readonly map: WorkGraphMap;
  readonly camera: Camera;
  readonly detail: Detail;
  readonly width: number;
  readonly height: number;
  readonly highlight: Highlight | null;
  /** Where an item is on the graph, which differs from its place on the map while it slides. */
  readonly place: (item: MapItem) => ScreenRect;
}

const FADED = 0.38;

/** Below this a label cannot be seen, so it is left out. */
const VISIBLE = 0.03;

/** The least width that holds a useful part of a name. */
const NARROWEST = 72;

/** Up to one name, and how many more there are. */
export function nameList(names: readonly string[]): string | null {
  const [first, ...rest] = names;
  if (first === undefined) return null;
  return rest.length === 0 ? first : `${first} and ${String(rest.length)} more`;
}

/** The Tasks still open that block a Task, by name. */
export function blockerText(model: WorkGraphModel, taskId: string): string | null {
  return nameList(openBlockers(model, taskId).map((task) => task.title));
}

/** How far a box's contents have got, in as few words as possible. */
export function progressText(box: GraphBoxInfo): string | null {
  if (box.total === 0) return null;
  if (box.completed > 0) return `${String(box.completed)} of ${String(box.total)} done`;
  return box.total === 1 ? '1 task' : `${String(box.total)} tasks`;
}

/** The facts to show in a box. A graph divided by milestone names each milestone above its Tasks. */
export function factsUnder(
  model: WorkGraphModel,
  task: WorkGraphTask,
  facts: readonly TaskFact[],
): readonly TaskFact[] {
  if (!model.boxes.has(`milestone:${String(task.milestoneId)}`)) return facts;
  return facts.filter((fact) => fact.kind !== 'milestone');
}

/** What a Task's label is written from. */
export interface TaskWords {
  readonly model: WorkGraphModel;
  readonly book: FactBook;
  readonly task: WorkGraphTask;
  /** Whether the details are open, which already name what blocks the Task. */
  readonly selected: boolean;
}

/** A Task's words, cut to what its place on the graph has room for. */
export interface TaskFit {
  readonly titleLines: number;
  readonly blocker: string | null;
  readonly facts: readonly (readonly TaskFact[])[];
  /** The space above the words. */
  readonly padding: number;
  /** Everything, for a screen reader, whether or not there is room to show it. */
  readonly spoken: string;
}

/**
 * Fit a Task's title, what blocks it and its facts, in that order.
 *
 * @param words - The Task and where to find what it refers to.
 * @param box - The width for text, and the whole height of the label.
 */
export function fitTask({ model, book, task, selected }: TaskWords, box: TextBox): TaskFit {
  const { titleLines, spareLines } = fitTitle(task.title, box);
  const blockers = blockerText(model, task.id);
  const blockedBy = blockers === null ? null : `Blocked by ${blockers}`;
  const blocker = selected || spareLines === 0 ? null : blockedBy;
  const all = taskFacts(task, book);
  const facts = factRows(
    factsUnder(model, task, all),
    box.width,
    spareLines - (blocker === null ? 0 : 1),
  );
  const lines = titleLines + (blocker === null ? 0 : 1) + facts.length;
  return {
    titleLines,
    blocker,
    facts,
    padding: Math.round(topPadding(box.height, lines)),
    spoken: [task.title, blockedBy, ...all.map((fact) => fact.spoken)]
      .filter((part) => part !== null)
      .join('. '),
  };
}

/** What a box's label has to fit. */
export interface BoxWords {
  readonly box: GraphBoxInfo;
  readonly large: boolean;
  /** Whether the words have the whole box, because nothing is drawn in it yet. */
  readonly whole: boolean;
  /** Names of what is inside, shown while it is too small to draw. */
  readonly inside: readonly string[];
}

/** How a box's height is divided. */
export interface BoxFit {
  /** How many lines fit under the first line of the name. */
  readonly rows: number;
  /** Whether the bar under the count fits. */
  readonly bar: boolean;
  readonly names: readonly string[];
  readonly titleLines: number;
}

/** What the progress bar takes, with the space around it. */
export const BAR_HEIGHT = 12;

/** The space beside and above a box's words. */
const BOX_EDGE = { large: { side: 16, top: 12 }, small: { side: 12, top: 8 } } as const;

/** Divide a box's height between its name, its progress and the names of what it holds. */
export function fitBox({ box, large, whole, inside }: BoxWords, room: TextBox): BoxFit {
  const line = large ? LINE.heading : LINE.body;
  const edge = large ? BOX_EDGE.large : BOX_EDGE.small;
  const rows = Math.floor((room.height - 12 - line) / LINE.body);
  const used = box.total === 0 ? 0 : 1 + BAR_HEIGHT / LINE.body;
  const names = inside.slice(0, Math.max(0, Math.floor(rows - used)));
  const even = titleLinesNeeded(box.title, room.width - edge.side * 2);
  // Long words leave short lines in a box this narrow, so a name that wraps may take one more.
  const needed = even === 1 ? 1 : even + 1;
  const titleLines = whole && names.length === 0 ? Math.max(1, Math.min(3, needed, rows)) : 1;
  const under = edge.top + titleLines * line + LINE.body + BAR_HEIGHT;
  return { rows, bar: box.total > 0 && under <= room.height, names, titleLines };
}

/** Where an item is on screen, or null when it cannot be seen. */
export function frameOf(view: LabelView, item: MapItem, opacity: number): LabelFrame | null {
  const { camera, highlight } = view;
  if (opacity < VISIBLE) return null;
  const rect = view.place(item);
  const frame = {
    x: rect.x * camera.zoom + camera.x,
    y: rect.y * camera.zoom + camera.y,
    width: rect.width * camera.zoom,
    height: rect.height * camera.zoom,
  };
  if (!onScreen([frame], view)) return null;
  const strength = highlight === null || highlight.items.has(item.id) ? 1 : FADED;
  return { ...frame, opacity: opacity * strength };
}

/** A box's label, ready to draw. */
export interface PlacedBox extends BoxWords {
  readonly frame: LabelFrame;
}

/** Work out a group's or a container's label, or null when there is nothing to show. */
export function placeBox(view: LabelView, item: MapItem): PlacedBox | null {
  const { model, map, detail } = view;
  const box = model.boxes.get(item.id);
  const large = item.level === 'group';
  const frame = frameOf(view, item, large ? 1 : detail.containers);
  if (box === undefined || frame === null || frame.width < NARROWEST) return null;
  const whole = large ? detail.containers < 0.5 : detail.blocks < 0.5;
  const held = whole && large ? (indexOf(map).containersIn.get(item.id) ?? []) : [];
  return {
    box,
    large,
    whole,
    inside: held.map((other) => model.boxes.get(other.id)?.title ?? ''),
    frame: whole ? frame : headerFrame(view, item, frame),
  };
}

/** What there is to label from where the camera is. */
export interface LabelItems {
  readonly boxes: readonly MapItem[];
  readonly tasks: readonly MapItem[];
}

/** List the items whose labels may be seen. Tasks of containers off screen are left out. */
export function labelItems(view: LabelView): LabelItems {
  const { groups, containers, contents } = indexOf(view.map);
  const { detail } = view;
  return {
    boxes: detail.containers < VISIBLE ? groups : [...groups, ...containers],
    tasks:
      detail.tasks < VISIBLE
        ? []
        : containers
            .filter((item) => frameOf(view, item, 1) !== null)
            .flatMap((item) => contents.get(item.id)?.tasks ?? []),
  };
}

/** What each zoom level is called, which depends on how the graph is divided. */
export function levelLabels(groupBy: WorkGraphField | null): Readonly<Record<ZoomLevel, string>> {
  const plural = groupBy === null ? '' : pluralLabel(groupBy.label);
  return {
    groups: plural,
    containers: groupBy?.divides === 'task' ? plural : 'Projects',
    tasks: 'Tasks',
    details: 'Details',
  };
}

/** The part of a box above its contents, kept in view while the box runs off the left edge. */
function headerFrame(view: LabelView, item: MapItem, frame: LabelFrame): LabelFrame {
  const { compact } = view.map;
  const heights = compact ? { group: 100, other: 92 } : { group: 400, other: 130 };
  const world = item.level === 'group' ? heights.group : heights.other;
  const x = Math.min(Math.max(frame.x, 0), frame.x + Math.max(0, frame.width - 240));
  return {
    ...frame,
    x,
    width: Math.min(frame.x + frame.width, view.width) - x,
    height: Math.min(frame.height, Math.max(32, world * view.camera.zoom)),
  };
}

function pluralLabel(label: string): string {
  if (label.endsWith('y')) return `${label.slice(0, -1)}ies`;
  return label.endsWith('s') ? `${label}es` : `${label}s`;
}
