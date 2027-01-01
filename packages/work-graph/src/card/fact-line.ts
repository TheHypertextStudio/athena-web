/** The facts of a Task in a card. Which ones there are, and in what order, comes from `../facts`. */
import type { WorkGraphTask } from '@docket/work/work-graph-contract';

import type { FactKind, TaskFact } from '../facts';
import type { CardHost } from './host';

/** A fact, or what a Task belongs to, which only its details say. */
export interface CardFact extends Omit<TaskFact, 'kind'> {
  readonly kind: FactKind | 'project' | 'type';
}

/** The icon of each kind of fact, for the kinds that have one. */
const ICONS: Readonly<Partial<Record<CardFact['kind'], string>>> = {
  due: 'due',
  person: 'person',
  blocks: 'next',
  milestone: 'milestone',
  estimate: 'estimate',
  project: 'project',
};

/** Draw facts beside each other. The Task's status mark is beside its title, so its status has none. */
export function factLine(
  host: CardHost,
  task: WorkGraphTask,
  facts: readonly TaskFact[],
): HTMLElement {
  const line = host.el('span', 'wg-fact-line');
  line.append(...facts.map((fact) => drawFact(fact, host, mark(host, task, fact))));
  return line;
}

/**
 * Draw facts in columns, for details. Every one has its mark, so their words line up too.
 *
 * @remarks
 * Gemini does not allow a line that scrolls inside a card, so the facts take as many rows as they need.
 * The Project's name can be long and there can be many labels, so each has rows of its own.
 */
export function factGrid(
  host: CardHost,
  task: WorkGraphTask,
  facts: readonly CardFact[],
): HTMLElement {
  const all = host.el('div', 'wg-facts wg-fact-rows');
  const grid = host.el('div', 'wg-fact-grid');
  const labels = host.el('div', 'wg-fact-labels');
  all.append(grid);
  for (const fact of facts) {
    const icon = fact.kind === 'status' ? host.stateGlyph(task.category) : mark(host, task, fact);
    const place = fact.kind === 'project' ? all : fact.kind === 'label' ? labels : grid;
    place.append(drawFact(fact, host, icon));
  }
  if (labels.childElementCount > 0) all.append(labels);
  return all;
}

function mark(host: CardHost, task: WorkGraphTask, { kind, color }: CardFact): HTMLElement | null {
  if (kind === 'priority') return host.priorityGlyph(task.priority);
  if (kind === 'label') {
    const dot = host.el('span', 'wg-dot');
    dot.dataset['color'] = color;
    return dot;
  }
  const icon = ICONS[kind];
  return icon === undefined ? null : host.kindIcon(icon);
}

function drawFact(fact: CardFact, host: CardHost, icon: HTMLElement | null): HTMLElement {
  const node = host.el('span', fact.late === true ? 'wg-fact wg-late' : 'wg-fact');
  if (icon !== null) node.append(icon);
  node.append(host.el('span', '', fact.text));
  return node;
}
