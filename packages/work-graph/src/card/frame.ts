/** The parts of the card around the graph: its heading, and what is said when there is no work. */
import type { WorkGraphCardData } from '../card-data';
import type { CardHost } from './host';

/**
 * Draw the heading.
 *
 * @param onBack - Returns to where this graph was opened from, or null when it was not opened from
 * anywhere.
 */
export function drawHeader(
  host: CardHost,
  data: WorkGraphCardData,
  onBack: (() => void) | null,
): HTMLElement {
  const { about } = data;
  const expand =
    host.fullscreen || !host.canDisplay('fullscreen')
      ? null
      : host.iconOnly('expand', 'Open full screen', () => {
          void host.requestDisplayMode('fullscreen');
        });
  const open = host.iconOnly('outward', 'Open in Docket', () => {
    host.link(data.href);
  });
  const header = host.header({
    kind: about === null ? 'org' : about.kind,
    title: about === null ? data.workspace : about.title,
    lede: progressLine(data),
    actions: [expand, open],
  });
  if (onBack === null) return header;
  const back = host.iconOnly('chevron', 'Back', onBack);
  back.classList.add('wg-back');
  header.querySelector('.title')?.prepend(back);
  return header;
}

/** Why there is nothing to draw, and what to do about it. */
export interface NothingInput {
  readonly filtered: boolean;
  readonly onClear: () => void;
  readonly onShowAll: () => void;
}

/** Say that there is no work here, with the way out. */
export function drawNothing(
  host: CardHost,
  data: WorkGraphCardData,
  { filtered, onClear, onShowAll }: NothingInput,
): HTMLElement {
  const text = filtered ? 'No work matches these filters' : 'No open work here';
  const node = host.el('div', 'wg-empty', text);
  if (filtered) node.append(host.button('Clear filters', onClear, { tonal: true }));
  else if (data.show === 'remaining') {
    node.append(host.button('Show completed', onShowAll, { tonal: true }));
  }
  return node;
}

/** How far the work has got, in one line. */
function progressLine({ counts }: WorkGraphCardData): string {
  const { remaining, completed, blocked } = counts;
  const total = remaining + completed;
  if (total === 0) return '';
  const done =
    completed > 0
      ? `${String(completed)} of ${String(total)} done`
      : `${String(total)} ${total === 1 ? 'task' : 'tasks'}`;
  return blocked === 0 ? done : `${done}, ${String(blocked)} blocked`;
}
