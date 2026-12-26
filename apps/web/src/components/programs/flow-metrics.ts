/** Pure aggregation for the Program Overview's health-and-flow snapshot. */
import type { ProgramWorkOut } from '@docket/work/program-contract';
import type { TaskOut } from '@docket/work/task-model';

import type { CategoryOfState } from '@/lib/work-category';

const TWENTY_EIGHT_DAYS_MS = 28 * 24 * 60 * 60 * 1000;

/** The operational counts consumed by {@link FlowSnapshot}. */
export interface ProgramFlowMetrics {
  readonly inFlight: number;
  readonly queued: number;
  readonly doneLast28Days: number;
  readonly inCurrentCycle: number;
}

interface FlowAccumulator {
  inFlight: number;
  queued: number;
  doneLast28Days: number;
  inCurrentCycle: number;
}

function isCompletedWithinWindow(
  completedAt: string | null | undefined,
  cutoffMs: number,
  nowMs: number,
): boolean {
  if (!completedAt) return false;
  const completedMs = Date.parse(completedAt);
  return Number.isFinite(completedMs) && completedMs >= cutoffMs && completedMs <= nowMs;
}

interface FlowWindow {
  readonly isCurrentCycle: boolean;
  readonly cutoffMs: number;
  readonly nowMs: number;
}

function accumulateTask(
  acc: FlowAccumulator,
  task: TaskOut,
  categoryOf: CategoryOfState,
  window: FlowWindow,
): void {
  const category = categoryOf(task.state);
  if (category === 'started') acc.inFlight += 1;
  if (category === 'backlog' || category === 'unstarted') acc.queued += 1;
  if (
    category === 'completed' &&
    isCompletedWithinWindow(task.completedAt, window.cutoffMs, window.nowMs)
  ) {
    acc.doneLast28Days += 1;
  }
  if (window.isCurrentCycle && category !== 'completed' && category !== 'canceled') {
    acc.inCurrentCycle += 1;
  }
}

/**
 * Derive flow metrics from the same visible program work that the Work tab serves.
 *
 * @param work - Program work grouped by cycle and project, or `undefined` while loading.
 * @param categoryOf - Resolver mapping each task state key to its workflow category.
 * @param nowMs - Reference instant in milliseconds used for the trailing 28-day completion window.
 * @returns Aggregated counts for the Program Overview snapshot.
 */
export function programFlowMetrics(
  work: ProgramWorkOut | undefined,
  categoryOf: CategoryOfState,
  nowMs: number = Date.now(),
): ProgramFlowMetrics {
  const acc: FlowAccumulator = { inFlight: 0, queued: 0, doneLast28Days: 0, inCurrentCycle: 0 };
  if (!work) return acc;

  const cutoffMs = nowMs - TWENTY_EIGHT_DAYS_MS;
  for (const group of work.groups) {
    const isCurrentCycle = group.cycle.id !== null && group.cycle.isCurrent === true;
    const groupTasks = group.segments.flatMap((segment) => segment.tasks);
    for (const task of groupTasks) {
      accumulateTask(acc, task, categoryOf, { isCurrentCycle, cutoffMs, nowMs });
    }
  }
  return acc;
}
