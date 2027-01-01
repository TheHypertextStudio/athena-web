/** The work graph for a card's page. `scripts/work-graph-card-policy.ts` in the API bundles this. */
import { WorkGraphCard } from './card';
import type { CardHost } from './host';
import { WORK_GRAPH_CARD_CSS } from './style';

export type { CardScope, OpenRequest } from './card';
export { WorkGraphCard } from './card';
export type { CardHost, ToolResult } from './host';

/** Add the graph's styles to the page and make a graph for it. */
export function createWorkGraphCard(host: CardHost): WorkGraphCard {
  const style = document.createElement('style');
  style.textContent = WORK_GRAPH_CARD_CSS;
  document.head.append(style);
  const card = new WorkGraphCard(host);
  let waiting = 0;
  window.addEventListener('resize', () => {
    window.cancelAnimationFrame(waiting);
    waiting = window.requestAnimationFrame(() => {
      card.mode();
    });
  });
  return card;
}
