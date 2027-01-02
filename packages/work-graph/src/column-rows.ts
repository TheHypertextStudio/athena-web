/** What each row of the column says, how tall that makes it, and the lines beside the rows. */
import {
  blockersWithoutLine,
  type ColumnRow,
  type ColumnSection,
  type PlacedSection,
  placeSection,
  type SideLine,
} from './column';
import { type FactBook, factRows, type TaskFact, taskFacts } from './facts';
import { alsoInText, BAR_HEIGHT, factsUnder, nameList, progressText } from './labels';
import type { WorkGraphModel } from './model';
import { fitTitle, LINE } from './text';

/** Space between two lines, and between the lines and the rows. */
const TRACK = 10;
const GUTTER = 14;

/** Space at the screen's edges. */
export const COLUMN_EDGE = 16;
/** How far a subtask is indented. */
export const COLUMN_INDENT = 24;
const GLYPH = 28;
const ROW_PADDING = 20;

/** What a row says, worked out before drawing because its height depends on it. */
export interface RowText {
  readonly title: string;
  /** What is set on a Task, a line at a time. */
  readonly facts: readonly (readonly TaskFact[])[];
  /** How far a box has got, and what blocks the row where no line can show it. */
  readonly lines: readonly string[];
  /** Everything, for a screen reader. */
  readonly spoken: string;
  readonly titleLines: number;
  readonly height: number;
}

/** What the rows of a section are written from. */
export interface RowsInput {
  readonly model: WorkGraphModel;
  readonly section: ColumnSection;
  readonly book: FactBook;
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

/** The most lines of facts in a row, so that a long list stays easy to run down. */
const FACT_LINES = 2;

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

/** The arrowhead at the end of a side line, and at its start when the two block each other. */
export const sideTip = (line: SideLine, width: number): string =>
  line.twoWay
    ? `${arrowhead(line.endY, width)} ${arrowhead(line.startY, width)}`
    : arrowhead(line.endY, width);

const arrowhead = (y: number, width: number): string =>
  `M ${String(width + 4)} ${String(y)} l -6 -3.5 v 7 z`;

/** Write one row's words and measure them. */
function rowText({ model, section, book, width }: RowsInput, row: ColumnRow): RowText {
  const task = model.tasks.get(row.id);
  const box = model.boxes.get(row.id);
  const title = task?.title ?? box?.title ?? '';
  const blockers = nameList(blockersWithoutLine(model, row.id, section));
  const lines = [
    ...(box ? [progressText(box), alsoInText(box)] : []),
    blockers === null ? null : `Blocked by ${blockers}`,
  ].filter((line): line is string => line !== null);
  const room = width - row.depth * COLUMN_INDENT - (task ? GLYPH : 0);
  const { titleLines } = fitTitle(title, { width: room, height: 68 });
  const all = task ? taskFacts(task, book, model.outside.has(row.id)) : [];
  const facts = factRows(task ? factsUnder(model, task, all) : [], room, FACT_LINES);
  const bar = box !== undefined && box.completed > 0 ? BAR_HEIGHT : 0;
  // A line that names other work wraps once, so that the names can be read.
  const under = lines.reduce(
    (sum, line) => sum + fitTitle(line, { width: room, height: 2 * LINE.body + 8 }).titleLines,
    0,
  );
  const height = (titleLines + facts.length + under) * LINE.body + ROW_PADDING + bar;
  const spoken = [title, ...all.map((fact) => fact.spoken), ...lines].join('. ');
  return { title, facts, lines, spoken, titleLines, height };
}
