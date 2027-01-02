/**
 * What the words on the graph say, and where they go.
 *
 * @remarks
 * Text keeps one size on screen at every zoom. What changes is how much there is of it: a line is
 * shown whole or left out, so nothing is ever cut through the middle.
 */
import type { WorkGraphTask } from '@docket/work/work-graph-contract';
import { headerPixels } from '@docket/work/work-graph-header';
import { GROUP_SIDE, type MapItem, type WorkGraphMap } from '@docket/work/work-graph-map';

import { GROUP_HEADER, GROUP_KEPT, hugged } from './hug';
import type { Camera, Detail, Insets, ZoomLevel } from './camera';
import type { WorkGraphField } from './catalog';
import { type FactBook, factRows, type TaskFact, taskFacts } from './facts';
import { indexOf } from './graph-index';
import type { Highlight } from './highlight';
import { onScreen, type ScreenRect } from './lines';
import { type GraphBoxInfo, openBlockers, type WorkGraphModel } from './model';
import { fitTitle, LINE, type TextBox, titleWidth, topPadding } from './text';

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
  /** What toolbars and panels cover at each edge. */
  readonly insets?: Insets | undefined;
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

/** The other Initiatives of a Project, for the box it is drawn in: by name where that fits. */
export function alsoInText(box: GraphBoxInfo, width = Infinity): string | null {
  const names = box.alsoIn ?? [];
  const count = `${String(names.length)} other initiative${names.length === 1 ? '' : 's'}`;
  const ways = names.length === 0 ? [] : [`Also in ${names.join(', ')}`, `Also in ${count}`];
  return ways.find((text) => titleWidth(text) <= width) ?? null;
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
  /** How many lines the blocker line may take. */
  readonly blockerLines: number;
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
  const said =
    selected || spareLines === 0 || blockedBy === null
      ? null
      : fitBlocker(blockedBy, openBlockers(model, task.id).length, box.width, spareLines);
  const blocker = said?.text ?? null;
  const blockerLines = said?.lines ?? 0;
  const all = taskFacts(task, book);
  const facts = factRows(factsUnder(model, task, all), box.width, spareLines - blockerLines);
  const lines = titleLines + blockerLines + facts.length;
  return {
    titleLines,
    blocker,
    blockerLines,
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
  /** The space at each side of the words, in pixels. */
  readonly inset?: number | undefined;
}

/** How a box's height is divided. */
export interface BoxFit {
  /** Whether the bar under the count fits. */
  readonly bar: boolean;
  readonly names: readonly string[];
  readonly titleLines: number;
  /** The progress to run on after the name, when the header is one line and both fit on it. */
  readonly suffix: string | null;
  /** Whether the progress has a line of its own under the name. */
  readonly below: boolean;
  /** The other groups it belongs to, at the end of the progress line when both fit whole. */
  readonly also: string | null;
}

/** What the progress bar takes, with the space around it. */
export const BAR_HEIGHT = 12;

/** Whether a box with finished work has room for the bar under its words. */
const barFits = (box: GraphBoxInfo, words: number, height: number) =>
  box.completed > 0 && words + BAR_HEIGHT <= height;

/** The space at each side of a box's words, where the caller gives none. */
const SIDE = { large: 16, small: 12 } as const;

/** The least space at a side, where the box is drawn very small. */
const LEAST_SIDE = 8;

/** The least space between the progress and what ends its line. */
const BETWEEN = 16;

/** A group's name is set in larger type than the one the width is measured in. */
const nameWidth = (width: number, large: boolean, side: number = large ? SIDE.large : SIDE.small) =>
  (width - side * 2) / (large ? 1.15 : 1);

/** Where a box's words start, so they share a left edge with what the box holds. */
function sideOf({ map, camera }: LabelView, large: boolean): number {
  const group = map.compact ? GROUP_SIDE.compact : GROUP_SIDE.roomy;
  return Math.max(LEAST_SIDE, (large ? group : map.containerInset) * camera.zoom);
}

/** The space above a box's words. */
const BOX_TOP = { large: 12, small: 8 } as const;

/**
 * Divide a box's height between its name, its progress and the names of what it holds.
 *
 * @remarks
 * The count has a line of its own under the name, with the bar under it where that fits, and the
 * name wraps into as many of the other lines as it needs, up to four. Only a box one line tall puts
 * the count on the name's line, and only if both fit whole.
 */
export function fitBox(words: BoxWords, frame: TextBox): BoxFit {
  const { box, large, whole, inside } = words;
  const titleLine = large ? LINE.heading : LINE.body;
  const total = 1 + Math.max(0, Math.floor((frame.height - 6 - titleLine) / LINE.body));
  const width = nameWidth(frame.width, large, words.inset);
  const space = { width, height: total * LINE.body + 8 };
  const progress = progressText(box);
  const also = alsoBeside(box, progress, width);
  const below = (progress !== null || also !== null) && total > 1;
  const titleLines = Math.min(fitTitle(box.title, space, 4).titleLines, total - (below ? 1 : 0));
  const used = box.completed === 0 ? 0 : 1 + BAR_HEIGHT / LINE.body;
  const room = whole ? Math.max(0, Math.floor(total - titleLines - used)) : 0;
  const top = large ? BOX_TOP.large : BOX_TOP.small;
  const lines = titleLines * titleLine + (below ? LINE.body : 0);
  return {
    bar: barFits(box, top + lines, frame.height),
    names: inside.slice(0, room),
    titleLines,
    suffix: total === 1 ? joinedTo(box.title, progress, width) : null,
    below,
    also: below ? also : null,
  };
}

/** Where an item is on screen, or null when it cannot be seen. */
export function frameOf(view: LabelView, item: MapItem, opacity: number): LabelFrame | null {
  const { camera, highlight } = view;
  if (opacity < VISIBLE) return null;
  const rect = view.place(item);
  const frame = hugged(
    {
      x: rect.x * camera.zoom + camera.x,
      y: rect.y * camera.zoom + camera.y,
      width: rect.width * camera.zoom,
      height: rect.height * camera.zoom,
    },
    view.map,
    item,
    camera.zoom,
  );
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
    inset: sideOf(view, large),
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

/** The other Initiatives, in what the progress leaves free on its line. */
function alsoBeside(box: GraphBoxInfo, progress: string | null, width: number): string | null {
  return alsoInText(box, width - (progress === null ? 0 : titleWidth(progress) + BETWEEN));
}

/** The progress, where the only line there is holds it after the name. */
function joinedTo(title: string, progress: string | null, width: number): string | null {
  return progress !== null && titleWidth(`${title}  ${progress}`) <= width ? progress : null;
}

/** The part of a box above its contents, kept in view while the box runs off the left edge. */
function headerFrame(view: LabelView, item: MapItem, frame: LabelFrame): LabelFrame {
  const level = item.level === 'group' ? 'group' : 'container';
  const group = view.map.compact ? GROUP_HEADER.compact : GROUP_HEADER.roomy;
  const units = level === 'group' ? group : view.map.containerHeader;
  const x = Math.min(Math.max(frame.x, 0), frame.x + Math.max(0, frame.width - 240));
  return {
    ...frame,
    x,
    // A box running off the right keeps its words whole and lets the screen's edge cover them.
    width: Math.max(
      Math.min(frame.x + frame.width, view.width) - x,
      Math.min(frame.x + frame.width - x, 240),
    ),
    height: Math.min(
      frame.height,
      level === 'group' ? GROUP_KEPT : headerPixels(view.map, view.camera.zoom),
      Math.max(32, units * view.camera.zoom),
    ),
  };
}

/**
 * Say what blocks a Task without cutting a name short: on one line, wrapped onto a second where
 * there is one to spare, and otherwise as a count, which the details name in full.
 */
function fitBlocker(blockedBy: string, count: number, width: number, spareLines: number) {
  const share = titleWidth(blockedBy) / Math.max(1, width);
  if (share <= 1) return { text: blockedBy, lines: 1 };
  // Words do not fill a line exactly, so a second line holds a little less than the first.
  if (spareLines >= 2 && share <= 1.85) return { text: blockedBy, lines: 2 };
  return {
    text: count === 1 ? 'Blocked by 1 task' : `Blocked by ${String(count)} tasks`,
    lines: 1,
  };
}

function pluralLabel(label: string): string {
  if (label.endsWith('y')) return `${label.slice(0, -1)}ies`;
  return label.endsWith('s') ? `${label}es` : `${label}s`;
}
