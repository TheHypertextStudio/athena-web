/**
 * Planning usage data: what happened to planned work, and the patterns it shows.
 *
 * @remarks
 * Every route that defers, removes, carries over or completes a planned task records one
 * `planning_event` row through {@link recordPlanningEvents}. {@link loadPlanningStats} turns those
 * rows and the accepted plans into per-day counts and the tasks deferred more than once, which
 * planning uses to respond to deferral habits. The data is the person's own: it is keyed to their
 * Hub, read only by them, and never reaches a workspace surface. See
 * `docs/engineering/specs/daily-planning.md`, Planning usage data.
 */
import { dailyPlanDay, db, planningEvent, task, type PlanningEventKind } from '@docket/db';
import type { DailyPlanSnapshot } from '@docket/planning/daily-plan-flow';
import { AcceptedDailyPlan } from '@docket/planning/daily-plan-flow';
import { addDays, localDateString } from '@docket/planning/zoned-time';
import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import { z } from 'zod';

import { resolveResourceAccess, resourceAccessKey } from '../permissions/resource-access';

/** A database handle or an open transaction on it. */
type Executor = Pick<typeof db, 'insert' | 'select'>;

/** One planning decision to record. */
export interface PlanningEventInput {
  readonly hubId: string;
  readonly userId: string;
  /** The day the task was planned for. */
  readonly date: string;
  readonly taskId: string;
  readonly organizationId: string;
  readonly kind: PlanningEventKind;
  /** The day deferred or carried-over work moves to; null for removals and completions. */
  readonly destinationDate?: string | null;
}

/**
 * Record planning decisions.
 *
 * @param executor - The database, or the transaction that makes the decision, so a rolled-back
 *   decision leaves no event behind.
 * @param events - The decisions; an empty list writes nothing.
 */
export async function recordPlanningEvents(
  executor: Executor,
  events: readonly PlanningEventInput[],
): Promise<void> {
  if (events.length === 0) return;
  await executor.insert(planningEvent).values(
    events.map((event) => ({
      hubId: event.hubId,
      userId: event.userId,
      date: event.date,
      taskId: event.taskId,
      organizationId: event.organizationId,
      kind: event.kind,
      destinationDate: event.destinationDate ?? null,
    })),
  );
}

/** A draft save: the hub and day, the plan before the save, and the saved draft. */
export interface DraftSave {
  readonly hubId: string;
  readonly userId: string;
  readonly date: string;
  readonly previous: DailyPlanSnapshot | null;
  readonly next: DailyPlanSnapshot;
}

/**
 * The tasks a draft save drops from the day, excluding tasks deferred from that day.
 *
 * @remarks
 * A client defers a task by calling the defer route, which records a `deferred` event, and then
 * saves the draft without it. That save is the same deferral, so it must not also count as a
 * removal.
 *
 * @param input - The hub and day, the plan before the save, and the saved draft.
 * @returns one `removed` event per dropped task.
 */
export async function draftRemovalEvents(input: DraftSave): Promise<PlanningEventInput[]> {
  if (!input.previous) return [];
  const kept = new Set(input.next.tasks.map((entry) => entry.taskId));
  const dropped = input.previous.tasks.filter((entry) => !kept.has(entry.taskId));
  if (dropped.length === 0) return [];
  const deferred = await db
    .select({ taskId: planningEvent.taskId })
    .from(planningEvent)
    .where(
      and(
        eq(planningEvent.hubId, input.hubId),
        eq(planningEvent.date, input.date),
        eq(planningEvent.kind, 'deferred'),
        inArray(
          planningEvent.taskId,
          dropped.map((entry) => entry.taskId),
        ),
      ),
    );
  const deferredIds = new Set(deferred.map((row) => row.taskId));
  return dropped
    .filter((entry) => !deferredIds.has(entry.taskId))
    .map((entry) => ({
      hubId: input.hubId,
      userId: input.userId,
      date: input.date,
      taskId: entry.taskId,
      organizationId: entry.organizationId,
      kind: 'removed' as const,
    }));
}

/** The plan a draft save replaces: the saved draft, else the current accepted revision. */
export function planBeforeSave(row: typeof dailyPlanDay.$inferSelect | undefined) {
  if (!row) return null;
  if (row.draft) return row.draft;
  if (!row.accepted) return null;
  return AcceptedDailyPlan.parse(row.accepted).current.snapshot;
}

/** Per-day counts of planned, completed and deferred work. */
export const PlanningDayStats = z.object({
  date: z.iso.date(),
  planned: z.number().int().nonnegative().describe('Distinct tasks planned for the day.'),
  completed: z
    .number()
    .int()
    .nonnegative()
    .describe('Planned tasks completed on the day, or marked done on its plan.'),
  deferred: z.number().int().nonnegative().describe('Planned tasks deferred to another day.'),
});

/** A task deferred on more than one day in the window. */
export const RepeatedlyDeferredTask = z.object({
  taskId: z.string(),
  organizationId: z.string(),
  title: z.string().nullable().describe('Null when the caller can no longer view the task.'),
  deferrals: z.number().int().positive().describe('Distinct days the task was deferred from.'),
  dates: z.array(z.iso.date()).describe('The days it was deferred from, oldest first.'),
});

/** The planning stats read. */
export const PlanningStats = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  timezone: z.string(),
  days: z.array(PlanningDayStats).describe('One entry per day, oldest first.'),
  repeatedlyDeferred: z
    .array(RepeatedlyDeferredTask)
    .describe('Tasks deferred on two or more days, most deferred first.'),
});
/** The planning stats read. */
export type PlanningStats = z.infer<typeof PlanningStats>;

/** Add `value` to the set stored at `key`, creating it. */
function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  const set = map.get(key) ?? new Set<string>();
  set.add(value);
  map.set(key, set);
}

/** Load the days, events and completions the stats are computed from. */
async function loadWindow(hubId: string, from: string, to: string) {
  const [days, events] = await Promise.all([
    db
      .select({ date: dailyPlanDay.date, accepted: dailyPlanDay.accepted })
      .from(dailyPlanDay)
      .where(
        and(
          eq(dailyPlanDay.hubId, hubId),
          gte(dailyPlanDay.date, from),
          lte(dailyPlanDay.date, to),
        ),
      ),
    db
      .select({
        date: planningEvent.date,
        taskId: planningEvent.taskId,
        organizationId: planningEvent.organizationId,
        kind: planningEvent.kind,
      })
      .from(planningEvent)
      .where(
        and(
          eq(planningEvent.hubId, hubId),
          gte(planningEvent.date, from),
          lte(planningEvent.date, to),
        ),
      ),
  ]);
  return { days, events };
}

/** The caller, their Hub and timezone, the window length, and `now` for tests. */
export interface PlanningStatsQuery {
  readonly userId: string;
  readonly hubId: string;
  readonly timezone: string;
  readonly days: number;
  readonly now?: Date;
}

type Window = Awaited<ReturnType<typeof loadWindow>>;

/** Task ids per day for each count, plus each task's organization and deferral days. */
interface Tally {
  readonly planned: Map<string, Set<string>>;
  readonly completed: Map<string, Set<string>>;
  readonly deferred: Map<string, Set<string>>;
  readonly orgOf: Map<string, string>;
  readonly deferralDates: Map<string, Set<string>>;
}

/** Count planned, completed and deferred tasks per day from accepted plans and events. */
function tallyWindow({ days, events }: Window): Tally {
  const tally: Tally = {
    planned: new Map(),
    completed: new Map(),
    deferred: new Map(),
    orgOf: new Map(),
    deferralDates: new Map(),
  };
  for (const day of days) {
    if (!day.accepted) continue;
    for (const entry of AcceptedDailyPlan.parse(day.accepted).original.snapshot.tasks) {
      addTo(tally.planned, day.date, entry.taskId);
      tally.orgOf.set(entry.taskId, entry.organizationId);
    }
  }
  for (const event of events) {
    addTo(tally.planned, event.date, event.taskId);
    tally.orgOf.set(event.taskId, event.organizationId);
    if (event.kind === 'completed') addTo(tally.completed, event.date, event.taskId);
    if (event.kind === 'deferred') {
      addTo(tally.deferred, event.date, event.taskId);
      addTo(tally.deferralDates, event.taskId, event.date);
    }
  }
  return tally;
}

/** Load the planned tasks' titles and completion times, keyed by id. */
async function loadPlannedTasks(planned: Map<string, Set<string>>) {
  const ids = [...new Set([...planned.values()].flatMap((set) => [...set]))];
  const rows =
    ids.length === 0
      ? []
      : await db
          .select({ id: task.id, title: task.title, completedAt: task.completedAt })
          .from(task)
          .where(inArray(task.id, ids));
  return new Map(rows.map((row) => [row.id, row]));
}

/** Count a planned task as completed on a day when it was completed on that local day. */
function addCompletions(
  tally: Tally,
  byId: Map<string, { completedAt: Date | null }>,
  timezone: string,
): void {
  for (const [date, ids] of tally.planned) {
    for (const id of ids) {
      const completedAt = byId.get(id)?.completedAt;
      if (completedAt && localDateString(completedAt, timezone) === date) {
        addTo(tally.completed, date, id);
      }
    }
  }
}

/** One count row per day from `from` to `to`, oldest first. */
function dayCounts(tally: Tally, from: string, to: string): z.infer<typeof PlanningDayStats>[] {
  const list: z.infer<typeof PlanningDayStats>[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    list.push({
      date,
      planned: tally.planned.get(date)?.size ?? 0,
      completed: tally.completed.get(date)?.size ?? 0,
      deferred: tally.deferred.get(date)?.size ?? 0,
    });
  }
  return list;
}

/** Tasks deferred on more than one day, titled only where the caller can still view them. */
async function repeatedDeferrals(
  userId: string,
  tally: Tally,
  byId: Map<string, { title: string }>,
): Promise<z.infer<typeof RepeatedlyDeferredTask>[]> {
  const repeated = [...tally.deferralDates.entries()]
    .filter(([, dates]) => dates.size > 1)
    .map(([taskId, dates]) => ({
      dates,
      ref: { id: taskId, organizationId: tally.orgOf.get(taskId) ?? '', kind: 'task' as const },
    }));
  const access = await resolveResourceAccess(
    userId,
    repeated.map(({ ref }) => ref),
  );
  return repeated
    .map(({ dates, ref }) => {
      const taskId = ref.id;
      const canView = access.get(resourceAccessKey(ref))?.canView === true;
      return {
        taskId,
        organizationId: ref.organizationId,
        title: canView ? (byId.get(taskId)?.title ?? null) : null,
        deferrals: dates.size,
        dates: [...dates].sort(),
      };
    })
    .sort((a, b) => b.deferrals - a.deferrals || (a.taskId < b.taskId ? -1 : 1));
}

/**
 * Read one person's planning stats for the last `days` days, ending today in their timezone.
 *
 * @param input - The caller, their Hub and timezone, the window length, and `now` for tests.
 * @returns per-day counts and the tasks deferred more than once.
 */
export async function loadPlanningStats(input: PlanningStatsQuery): Promise<PlanningStats> {
  const to = localDateString(input.now ?? new Date(), input.timezone);
  const from = addDays(to, 1 - input.days);
  const tally = tallyWindow(await loadWindow(input.hubId, from, to));
  const byId = await loadPlannedTasks(tally.planned);
  addCompletions(tally, byId, input.timezone);
  return {
    from,
    to,
    timezone: input.timezone,
    days: dayCounts(tally, from, to),
    repeatedlyDeferred: await repeatedDeferrals(input.userId, tally, byId),
  };
}
