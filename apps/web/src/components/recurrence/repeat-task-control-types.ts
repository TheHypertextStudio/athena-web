/** Helper types for `repeat-task-control.tsx`. */

/** Materialization window for a calendar-based repeating task. */
export interface TaskRepeatMaterialization {
  readonly horizonDays: number;
  readonly minimumOccurrences: number;
}
