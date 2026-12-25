/** Judge a deferral against the person's own recent plans and this task's earlier deferrals. */
import { dailyPlanDay, dailyPlanItem, db, planningEvent } from '@docket/db';
import { AcceptedDailyPlan } from '@docket/planning/daily-plan-flow';
import {
  DEFAULT_DEFERRAL_THRESHOLDS,
  deferralFriction,
  type DeferralFriction,
  type DeferralThresholds,
} from '@docket/planning/deferral';
import { addDays } from '@docket/planning/zoned-time';
import { and, eq, gte, lte } from 'drizzle-orm';

/** One deferral about to be made. */
export interface DeferralInput {
  readonly hubId: string;
  /** The day the work is deferred from. */
  readonly date: string;
  readonly taskId: string;
}

/** The distinct tasks planned for and deferred from one day. */
interface DayTasks {
  readonly planned: Set<string>;
  readonly deferred: Set<string>;
}

/** Read every task planned for or deferred from each day in the window. */
async function loadWindow(
  input: DeferralInput,
  windowDays: number,
): Promise<Map<string, DayTasks>> {
  const from = addDays(input.date, 1 - windowDays);
  const [plans, items, events] = await Promise.all([
    db
      .select({
        date: dailyPlanDay.date,
        draft: dailyPlanDay.draft,
        accepted: dailyPlanDay.accepted,
      })
      .from(dailyPlanDay)
      .where(
        and(
          eq(dailyPlanDay.hubId, input.hubId),
          gte(dailyPlanDay.date, from),
          lte(dailyPlanDay.date, input.date),
        ),
      ),
    db
      .select({ date: dailyPlanItem.date, taskId: dailyPlanItem.refTaskId })
      .from(dailyPlanItem)
      .where(
        and(
          eq(dailyPlanItem.hubId, input.hubId),
          gte(dailyPlanItem.date, from),
          lte(dailyPlanItem.date, input.date),
        ),
      ),
    db
      .select({
        date: planningEvent.date,
        taskId: planningEvent.taskId,
        kind: planningEvent.kind,
      })
      .from(planningEvent)
      .where(
        and(
          eq(planningEvent.hubId, input.hubId),
          gte(planningEvent.date, from),
          lte(planningEvent.date, input.date),
        ),
      ),
  ]);
  const days = new Map<string, DayTasks>();
  const on = (date: string): DayTasks => {
    const day = days.get(date) ?? { planned: new Set<string>(), deferred: new Set<string>() };
    days.set(date, day);
    return day;
  };
  for (const plan of plans) {
    const accepted = plan.accepted ? AcceptedDailyPlan.parse(plan.accepted) : null;
    for (const snapshot of [plan.draft, accepted?.original.snapshot]) {
      for (const entry of snapshot?.tasks ?? []) on(plan.date).planned.add(entry.taskId);
    }
  }
  for (const item of items) on(item.date).planned.add(item.taskId);
  for (const event of events) {
    on(event.date).planned.add(event.taskId);
    if (event.kind === 'deferred') on(event.date).deferred.add(event.taskId);
  }
  on(input.date).planned.add(input.taskId);
  on(input.date).deferred.add(input.taskId);
  return days;
}

/** How many different days the task will have been deferred from, counting this one. */
async function countTaskDeferrals(input: DeferralInput): Promise<number> {
  const rows = await db
    .selectDistinct({ date: planningEvent.date })
    .from(planningEvent)
    .where(
      and(
        eq(planningEvent.hubId, input.hubId),
        eq(planningEvent.taskId, input.taskId),
        eq(planningEvent.kind, 'deferred'),
      ),
    );
  return new Set([...rows.map((row) => row.date), input.date]).size;
}

/**
 * Decide what a deferral asks of the person, counting the deferral itself.
 *
 * @param input - The Hub, the day the work is deferred from, and the task.
 * @param thresholds - Optional threshold override; defaults to {@link DEFAULT_DEFERRAL_THRESHOLDS}.
 * @returns the friction level and how many recent days lost more than the threshold share of their work.
 */
export async function loadDeferralFriction(
  input: DeferralInput,
  thresholds: DeferralThresholds = DEFAULT_DEFERRAL_THRESHOLDS,
): Promise<DeferralFriction> {
  const [window, taskDeferrals] = await Promise.all([
    loadWindow(input, thresholds.windowDays),
    countTaskDeferrals(input),
  ]);
  return deferralFriction(
    {
      days: [...window.values()].map((day) => ({
        planned: day.planned.size,
        deferred: day.deferred.size,
      })),
      taskDeferrals,
    },
    thresholds,
  );
}
