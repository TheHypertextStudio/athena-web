/** Judge arrangements by how well they use the shape of the view. */
import type { GraphBox } from './work-graph-arrange';
import type { GraphSize } from './work-graph-map';

/** How far a single-screen graph may be enlarged. */
const MAX_FIT = 1.05;

/** Row widths to try, against the width that would give rows the shape of the view. */
export const SHAPE_FACTORS = [0.9, 1, 1.15, 1.3, 1.5, 1.7, 2, 2.4] as const;

/** How large an arrangement appears once it is fitted to the view. */
export function fitScale(size: GraphSize, view: GraphSize): number {
  return Math.min(view.width / size.width, view.height / size.height, MAX_FIT);
}

/** The row width that would give boxes about the shape of the view, times `factor`. */
export function shapedWidth(boxes: readonly GraphBox[], view: GraphSize, factor: number): number {
  const area = boxes.reduce((sum, box) => sum + box.width * box.height, 0);
  return Math.sqrt((area * view.width) / view.height) * factor;
}

/** Row widths to try so that no side of the view is left empty. */
export function shapedLikeView(boxes: readonly GraphBox[], view: GraphSize): number[] {
  return SHAPE_FACTORS.map((factor) => shapedWidth(boxes, view, factor));
}

/** Arrangements that appear at least this near to the largest are judged by how much they fill. */
const NEARLY_AS_LARGE = 0.97;

/**
 * Keep the arrangement that follows the arrows unless one in rows is clearly better.
 *
 * @remarks
 * Rows win by appearing clearly larger, or by appearing about as large while covering much more of
 * the view, which leaves less of it empty. Following the arrows reads better, so either has to be by
 * a clear margin.
 */
export function betterFit<Placed extends { readonly arranged: GraphSize }>(
  arrows: Placed,
  rows: readonly Placed[],
  view: GraphSize,
): Placed {
  const scale = (placed: Placed) => fitScale(placed.arranged, view);
  const filled = (placed: Placed) => {
    const { width, height } = placed.arranged;
    return (width * height * scale(placed) ** 2) / (view.width * view.height);
  };
  const largest = Math.max(scale(arrows), ...rows.map(scale));
  const near = rows.filter((placed) => scale(placed) >= largest * NEARLY_AS_LARGE);
  const best = near.reduce((kept, next) => (filled(next) > filled(kept) ? next : kept), arrows);
  const clearly = scale(best) > scale(arrows) * 1.12 || filled(best) > filled(arrows) * 1.15;
  return clearly ? best : arrows;
}
