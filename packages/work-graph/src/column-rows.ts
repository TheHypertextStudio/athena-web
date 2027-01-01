/** What each row of the column says, how tall that makes it, and the lines beside the rows. */
import type { WorkGraphTask } from '@docket/work/work-graph-contract';

import {
  blockersWithoutLine,
  type ColumnRow,
  type ColumnSection,
  type PlacedSection,
  placeSection,
  type SideLine,
} from './column';
import { nameList, progressText } from './labels';
import type { WorkGraphModel } from './model';
import { fitTitle, LINE } from './text';

/** Space between two lines, and between the lines and the rows. */
const TRACK = 10;
const GUTTER = 14;

/** Space at the screen's edges, and how far a subtask is indented. */
export const COLUMN_EDGE = 16;
export const COLUMN_INDENT = 24;
const GLYPH = 28;
const ROW_PADDING = 20;

/** What a row says, worked out before drawing because its height depends on it. */
export interface RowText {
  readonly title: string;
  readonly lines: readonly string[];
  readonly titleLines: number;
  readonly height: number;
}

/** Finds a person's name from their id. */
export type PersonName = (actorId: string) => string | null;

/** What the rows of a section are written from. */
export interface RowsInput {
  readonly model: WorkGraphModel;
  readonly section: ColumnSection;
  readonly personName: PersonName;
  /** The width of the whole column. */
  readonly width: number;
  /** The space kept clear at each side. */
  readonly edge?: number;
}

/** A section ready to draw. */
export interface SectionLayout {
  readonly placed: PlacedSection;
  readonly texts: ReadonlyMap<string, RowText>;
  /** Where words start, which leaves room for the lines. */
  readonly inset: number;
}

function taskText(task: WorkGraphTask, personName: PersonName): string {
  const person = task.assigneeId === null ? null : personName(task.assigneeId);
  return person === null ? task.statusName : `${task.statusName}, ${person}`;
}

/** Write one row's words and measure them. */
function rowText({ model, section, personName, width }: RowsInput, row: ColumnRow): RowText {
  const task = model.tasks.get(row.id);
  const box = model.boxes.get(row.id);
  const title = task?.title ?? box?.title ?? '';
  const blockers = nameList(blockersWithoutLine(model, row.id, section));
  const first = task ? taskText(task, personName) : box ? progressText(box) : null;
  const lines = [first, blockers === null ? null : `Blocked by ${blockers}`].filter(
    (line): line is string => line !== null,
  );
  const { titleLines } = fitTitle(title, {
    width: width - row.depth * COLUMN_INDENT - (task ? GLYPH : 0),
    height: 68,
  });
  const bar = box !== undefined && box.completed > 0 ? 12 : 0;
  const height = (titleLines + lines.length) * LINE.body + ROW_PADDING + bar;
  return { title, lines, titleLines, height };
}

/** Lay out one section of the column. */
export function layoutSection(input: RowsInput): SectionLayout {
  const { section, width, edge = COLUMN_EDGE } = input;
  // The number of tracks decides the width for words, and the words decide the heights.
  const { tracks } = placeSection(section, () => 1);
  const inset = tracks === 0 ? edge : tracks * TRACK + GUTTER + 8;
  const texts = new Map(
    section.rows.map((row) => [row.id, rowText({ ...input, width: width - inset - edge }, row)]),
  );
  return { placed: placeSection(section, (row) => texts.get(row.id)?.height ?? 0), texts, inset };
}

/** The path of one line: out from a row, along its track, and into the row it blocks. */
export function sidePath(line: SideLine, width: number): string {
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

/** The arrowhead at the end of a side line. */
export const sideTip = (line: SideLine, width: number): string =>
  `M ${String(width + 4)} ${String(line.endY)} l -6 -3.5 v 7 z`;
