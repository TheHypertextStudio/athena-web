/** Helper response types for `mcp-plan-tools.test.ts`. */

/** A single scheduled task item returned by `plan_day`. */
export interface DayItem {
  taskId: string;
  title: string;
  status: string;
  sort: number;
  startsAt?: string;
  endsAt?: string;
}

/** An unplaced task entry returned by auto-planning. */
export interface UnplacedDayItem {
  taskId: string;
  title: string;
  reason: string;
}
