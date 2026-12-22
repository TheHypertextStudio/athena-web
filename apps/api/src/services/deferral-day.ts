/** Choose the next workday with room for deferred work, from one person's hours and plans. */
import {
  calendarItemTaskLink,
  dailyPlanDay,
  dailyPlanItem,
  db,
  schedulingPreference,
  task,
} from '@docket/db';
import { calculateDailyCapacity } from '@docket/planning/daily-capacity';
import { AcceptedDailyPlan, type DailyPlanSnapshot } from '@docket/planning/daily-plan-flow';
import { chooseDeferralDay, type CandidateDay } from '@docket/planning/deferral';
import { addDays, weekdayOf } from '@docket/planning/zoned-time';
import { and, eq, inArray, isNull, ne } from 'drizzle-orm';

import { loadProposalAvailability, type ProposalAvailability } from './daily-proposal-availability';
import { resolveCandidateDuration } from './daily-proposal-candidates';
import { readStoredWorkSchedule } from './work-location/schedule-storage';

/** How far ahead to look for a day with room. */
const SEARCH_DAYS = 14;
const MINUTE_MS = 60_000;
/** Saturday and Sunday, for a person who has saved no working hours. */
const WEEKEND = new Set([0, 6]);

/** The person, the work that is moving, and the day it moves from. */
export interface DeferralDayInput {
  readonly userId: string;
  readonly hubId: string;
  readonly timezone: string;
  /** The day the work is deferred from. */
  readonly date: string;
  /** Today in the person's timezone; work never moves to a day that has passed. */
  readonly today: string;
  readonly taskId: string;
}

/** The plan a day currently holds: its draft, else its accepted revision. */
function currentPlan(
  row: Pick<typeof dailyPlanDay.$inferSelect, 'draft' | 'accepted'> | undefined,
): DailyPlanSnapshot | null {
  if (row?.draft) return row.draft;
  return row?.accepted ? AcceptedDailyPlan.parse(row.accepted).current.snapshot : null;
}

async function loadPlan(hubId: string, date: string): Promise<DailyPlanSnapshot | null> {
  const [row] = await db
    .select({ draft: dailyPlanDay.draft, accepted: dailyPlanDay.accepted })
    .from(dailyPlanDay)
    .where(and(eq(dailyPlanDay.hubId, hubId), eq(dailyPlanDay.date, date)))
    .limit(1);
  return currentPlan(row);
}

/** Whether the person has saved working hours, in either the schedule or the weekly windows. */
async function hasWorkingHours(hubId: string): Promise<boolean> {
  const [schedule, [preferences]] = await Promise.all([
    readStoredWorkSchedule(db, hubId),
    db
      .select({ windows: schedulingPreference.windows })
      .from(schedulingPreference)
      .where(eq(schedulingPreference.hubId, hubId))
      .limit(1),
  ]);
  return (
    schedule.plans.length > 0 ||
    (preferences?.windows ?? []).some(({ kind }) => kind === 'desk' || kind === 'field')
  );
}

/** Working minutes left after the day's calendar commitments. */
function openMinutes({ windows, busy }: ProposalAvailability): number {
  const fixed = busy.map(({ start, end }) => ({
    startsAt: start / MINUTE_MS,
    endsAt: end / MINUTE_MS,
  }));
  return windows.reduce((total, { start, end }) => {
    const startsAt = start / MINUTE_MS;
    const window = { startsAt, endsAt: end / MINUTE_MS };
    return (
      total +
      calculateDailyCapacity({ window, now: startsAt, fixed, plannedMinutes: 0 }).availableMinutes
    );
  }, 0);
}

/** Tasks whose time that day is already on the calendar, so their plan must not count again. */
async function scheduledTaskIds({ fixedIntervals }: ProposalAvailability): Promise<Set<string>> {
  const ids = fixedIntervals.filter((entry) => entry.kind === 'event').map((entry) => entry.id);
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ taskId: calendarItemTaskLink.taskId })
    .from(calendarItemTaskLink)
    .where(inArray(calendarItemTaskLink.calendarItemId, ids));
  return new Set(rows.map((row) => row.taskId));
}

/** A day's saved plan and its working hours. */
interface DayContext {
  readonly plan: DailyPlanSnapshot | null;
  readonly availability: ProposalAvailability;
}

/** Minutes already promised to other work on a day. */
async function promisedMinutes(
  input: DeferralDayInput,
  date: string,
  day: DayContext,
): Promise<number> {
  const [counted, items] = await Promise.all([
    scheduledTaskIds(day.availability),
    db
      .select({ taskId: task.id, estimateMinutes: task.estimateMinutes })
      .from(dailyPlanItem)
      .innerJoin(task, eq(task.id, dailyPlanItem.refTaskId))
      .where(
        and(
          eq(dailyPlanItem.hubId, input.hubId),
          eq(dailyPlanItem.date, date),
          eq(dailyPlanItem.status, 'planned'),
          ne(dailyPlanItem.refTaskId, input.taskId),
          isNull(task.archivedAt),
          isNull(task.completedAt),
          isNull(task.canceledAt),
        ),
      ),
  ]);
  counted.add(input.taskId);
  let minutes = 0;
  const added = items.map((entry) => ({
    taskId: entry.taskId,
    plannedMinutes: resolveCandidateDuration(undefined, entry.estimateMinutes, null).minutes,
  }));
  for (const { taskId, plannedMinutes } of [...(day.plan?.tasks ?? []), ...added]) {
    if (counted.has(taskId)) continue;
    counted.add(taskId);
    minutes += plannedMinutes;
  }
  return minutes;
}

/** How long the moving work is planned to take, from its plan, else its estimate. */
async function movingMinutes(input: DeferralDayInput): Promise<number> {
  const [plan, [row]] = await Promise.all([
    loadPlan(input.hubId, input.date),
    db
      .select({ estimateMinutes: task.estimateMinutes })
      .from(task)
      .where(eq(task.id, input.taskId))
      .limit(1),
  ]);
  const planned = plan?.tasks.find((entry) => entry.taskId === input.taskId)?.plannedMinutes;
  return resolveCandidateDuration(planned, row?.estimateMinutes ?? null, null).minutes;
}

/** Free minutes on a date, or null when the person does not work that day. */
async function readDay(
  input: DeferralDayInput,
  date: string,
  hasHours: boolean,
): Promise<CandidateDay | null> {
  if (!hasHours && WEEKEND.has(weekdayOf(date))) return null;
  const plan = await loadPlan(input.hubId, date);
  const availability = await loadProposalAvailability({
    userId: input.userId,
    hubId: input.hubId,
    date,
    timezone: input.timezone,
    draft: plan,
    now: new Date(),
  });
  if (hasHours && availability.workScheduleMissing) return null;
  if (availability.windows.length === 0) return null;
  const promised = await promisedMinutes(input, date, { plan, availability });
  return { date, freeMinutes: openMinutes(availability) - promised };
}

/**
 * Choose the day deferred work moves to.
 *
 * @param input - The person, the work that is moving, and the day it moves from.
 * @returns the first workday with room in the next two weeks, else the roomiest of them, else the
 *   next day when the person works on none of them.
 */
export async function findDeferralDay(input: DeferralDayInput): Promise<string> {
  const [minutes, hasHours] = await Promise.all([
    movingMinutes(input),
    hasWorkingHours(input.hubId),
  ]);
  const first = addDays(input.date > input.today ? input.date : input.today, 1);
  const days: CandidateDay[] = [];
  for (let offset = 0; offset < SEARCH_DAYS; offset += 1) {
    const day = await readDay(input, addDays(first, offset), hasHours);
    if (!day) continue;
    days.push(day);
    if (day.freeMinutes >= minutes) break;
  }
  return chooseDeferralDay(days, minutes) ?? first;
}
