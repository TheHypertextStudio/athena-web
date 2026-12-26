'use client';

/** The work graph on a narrow screen: one zoom level at a time, top to bottom, with lines beside. */
import { StatusIcon } from '@docket/ui/components';
import { cn } from '@docket/ui/lib/utils';
import type { WorkGraphTask } from '@docket/work/work-graph-contract';
import { type JSX, memo, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { prefersReducedMotion } from '@/lib/motion';

import {
  type ColumnLevel,
  type ColumnRow,
  type ColumnSection,
  columnSections,
  type PlacedRow,
  type PlacedSection,
  placeSection,
  type SideLine,
} from './work-graph-column-model';
import { type GraphLookups, ProgressBar, progressText, WorkTypeIcon } from './work-graph-labels';
import type { GraphBoxInfo, WorkGraphModel } from './work-graph-model';
import { fitTitle, LINE } from './work-graph-text';

/** Space between two lines, and between the lines and the rows. */
const TRACK = 10;
const GUTTER = 14;

/** Space at the screen's edges, and how far a subtask is indented. */
const EDGE = 16;
const INDENT = 24;
const GLYPH = 28;
const ROW_PADDING = 20;

/** Props for {@link WorkGraphColumn}. */
export interface WorkGraphColumnProps {
  readonly label: string;
  readonly model: WorkGraphModel;
  readonly level: ColumnLevel;
  readonly width: number;
  readonly lookups: GraphLookups;
  readonly selectedId: string | null;
  /** The box to scroll to, after zooming in on it. */
  readonly target: string | null;
  /** Zoom in on a group or a Project. */
  readonly onEnter: (boxId: string) => void;
  readonly onSelect: (id: string) => void;
}

/** What a row says, worked out before drawing because its height depends on it. */
interface RowText {
  readonly title: string;
  readonly lines: readonly string[];
  readonly titleLines: number;
  readonly height: number;
}

/** Up to two names, and how many more there are. */
function nameList(names: readonly string[]): string {
  const [first, ...rest] = names;
  if (first === undefined) return '';
  return rest.length === 0 ? first : `${first} and ${String(rest.length)} more`;
}

/** The names of what an item waits for that the lines beside it cannot show. */
function blockersElsewhere(
  model: WorkGraphModel,
  id: string,
  section: ColumnSection,
): readonly string[] {
  const here = new Set(section.rows.map((row) => row.id));
  const inside = new Set([id, ...(model.boxes.get(id)?.taskIds ?? [])]);
  const found = new Set<string>();
  for (const taskId of inside) {
    for (const other of model.links.before.get(taskId) ?? []) {
      const task = model.tasks.get(other);
      if (task === undefined || inside.has(other) || here.has(other)) continue;
      if (task.category !== 'completed' && task.category !== 'canceled') found.add(task.title);
    }
  }
  return [...found];
}

function taskText(task: WorkGraphTask, lookups: GraphLookups): string {
  const person = task.assigneeId === null ? null : lookups.personName(task.assigneeId);
  return person === null ? task.statusName : `${task.statusName}, ${person}`;
}

/** Write one row's words and measure them. */
function rowText(
  { model, lookups }: Pick<WorkGraphColumnProps, 'model' | 'lookups'>,
  section: ColumnSection,
  row: ColumnRow,
  width: number,
): RowText {
  const task = model.tasks.get(row.id);
  const box = model.boxes.get(row.id);
  const title = task?.title ?? box?.title ?? '';
  const blockers = task === undefined ? [] : blockersElsewhere(model, row.id, section);
  const first = task ? taskText(task, lookups) : box ? progressText(box) : null;
  const lines = [first, blockers.length === 0 ? null : `Blocked by ${nameList(blockers)}`].filter(
    (line): line is string => line !== null,
  );
  const { titleLines } = fitTitle(title, {
    width: width - row.depth * INDENT - (task ? GLYPH : 0),
    height: 68,
  });
  const bar = box !== undefined && box.completed > 0 ? 12 : 0;
  const height = (titleLines + lines.length) * LINE.body + ROW_PADDING + bar;
  return { title, lines, titleLines, height };
}

/** Props for {@link SideLines}. */
interface SideLinesProps {
  readonly section: PlacedSection;
  readonly width: number;
  readonly selectedId: string | null;
}

/** The path of one line: out from a row, along its track, and into the row it blocks. */
function sidePath(line: SideLine, width: number): string {
  const x = width - GUTTER / 2 - line.track * TRACK;
  const turn = Math.min(6, Math.abs(line.endY - line.startY) / 2);
  const way = line.endY > line.startY ? 1 : -1;
  return [
    `M ${String(width)} ${String(line.startY)}`,
    `H ${String(x + turn)}`,
    `Q ${String(x)} ${String(line.startY)} ${String(x)} ${String(line.startY + turn * way)}`,
    `V ${String(line.endY - turn * way)}`,
    `Q ${String(x)} ${String(line.endY)} ${String(x + turn)} ${String(line.endY)}`,
    `H ${String(width)}`,
  ].join(' ');
}

function SideLines({ section, width, selectedId }: SideLinesProps): JSX.Element | null {
  if (section.lines.length === 0) return null;
  return (
    <svg
      aria-hidden="true"
      width={width + 6}
      height={section.height}
      className="pointer-events-none absolute top-0 left-0"
    >
      {section.lines.map((line) => {
        const bright = line.from === selectedId || line.to === selectedId;
        const tip = `M ${String(width + 4)} ${String(line.endY)} l -6 -3.5 v 7 z`;
        return (
          <g
            key={line.key}
            className={cn(bright ? 'text-primary' : 'text-outline', 'transition-colors')}
          >
            <path
              d={sidePath(line, width)}
              fill="none"
              stroke="currentColor"
              strokeWidth={bright ? 2 : 1.5}
            />
            <path d={tip} fill="currentColor" />
          </g>
        );
      })}
    </svg>
  );
}

/** Props for {@link Row}. */
interface RowProps {
  readonly row: PlacedRow;
  readonly text: RowText;
  readonly inset: number;
  readonly leading: ReactNode;
  readonly trailing?: ReactNode;
  readonly quiet: boolean;
  readonly outside: boolean;
  readonly selected: boolean;
  readonly children?: ReactNode;
  readonly onPress: () => void;
}

function Row({ row, text, inset, selected, quiet, outside, ...rest }: RowProps): JSX.Element {
  const lines = text.lines.map((line, index) =>
    outside && index === 0 ? `${line}, outside this view` : line,
  );
  return (
    <button
      type="button"
      data-graph-item={row.id}
      aria-label={[text.title, ...lines].join('. ')}
      onClick={rest.onPress}
      style={{ height: row.height, paddingLeft: inset + row.depth * INDENT, paddingRight: EDGE }}
      className={cn(
        'active:bg-surface-container-high flex w-full items-start gap-2 pt-2.5 text-left transition-colors',
        selected && 'bg-surface-container-high',
      )}
    >
      {rest.leading}
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            'text-body-medium-emphasized overflow-hidden',
            quiet ? 'text-on-surface-variant' : 'text-on-surface',
          )}
          style={{
            display: '-webkit-box',
            WebkitBoxOrient: 'vertical',
            WebkitLineClamp: text.titleLines,
          }}
        >
          {text.title}
        </span>
        {lines.map((line) => (
          <span key={line} className="text-on-surface-variant text-body-medium truncate">
            {line}
          </span>
        ))}
        {rest.children}
      </span>
      {rest.trailing}
    </button>
  );
}

/** Props for {@link Section}. */
interface SectionProps extends WorkGraphColumnProps {
  readonly section: ColumnSection;
}

/** A row's usual height, to hold space for rows that are not drawn yet. */
const USUAL_ROW = 64;

/** How far beyond the screen to draw ahead of scrolling. */
const AHEAD = '1200px 0px';

/** Whether an element has come near the screen. It stays true after that. */
function useNear(): readonly [boolean, (node: HTMLElement | null) => void] {
  const [near, setNear] = useState(false);
  const [node, setNode] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (node === null || near) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return undefined;
    }
    const watcher = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { root: node.parentElement, rootMargin: AHEAD },
    );
    watcher.observe(node);
    return () => {
      watcher.disconnect();
    };
  }, [near, node]);
  return [near, setNode];
}

/** One heading and its rows, drawn when it comes near the screen. */
const Section = memo(function Section(props: SectionProps): JSX.Element {
  const { section, model } = props;
  const [near, host] = useNear();
  const heading = section.boxId === null ? undefined : model.boxes.get(section.boxId);
  return (
    <section
      ref={host}
      aria-label={heading?.title}
      data-column-section={section.boxId ?? undefined}
      style={near ? undefined : { height: section.rows.length * USUAL_ROW + 60 }}
    >
      {near && heading !== undefined ? <Heading box={heading} onSelect={props.onSelect} /> : null}
      {near ? <SectionRows {...props} /> : null}
    </section>
  );
});

function SectionRows({ section, ...props }: SectionProps): JSX.Element {
  const { model, width, lookups, selectedId } = props;
  const { placed, texts, inset } = useMemo(() => {
    // The number of tracks decides the width for words, and the words decide the heights.
    const { tracks } = placeSection(section, () => 1);
    const left = tracks === 0 ? EDGE : tracks * TRACK + GUTTER + 8;
    const words = new Map(
      section.rows.map((row) => [
        row.id,
        rowText({ model, lookups }, section, row, width - left - EDGE),
      ]),
    );
    const place = placeSection(section, (row) => words.get(row.id)?.height ?? 0);
    return { placed: place, texts: words, inset: left };
  }, [lookups, model, section, width]);
  return (
    <div className="relative" style={{ height: placed.height }}>
      <SideLines section={placed} width={inset - 8} selectedId={selectedId} />
      {placed.rows.map((row) => (
        <SectionRow key={row.id} {...props} row={row} text={texts.get(row.id)} inset={inset} />
      ))}
    </div>
  );
}

/** Props for {@link Heading}. */
interface HeadingProps {
  readonly box: GraphBoxInfo;
  readonly onSelect: (id: string) => void;
}

/** A section's heading, on a stronger tone than its rows. It opens the box's details. */
function Heading({ box, onSelect }: HeadingProps): JSX.Element {
  return (
    <button
      type="button"
      onClick={() => {
        onSelect(box.id);
      }}
      className="bg-surface-container active:bg-surface-container-highest flex min-h-14 w-full flex-col justify-center px-4 py-2 text-left"
    >
      <span className="text-on-surface text-title-small">{box.title}</span>
      <span className="text-on-surface-variant text-body-medium">{progressText(box)}</span>
      <ProgressBar box={box} />
    </button>
  );
}

/** Props for {@link SectionRow}. */
interface SectionRowProps extends WorkGraphColumnProps {
  readonly row: PlacedRow;
  readonly text: RowText | undefined;
  readonly inset: number;
}

/** A Task, or a group or container to zoom in on. */
function SectionRow({ row, text, inset, ...props }: SectionRowProps): JSX.Element | null {
  const { model, lookups, selectedId, onEnter, onSelect } = props;
  if (text === undefined) return null;
  const task = model.tasks.get(row.id);
  const box = model.boxes.get(row.id);
  const type = task === undefined ? undefined : lookups.typeOf(task.workTypeId);
  return (
    <Row
      row={row}
      text={text}
      inset={inset}
      quiet={task !== undefined && (task.blocked || task.category === 'completed')}
      outside={model.outside.has(row.id)}
      selected={selectedId === row.id}
      leading={
        task ? (
          <StatusIcon
            type={task.category}
            label={task.statusName}
            className="mt-0.5 size-4 shrink-0"
          />
        ) : null
      }
      trailing={type ? <WorkTypeIcon type={type} /> : null}
      onPress={() => {
        if (task) onSelect(row.id);
        else onEnter(row.id);
      }}
    >
      {box ? <ProgressBar box={box} /> : null}
    </Row>
  );
}

/** Draw one level of the graph as a scrolling column. */
export function WorkGraphColumn(props: WorkGraphColumnProps): JSX.Element {
  const { model, level, target, label, selectedId } = props;
  const host = useRef<HTMLDivElement>(null);
  const sections = useMemo(() => columnSections(model, level), [level, model]);
  useEffect(() => {
    const list = host.current;
    if (list === null) return;
    const section =
      target === null ? null : list.querySelector(`[data-column-section="${CSS.escape(target)}"]`);
    if (section) section.scrollIntoView({ block: 'start' });
    else list.scrollTo({ top: 0 });
    if (prefersReducedMotion()) return;
    list.animate(
      [
        { opacity: 0, scale: 0.98 },
        { opacity: 1, scale: 1 },
      ],
      {
        duration: 220,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
      },
    );
  }, [level, target]);
  useEffect(() => {
    if (selectedId === null) return;
    const row = host.current?.querySelector(`[data-graph-item="${CSS.escape(selectedId)}"]`);
    row?.scrollIntoView({
      block: 'start',
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }, [selectedId]);
  return (
    <div
      ref={host}
      role="region"
      aria-label={label}
      data-testid="work-graph"
      className={cn(
        'absolute inset-x-0 top-15 bottom-0 overflow-y-auto overscroll-contain',
        // Room to bring the last rows above the details, or above the zoom control.
        selectedId === null ? 'pb-24' : 'pb-[60vh]',
      )}
    >
      {sections.map((section) => (
        <Section key={section.boxId ?? 'all'} {...props} section={section} />
      ))}
    </div>
  );
}
