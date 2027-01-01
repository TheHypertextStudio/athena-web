/** Puts the graph on a card's page, where the page's own script finds it. */
import type { CardHost } from './host';
import { createWorkGraphCard, type WorkGraphCard } from './index';

declare global {
  interface Window {
    docket: CardHost;
    docketGraph: { readonly create: () => WorkGraphCard };
  }
}

window.docketGraph = { create: () => createWorkGraphCard(window.docket) };
