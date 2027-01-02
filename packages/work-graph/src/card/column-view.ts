/** The graph as a list in a narrow card, with lines beside the rows that show what blocks what. */
import type { ColumnSection } from '../column';
import { COLUMN_INDENT, layoutSection, type RowText, sidePath, sideTip } from '../column-rows';
import { progressText } from '../labels';
import type { FactBook } from '../facts';
import type { WorkGraphModel } from '../model';
import { factLine } from './fact-line';
import type { CardHost } from './host';
import { clampedTitle, progressBar } from './map-labels';

const SVG = 'http://www.w3.org/2000/svg';

/** What the list draws. */
export interface ColumnInput {
  readonly model: WorkGraphModel;
  readonly sections: readonly ColumnSection[];
  readonly book: FactBook;
  readonly selectedId: string | null;
  readonly width: number;
  /** Show what is in a group or a Project. */
  readonly onEnter: (boxId: string) => void;
  readonly onSelect: (id: string) => void;
}

/** Draw the list. */
export function drawColumn(host: CardHost, input: ColumnInput): HTMLElement {
  const column = host.el('div', 'wg-column');
  column.append(...input.sections.map((section) => drawSection(host, input, section)));
  return column;
}

function shape(tag: string, attributes: Readonly<Record<string, string>>): SVGElement {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

type Layout = ReturnType<typeof layoutSection>;

function sideLines({ placed, inset }: Layout): SVGElement | null {
  if (placed.lines.length === 0) return null;
  const width = inset - 8;
  const size = { width: String(width + 6), height: String(placed.height) };
  const drawing = shape('svg', { ...size, class: 'wg-lines', 'aria-hidden': 'true' });
  for (const line of placed.lines) {
    drawing.append(
      shape('path', { d: sidePath(line, width), fill: 'none', stroke: 'currentColor' }),
      shape('path', { d: sideTip(line, width), fill: 'currentColor' }),
    );
  }
  return drawing;
}

interface RowInput {
  readonly id: string;
  readonly depth: number;
  readonly height: number;
  readonly text: RowText;
  readonly inset: number;
}

function drawRow(host: CardHost, input: ColumnInput, row: RowInput): HTMLElement {
  const { model } = input;
  const { text } = row;
  const task = model.tasks.get(row.id);
  const box = model.boxes.get(row.id);
  const node = host.button(
    '',
    () => {
      if (task === undefined) input.onEnter(row.id);
      else input.onSelect(row.id);
    },
    { label: text.spoken },
  );
  node.className =
    task?.blocked === true || task?.category === 'completed' ? 'wg-row wg-quiet' : 'wg-row';
  node.dataset['graphItem'] = row.id;
  node.style.height = `${String(row.height)}px`;
  node.style.paddingLeft = `${String(row.inset + row.depth * COLUMN_INDENT)}px`;
  const glyph = task === undefined ? null : host.stateGlyph(task.category);
  if (glyph !== null) node.append(glyph);
  const words = host.el('span', 'wg-words');
  words.append(clampedTitle(host, text.title, text.titleLines));
  if (task !== undefined) words.append(...text.facts.map((facts) => factLine(host, task, facts)));
  for (const line of text.lines) words.append(host.el('span', 'wg-line wg-wrap', line));
  const bar = box === undefined ? null : progressBar(host, box);
  if (bar !== null) words.append(bar);
  node.append(words);
  return node;
}

function drawSection(host: CardHost, input: ColumnInput, section: ColumnSection): HTMLElement {
  const { model, book, width } = input;
  const box = section.boxId === null ? undefined : model.boxes.get(section.boxId);
  const node = host.el('section', 'wg-section');
  if (box !== undefined) {
    node.setAttribute('aria-label', box.title);
    const heading = host.button('', () => {
      input.onSelect(box.id);
    });
    heading.className = 'wg-heading';
    heading.append(clampedTitle(host, box.title, 2));
    const progress = progressText(box);
    if (progress !== null) heading.append(host.el('span', 'wg-line', progress));
    node.append(heading);
  }
  const layout = layoutSection({ model, section, book, width, edge: 8 });
  const rows = host.el('div', 'wg-rows');
  const lines = sideLines(layout);
  if (lines !== null) rows.append(lines);
  for (const row of layout.placed.rows) {
    const text = layout.texts.get(row.id);
    if (text !== undefined)
      rows.append(drawRow(host, input, { ...row, text, inset: layout.inset }));
  }
  node.append(rows);
  return node;
}
