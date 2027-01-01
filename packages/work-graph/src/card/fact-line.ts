/** The facts of a Task in a card. Which ones there are, and in what order, comes from `../facts`. */
import type { WorkGraphTask } from '@docket/work/work-graph-contract';

import type { FactKind, TaskFact } from '../facts';
import type { CardHost } from './host';

/** The icon of each kind of fact, for the kinds that have one. */
const ICONS: Readonly<Partial<Record<FactKind, string>>> = {
  due: 'due',
  person: 'person',
  blocks: 'next',
  milestone: 'milestone',
  estimate: 'estimate',
};

function mark(host: CardHost, task: WorkGraphTask, { kind, color }: TaskFact): HTMLElement | null {
  if (kind === 'priority') return host.priorityGlyph(task.priority);
  if (kind === 'label') {
    const dot = host.el('span', 'wg-dot');
    dot.dataset['color'] = color;
    return dot;
  }
  const icon = ICONS[kind];
  return icon === undefined ? null : host.kindIcon(icon);
}

/** Draw facts beside each other. */
export function factLine(
  host: CardHost,
  task: WorkGraphTask,
  facts: readonly TaskFact[],
): HTMLElement {
  const line = host.el('span', 'wg-fact-line');
  for (const fact of facts) {
    const node = host.el('span', fact.late === true ? 'wg-fact wg-late' : 'wg-fact');
    const icon = mark(host, task, fact);
    if (icon !== null) node.append(icon);
    node.append(host.el('span', '', fact.text));
    line.append(node);
  }
  return line;
}
