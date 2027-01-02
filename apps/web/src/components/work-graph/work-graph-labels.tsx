'use client';

/** The words on the graph. What they say and where they go is worked out in `@docket/work-graph/labels`. */
import { StatusIcon } from '@docket/ui/components';
import { MaterialSymbol } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import type { WorkGraphTask, WorkGraphType } from '@docket/work/work-graph-contract';
import type { MapItem } from '@docket/work/work-graph-map';
import { type CSSProperties, type JSX, memo } from 'react';

import { emojiFromHexcode } from '@/components/entity-display/entity-icon-glyph';
import { detailAt } from '@docket/work-graph/camera';
import {
  type BoxWords,
  fitBox,
  fitTask,
  frameOf,
  type LabelFrame,
  labelItems,
  type LabelView,
  placeBox,
  progressText,
} from '@docket/work-graph/labels';
import type { FactBook } from '@docket/work-graph/facts';
import type { GraphBoxInfo, WorkGraphModel } from '@docket/work-graph/model';
import { type Stub, stubsFor } from '@docket/work-graph/stubs';
import { WorkGraphFacts } from './work-graph-facts';

/** Looks up what the graph refers to by id. */
export interface GraphLookups {
  /** Where the facts of a Task find what it refers to. */
  readonly book: FactBook;
  readonly typeOf: (workTypeId: string) => WorkGraphType | undefined;
}

/** Props for {@link WorkGraphLabels}. */
export interface WorkGraphLabelsProps extends Omit<LabelView, 'detail'> {
  readonly selectedId: string | null;
  readonly lookups: GraphLookups;
  /** Called from the keyboard. A pointer selects through the graph itself. */
  readonly onSelect: (id: string) => void;
  /** Called with a Task named at the edge, to go to it. */
  readonly onJump: (id: string) => void;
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

const styleOf = (frame: LabelFrame): CSSProperties => ({
  transform: `translate(${frame.x.toFixed(1)}px, ${frame.y.toFixed(1)}px)`,
  width: frame.width,
  height: frame.height,
  opacity: frame.opacity,
});

const LABEL = 'absolute top-0 left-0 flex overflow-hidden text-left focus-visible:outline-2';

/** How much of a box is finished. Nothing is drawn until something in it is. */
export function ProgressBar({ box }: ProgressBarProps): JSX.Element | null {
  if (box.completed === 0) return null;
  return (
    <span className="bg-outline-variant my-1 h-1 w-40 max-w-full shrink-0 overflow-hidden rounded-full">
      <span
        className="bg-state-completed block h-full"
        style={{ width: `${String((box.completed / box.total) * 100)}%` }}
      />
    </span>
  );
}

/** Props for {@link ProgressBar}. */
interface ProgressBarProps {
  readonly box: GraphBoxInfo;
}

/** Props for {@link BoxLabel}. */
interface BoxLabelProps extends LabelFrame, BoxWords {
  readonly onSelect: (id: string) => void;
}

/** Hides the lines that pass behind a box's words. A faded box shows them, as it is see-through. */
const behindWords = (opacity: number, large: boolean): string | false =>
  // A group's name needs none: lines are run around the strip it sits in.
  opacity === 1 && !large && 'bg-surface-container-high';

const BoxLabel = memo(function BoxLabel({
  box,
  large,
  whole,
  inside,
  inset,
  onSelect,
  ...frame
}: BoxLabelProps): JSX.Element {
  const progress = progressText(box);
  const { bar, names, titleLines, suffix, below, also } = fitBox(
    { box, large, whole, inside, inset },
    frame,
  );
  const backing = cn('max-w-full self-start shrink-0', behindWords(frame.opacity, large));
  return (
    <button
      type="button"
      data-graph-item={box.id}
      onClick={() => {
        onSelect(box.id);
      }}
      style={{ ...styleOf(frame), paddingInline: inset }}
      className={cn(LABEL, 'flex-col items-stretch', large ? 'px-4 pt-3' : 'px-3 pt-2')}
    >
      <span
        className={cn(
          backing,
          'text-on-surface',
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
        {suffix === null ? null : (
          <span className="text-on-surface-variant text-body-medium ml-2">{suffix}</span>
        )}
      </span>
      {below ? (
        <span className="text-on-surface-variant text-body-medium flex shrink-0 justify-between gap-4">
          <span className={cn(backing, 'truncate')}>{progress}</span>
          {also === null ? null : <span className={cn(backing, 'truncate')}>{also}</span>}
        </span>
      ) : null}
      {bar ? <ProgressBar box={box} /> : null}
      {names.map((name, index) => (
        <span
          key={`${String(index)}:${name}`}
          className={cn(backing, 'text-on-surface-variant text-body-medium truncate')}
        >
          {name}
        </span>
      ))}
    </button>
  );
});

/** Props for {@link TaskLabel}. */
interface TaskLabelProps extends LabelFrame {
  readonly task: WorkGraphTask;
  readonly type: WorkGraphType | undefined;
  readonly model: WorkGraphModel;
  readonly book: FactBook;
  readonly selected: boolean;
  readonly outside: boolean;
  readonly onSelect: (id: string) => void;
}

const TaskLabel = memo(function TaskLabel({
  task,
  type,
  model,
  book,
  selected,
  outside,
  onSelect,
  ...frame
}: TaskLabelProps): JSX.Element {
  const showType = type !== undefined && !type.isBase && type.icon !== null && frame.width > 150;
  const { titleLines, blocker, blockerLines, facts, padding, spoken } = fitTask(
    { model, book, task, selected },
    { width: frame.width - 34 - 10 - (showType ? 24 : 0), height: frame.height },
  );
  const muted = task.blocked || task.category === 'completed' || task.category === 'canceled';
  return (
    <button
      type="button"
      data-graph-item={task.id}
      aria-label={spoken}
      onClick={() => {
        onSelect(task.id);
      }}
      style={{
        ...styleOf(frame),
        paddingTop: padding,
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
            WebkitLineClamp: titleLines,
          }}
        >
          {task.title}
        </span>
        <BlockerLine blocker={blocker} lines={blockerLines} />
        {facts.map((row) => (
          <WorkGraphFacts key={row[0]?.key} task={task} facts={row} />
        ))}
      </span>
      {showType ? <WorkTypeIcon type={type} /> : null}
    </button>
  );
});

/** Draw the labels that can be seen from where the camera is. */
export function WorkGraphLabels(props: WorkGraphLabelsProps): JSX.Element {
  const scene: LabelScene = { ...props, detail: detailAt(props.map, props.camera.zoom) };
  const { boxes, tasks } = labelItems(scene);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {boxes.map((item) => boxLabel(scene, item))}
      {tasks.map((item) => taskLabel(scene, item))}
      {stubsFor(scene, props.selectedId).map((stub) => (
        <EdgeName key={stub.id} stub={stub} onJump={props.onJump} />
      ))}
    </div>
  );
}

/** Props for {@link EdgeName}. */
interface EdgeNameProps {
  readonly stub: Stub;
  readonly onJump: (id: string) => void;
}

/** A linked Task that is out of view, named at the edge. Pressing it goes there. */
function EdgeName({ stub, onJump }: EdgeNameProps): JSX.Element {
  return (
    <button
      type="button"
      aria-label={stub.spoken}
      className="bg-surface-container-highest text-on-surface text-body-medium rounded-corner-lg pointer-events-auto absolute top-0 left-0 line-clamp-3 cursor-pointer px-3 py-1.5 text-left focus-visible:outline-2"
      style={{ ...styleOf({ ...stub, opacity: 1 }) }}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
      onClick={() => {
        onJump(stub.id);
      }}
    >
      {stub.text}
    </button>
  );
}

/** Props for {@link BlockerLine}. */
interface BlockerLineProps {
  readonly blocker: string | null;
  readonly lines: number;
}

/** What blocks a Task, on as many lines as it was given. */
function BlockerLine({ blocker, lines }: BlockerLineProps): JSX.Element | null {
  if (blocker === null) return null;
  return (
    <span
      className={cn(
        'text-on-surface-variant text-body-medium',
        lines > 1 ? 'line-clamp-2' : 'truncate',
      )}
    >
      {blocker}
    </span>
  );
}

/** Everything a label needs besides its own item. */
type LabelScene = LabelView & Pick<WorkGraphLabelsProps, 'lookups' | 'selectedId' | 'onSelect'>;

function boxLabel(scene: LabelScene, item: MapItem): JSX.Element | null {
  const placed = placeBox(scene, item);
  if (placed === null) return null;
  const { frame, ...words } = placed;
  return <BoxLabel key={item.id} {...frame} {...words} onSelect={scene.onSelect} />;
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
      model={model}
      book={lookups.book}
      selected={scene.selectedId === item.id}
      outside={model.outside.has(item.id)}
      onSelect={scene.onSelect}
    />
  );
}
