/**
 * `components/canvas/graph-display` — the canvas's own presentation options.
 *
 * @remarks
 * Filters, grouping, and ordering are the shared view engine's concern and ride the `filter` /
 * `group` / `sort` params via `components/views/view-state-url`. What remains is presentation that
 * only a canvas has: which way the layout flows, whether the critical path is isolated, whether
 * the ready queue and minimap are shown, how far a neighbourhood reaches, and the free-text search
 * that both filters and pans the viewport.
 *
 * This is the same split the shared engine already draws between {@link
 * import('../views/field-catalog').ViewState} (the query, which a saved view persists) and
 * `ViewDisplayState` (per-viewer presentation). The graph does not reuse `ViewDisplayState` itself
 * because that type models timeline geometry — density, bars, markers, an axis scale — none of
 * which a node-link diagram has.
 */
import type { LayoutDirection } from './use-dagre-layout';

/** The smallest and largest neighbourhood radius the depth control offers. */
export const MIN_DEPTH = 1;
/** @see {@link MIN_DEPTH} */
export const MAX_DEPTH = 5;

/** The canvas's presentation options. */
export interface GraphDisplayState {
  /** Free-text title search: filters the node set *and* pans the viewport to what survives. */
  search: string;
  /** Layout flow direction. */
  direction: LayoutDirection;
  /** Isolate the critical path, softening everything off it. */
  critical: boolean;
  /** Show the ready-to-start queue panel. */
  ready: boolean;
  /**
   * Show the minimap.
   *
   * @remarks
   * Off by default. A minimap earns its space on a graph too large to hold in view; on the ten-node
   * graph the canvas usually renders it is a slab of abstracted rectangles parked over empty
   * canvas, telling the reader nothing the canvas is not already showing.
   */
  minimap: boolean;
  /** Neighbourhood radius, or null to use the scope's own depth. */
  depth: number | null;
}

/** The default presentation: left-to-right, nothing isolated, no minimap. */
export const DEFAULT_GRAPH_DISPLAY: GraphDisplayState = {
  search: '',
  direction: 'LR',
  critical: false,
  ready: false,
  minimap: false,
  depth: null,
};
