/**
 * The names every surface gives a status category and a priority, and the order they come in.
 *
 * @remarks
 * A workspace names its own statuses. These are the names of the fixed categories behind them, used
 * wherever work from several teams is shown together. This module holds no schemas, so that the graph
 * an assistant shows can carry it without a validation library.
 */
import type { Priority } from './task-contract';
import type { WorkStatusCategory } from './contracts/work-status';

/** The canonical category ordering, from not-started to ended. */
export const CATEGORY_ORDER = [
  'backlog',
  'unstarted',
  'started',
  'completed',
  'canceled',
] as const satisfies readonly WorkStatusCategory[];

/** The name of each category. */
export const CATEGORY_LABEL: Record<WorkStatusCategory, string> = {
  backlog: 'Backlog',
  unstarted: 'Todo',
  started: 'In Progress',
  completed: 'Done',
  canceled: 'Canceled',
};

/**
 * The sort rank of a category, with anything unrecognized sorting last.
 *
 * @param category - The category to rank.
 * @returns its index in {@link CATEGORY_ORDER}.
 */
export function categoryRank(category: WorkStatusCategory | undefined): number {
  const index = category === undefined ? -1 : CATEGORY_ORDER.indexOf(category);
  return index === -1 ? CATEGORY_ORDER.length : index;
}

/** The name of each priority. An unset one is named, so that it is not blank. */
export const PRIORITY_LABEL: Record<Priority, string> = {
  none: 'No priority',
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

/** Priorities from most to least pressing, with "none" last. */
export const PRIORITY_ORDER: readonly Priority[] = ['urgent', 'high', 'medium', 'low', 'none'];
