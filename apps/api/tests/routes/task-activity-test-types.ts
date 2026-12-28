/** Helper types for `task-activity.test.ts`. */

/** Field-change summary attached to a task activity entry. */
export interface ActivityEntryChange {
  readonly field: string;
  readonly label: string;
  readonly from: string | null;
  readonly to: string | null;
}
