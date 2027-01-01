/** Puts the graph on a card's page, where the page's own script finds it. */
import type { CardHost } from './host';
import { createWorkGraphCard, type WorkGraphCard } from './index';

/** What the page script calls to put a graph on the page. */
interface WorkGraphFactory {
  readonly create: () => WorkGraphCard;
}

declare global {
  interface Window {
    docket: CardHost;
    docketGraph: WorkGraphFactory;
  }
}

window.docketGraph = { create: () => createWorkGraphCard(window.docket) };
