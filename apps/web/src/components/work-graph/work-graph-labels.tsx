'use client';

/**
 * The words on the graph.
 *
 * @remarks
 * Text keeps one size on screen at every zoom. What changes is how much there is of it: a line is
 * shown whole or left out, so nothing is ever cut through the middle.
 */
import { StatusIcon } from '@docket/ui/components';
import { MaterialSymbol } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import type { WorkGraphTask, WorkGraphType } from '@docket/work/work-graph-contract';
import type { MapItem, WorkGraphMap } from '@docket/work/work-graph-map';
import { type CSSProperties, type JSX, memo } from 'react';

import { emojiFromHexcode } from '@/components/entity-display/entity-icon-glyph';
import { formatCalendarDate } from '@/lib/format-date';

import { type Camera, type Detail, detailAt } from './work-graph-camera';
import type { Highlight } from './work-graph-highlight';
import { indexOf } from './work-graph-index';
import { onScreen, type ScreenRect } from './work-graph-lines';
import type { GraphBoxInfo, WorkGraphModel } from './work-graph-model';
import { fitTitle, LINE, topPadding } from './work-graph-text';

/** Looks up what the graph refers to by id. */
export interface GraphLookups {
  readonly personName: (actorId: string) => string | null;
  readonly typeOf: (workTypeId: string) => WorkGraphType | undefined;
}

/** Props for {@link WorkGraphLabels}. */
export interface WorkGraphLabelsProps {
  readonly model: WorkGraphModel;
  readonly map: WorkGraphMap;
  readonly camera: Camera;
  readonly width: number;
  readonly height: number;
  readonly place: (item: MapItem) => ScreenRect;
  readonly highlight: Highlight | null;
  readonly selectedId: string | null;
  readonly lookups: GraphLookups;
  /** Called from the keyboard. A pointer selects through the graph itself. */
  readonly onSelect: (id: string) => void;
}

/** Props for {@link WorkTypeIcon}. */
export interface WorkTypeIconProps {
  readonly type: WorkGraphType;
}

/** The icon of a work type, for work that is more than a plain Task or Project. */
export function WorkTypeIcon({ type }: WorkTypeIconProps): JSX.Element | null {
  if (type.isBase || type.icon === null) return null;
  return type.icon.kind === 'symbol' ? (
    <span role="img" aria-label={type.name} className="flex shrink-0">
      <MaterialSymbol
        name={type.icon.name}
        className="text-on-surface-variant"
        style={{ fontSize: 18 }}
      />
    </span>
  ) : (
    <span role="img" aria-label={type.name} className="text-body-medium shrink-0">
      {emojiFromHexcode(type.icon.hexcode)}
    </span>
  );
}

/** One label's place and strength. */
interface LabelFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly opacity: number;
}

const styleOf = (frame: LabelFrame): CSSProperties => ({
  transform: `translate(${frame.x.toFixed(1)}px, ${frame.y.toFixed(1)}px)`,
  width: frame.width,
  height: frame.height,
  opacity: frame.opacity,
});

const LABEL = 'absolute top-0 left-0 flex overflow-hidden text-left focus-visible:outline-2';

/** How far a box's contents have got, in as few words as possible. */
export function progressText(box: GraphBoxInfo): string | null {
  if (box.total === 0) return null;
  if (box.completed > 0) return `${String(box.completed)} of ${String(box.total)} done`;
  return box.total === 1 ? '1 task' : `${String(box.total)} tasks`;
}

/** Props for {@link ProgressBar}. */
interface ProgressBarProps {
  readonly box: GraphBoxInfo;
}

/** How much of a box is finished. Nothing is drawn before the first Task is done. */
export function ProgressBar({ box }: ProgressBarProps): JSX.Element | null {
  if (box.completed === 0 || box.total === 0) return null;
  return (
    <span className="bg-surface-container-highest my-1 h-1 w-40 max-w-full shrink-0 overflow-hidden rounded-full">
      <span
        className="bg-state-completed block h-full"
        style={{ width: `${String((box.completed / box.total) * 100)}%` }}
      />
    </span>
  );
}

/** Props for {@link BoxLabel}. */
interface BoxLabelProps extends LabelFrame {
  readonly box: GraphBoxInfo;
  readonly large: boolean;
  /** Whether the words have the whole box, because nothing is drawn in it yet. */
  readonly whole: boolean;
  /** Names of what is inside, shown while it is too small to draw. */
  readonly inside: readonly string[];
  readonly onSelect: (id: string) => void;
}

/** Divide a box's height between its name, its progress and the names of what it holds. */
function fitBox(
  { box, large, whole, inside }: Pick<BoxLabelProps, 'box' | 'large' | 'whole' | 'inside'>,
  height: number,
) {
  const rows = Math.floor((height - 12 - (large ? LINE.heading : LINE.body)) / LINE.body);
  const used = (box.total === 0 ? 0 : 1) + (box.completed > 0 ? 0.5 : 0);
  const names = inside.slice(0, Math.max(0, Math.floor(rows - used)));
  const titleLines = whole && names.length === 0 ? Math.max(1, Math.min(3, rows)) : 1;
  return { rows, names, titleLines };
}

const BoxLabel = memo(function BoxLabel({
  box,
  large,
  whole,
  inside,
  onSelect,
  ...frame
}: BoxLabelProps): JSX.Element {
  const progress = progressText(box);
  const { rows, names, titleLines } = fitBox({ box, large, whole, inside }, frame.height);
  return (
    <button
      type="button"
      data-graph-item={box.id}
      onClick={() => {
        onSelect(box.id);
      }}
      style={styleOf(frame)}
      className={cn(LABEL, 'flex-col items-stretch', large ? 'px-4 pt-3' : 'px-3 pt-2')}
    >
      <span
        className={cn(
          'text-on-surface shrink-0',
          large ? 'text-title-medium' : 'text-title-small',
          titleLines === 1 ? 'truncate' : 'overflow-hidden',
        )}
        style={
          titleLines === 1
            ? undefined
            : { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: titleLines }
        }
      >
        {box.title}
      </span>
      {progress !== null && rows >= titleLines ? (
        <span className="text-on-surface-variant text-body-medium shrink-0 truncate">
          {progress}
        </span>
      ) : null}
      {rows >= 2 ? <ProgressBar box={box} /> : null}
      {names.map((name, index) => (
        <span
          key={`${String(index)}:${name}`}
          className="text-on-surface-variant text-body-medium shrink-0 truncate"
        >
          {name}
        </span>
      ))}
    </button>
  );
});

/** The lines under a Task's title, most useful first. */
function taskLines(
  task: WorkGraphTask,
  lookups: GraphLookups,
  blocker: string | null,
): readonly string[] {
  const person = task.assigneeId === null ? null : lookups.personName(task.assigneeId);
  return [
    blocker === null ? null : `Blocked by ${blocker}`,
    person === null ? task.statusName : `${task.statusName}, ${person}`,
    task.dueDate === null ? null : `Due ${formatCalendarDate(task.dueDate)}`,
  ].filter((line): line is string => line !== null);
}

/** Props for {@link TaskLabel}. */
interface TaskLabelProps extends LabelFrame {
  readonly task: WorkGraphTask;
  readonly type: WorkGraphType | undefined;
  readonly lines: readonly string[];
  readonly selected: boolean;
  readonly outside: boolean;
  readonly onSelect: (id: string) => void;
}

const TaskLabel = memo(function TaskLabel({
  task,
  type,
  lines,
  selected,
  outside,
  onSelect,
  ...frame
}: TaskLabelProps): JSX.Element {
  const showType = type !== undefined && !type.isBase && type.icon !== null && frame.width > 150;
  const fit = fitTitle(task.title, {
    width: frame.width - 34 - 10 - (showType ? 24 : 0),
    height: frame.height,
  });
  const extra = lines.slice(0, fit.spareLines);
  const muted = task.blocked || task.category === 'completed' || task.category === 'canceled';
  return (
    <button
      type="button"
      data-graph-item={task.id}
      aria-label={[task.title, ...lines].join('. ')}
      onClick={() => {
        onSelect(task.id);
      }}
      style={{
        ...styleOf(frame),
        paddingTop: topPadding(frame.height, fit.titleLines + extra.length),
      }}
      className={cn(
        LABEL,
        'items-start gap-2 rounded-md px-2.5',
        // The canvas draws the dashed edge of work from outside the view.
        outside ? 'bg-transparent' : 'bg-surface-container-lowest',
        selected && 'outline-primary outline-2 -outline-offset-1',
      )}
    >
      <StatusIcon type={task.category} label={task.statusName} className="mt-0.5 size-4 shrink-0" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            'text-body-medium-emphasized overflow-hidden',
            muted ? 'text-on-surface-variant' : 'text-on-surface',
          )}
          style={{
            display: '-webkit-box',
            WebkitBoxOrient: 'vertical',
            WebkitLineClamp: fit.titleLines,
          }}
        >
          {task.title}
        </span>
        {extra.map((line) => (
          <span key={line} className="text-on-surface-variant text-body-medium truncate">
            {line}
          </span>
        ))}
      </span>
      {showType ? <WorkTypeIcon type={type} /> : null}
    </button>
  );
});

/** Everything a label needs besides its own item. */
interface LabelScene extends WorkGraphLabelsProps {
  readonly detail: Detail;
}

const FADED = 0.38;

/** Where an item is on screen, or null when it cannot be seen. */
function frameOf(scene: LabelScene, item: MapItem, opacity: number): LabelFrame | null {
  const { camera, highlight } = scene;
  if (opacity < 0.03) return null;
  const rect = scene.place(item);
  const frame = {
    x: rect.x * camera.zoom + camera.x,
    y: rect.y * camera.zoom + camera.y,
    width: rect.width * camera.zoom,
    height: rect.height * camera.zoom,
  };
  if (!onScreen([frame], scene)) return null;
  const strength = highlight === null || highlight.items.has(item.id) ? 1 : FADED;
  return { ...frame, opacity: opacity * strength };
}

/** The part of a box above its contents, kept in view while the box runs off the left edge. */
function headerFrame(scene: LabelScene, item: MapItem, frame: LabelFrame): LabelFrame {
  const { compact } = scene.map;
  const world = item.level === 'group' ? (compact ? 100 : 360) : compact ? 92 : 130;
  const x = Math.min(Math.max(frame.x, 0), frame.x + Math.max(0, frame.width - 240));
  return {
    ...frame,
    x,
    width: Math.min(frame.x + frame.width, scene.width) - x,
    height: Math.min(frame.height, Math.max(32, world * scene.camera.zoom)),
  };
}

function boxLabel(scene: LabelScene, item: MapItem): JSX.Element | null {
  const { model, map, detail } = scene;
  const box = model.boxes.get(item.id);
  const group = item.level === 'group';
  const frame = frameOf(scene, item, group ? 1 : detail.containers);
  if (box === undefined || frame === null || frame.width < 72) return null;
  const closed = group ? detail.containers < 0.5 : detail.blocks < 0.5;
  const inside =
    closed && group
      ? (indexOf(map).containersIn.get(item.id) ?? []).map(
          (other) => model.boxes.get(other.id)?.title ?? '',
        )
      : NOTHING_INSIDE;
  return (
    <BoxLabel
      key={item.id}
      {...(closed ? frame : headerFrame(scene, item, frame))}
      box={box}
      large={group}
      whole={closed}
      inside={inside}
      onSelect={scene.onSelect}
    />
  );
}

const NOTHING_INSIDE: readonly string[] = [];

/** The Tasks still open that a Task waits for, by name. */
function blockerText(model: WorkGraphModel, id: string): string | null {
  const [first, ...rest] = (model.links.before.get(id) ?? []).flatMap((other) => {
    const task = model.tasks.get(other);
    return task === undefined || task.category === 'completed' || task.category === 'canceled'
      ? []
      : [task.title];
  });
  if (first === undefined) return null;
  return rest.length === 0 ? first : `${first} and ${String(rest.length)} more`;
}

function taskLabel(scene: LabelScene, item: MapItem): JSX.Element | null {
  const { model, lookups, detail } = scene;
  const task = model.tasks.get(item.id);
  const frame = frameOf(scene, item, detail.tasks);
  if (task === undefined || frame === null) return null;
  return (
    <TaskLabel
      key={item.id}
      {...frame}
      task={task}
      type={lookups.typeOf(task.workTypeId)}
      lines={taskLines(task, lookups, blockerText(model, task.id))}
      selected={scene.selectedId === item.id}
      outside={model.outside.has(item.id)}
      onSelect={scene.onSelect}
    />
  );
}

/** Draw the labels that can be seen from where the camera is. */
export function WorkGraphLabels(props: WorkGraphLabelsProps): JSX.Element {
  const scene: LabelScene = { ...props, detail: detailAt(props.map, props.camera.zoom) };
  const { groups, containers, contents } = indexOf(props.map);
  const boxes = scene.detail.containers < 0.03 ? groups : [...groups, ...containers];
  const tasks =
    scene.detail.tasks < 0.03
      ? []
      : containers
          .filter((item) => frameOf(scene, item, 1) !== null)
          .flatMap((item) => contents.get(item.id)?.tasks ?? []);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {boxes.map((item) => boxLabel(scene, item))}
      {tasks.map((item) => taskLabel(scene, item))}
    </div>
  );
}
