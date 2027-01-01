/**
 * The work graph's card, and the script other cards use to open a graph in place.
 *
 * @remarks
 * The graph itself is in `packages/work-graph/src/card`, so that it is drawn by the same code as the
 * web app's. Run `pnpm --filter @docket/api work-graph:generate` after changing it.
 */
import { appDocument } from './runtime';
import { WORK_GRAPH_CARD_SCRIPT } from './work-graph-card.generated';

/** Adds `window.docketGraph.create()` to a card's page. */
export const GRAPH_SCRIPT = WORK_GRAPH_CARD_SCRIPT;

/** The card for `view_work_graph`. */
export const WORK_GRAPH_HTML = appDocument(
  'Work graph',
  `${GRAPH_SCRIPT}\n(() => {
  const d = window.docket;
  const graph = window.docketGraph.create();
  d.onDisplayMode(() => graph.mode());
  d.onData(() => void graph.start(d.result, d.input));
})();`,
  { skeletonRows: 4 },
);
