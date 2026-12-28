/** Helper types for `cycles-detail.test.ts`. */

/** Inline statistics returned on each cycle list item. */
export interface CycleListStats {
  committed: number;
  completed: number;
  capacity: number;
  completedCapacity: number;
  scopeChange: number;
  carryover: number;
}
