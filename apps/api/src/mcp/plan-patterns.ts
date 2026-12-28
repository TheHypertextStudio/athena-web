/**
 * The planning usage data `plan_day` reads and writes: the caller's recent deferral habits, and the
 * planning event each applied edit records. See `docs/engineering/specs/daily-planning.md`,
 * Planning usage data.
 */
import { db } from '@docket/db';
import { z } from 'zod';

import {
  RepeatedlyDeferredTask,
  loadPlanningStats,
  recordPlanningEvents,
} from '../services/planning-events';
import { loadSchedulingPreferences } from '../services/scheduling/repository';
import type { PlanEdit } from './plan-tools';

/** One applied `plan_day` edit and whose day it changed. */
export interface PlanEditRecord {
  hubId: string;
  userId: string;
  orgId: string;
  date: string;
  edit: PlanEdit;
}

/** The caller's recent deferral habits, so a planner can respond to them. */
export const PlanningPatterns = z
  .object({
    deferredLast7Days: z.number().int().nonnegative(),
    plannedLast7Days: z.number().int().nonnegative(),
    repeatedlyDeferred: z.array(RepeatedlyDeferredTask),
  })
  .describe(
    "The caller's own last 7 days: planned and deferred task-days, and tasks deferred on two or more days. Private to the caller.",
  );

/** Summarize the caller's last week of planning events for `plan_day`. */
export async function planningPatterns(
  userId: string,
  hubId: string,
): Promise<z.infer<typeof PlanningPatterns>> {
  const { timezone } = await loadSchedulingPreferences(db, hubId);
  const stats = await loadPlanningStats({ userId, hubId, timezone, days: 7 });
  return {
    deferredLast7Days: stats.days.reduce((sum, day) => sum + day.deferred, 0),
    plannedLast7Days: stats.days.reduce((sum, day) => sum + day.planned, 0),
    repeatedlyDeferred: stats.repeatedlyDeferred,
  };
}

const EDIT_EVENT_KIND = {
  add: 'added',
  remove: 'removed',
  complete: 'completed',
  reopen: 'reopened',
  timebox: 'timeboxed',
  reorder: null,
} as const;

/** Record the planning event a successful `plan_day` edit represents. */
export async function recordEditEvent(input: PlanEditRecord): Promise<void> {
  const kind = EDIT_EVENT_KIND[input.edit.action];
  if (!kind) return;
  await recordPlanningEvents(db, [
    {
      hubId: input.hubId,
      userId: input.userId,
      date: input.date,
      taskId: input.edit.taskId,
      organizationId: input.orgId,
      kind,
    },
  ]);
}
