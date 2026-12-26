import {
  dailyPlanItem,
  db,
  hub,
  type initiative,
  type initiativeProject,
  type milestone,
  notification,
  type project,
  task,
  timeInterval,
  type update as statusUpdate,
} from '@docket/db';
import type { AvailabilityWindow } from '@docket/planning/scheduling-contract';
import type { HubTodayOut, HubTodayStatusCard, HubTodaySuggestion } from '../contracts/hub';
import { and, count, desc, eq, gt, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { z } from 'zod';

import {
  resolveResourceAccess,
  resourceAccessKey,
  type ResourceAccessRef,
} from '../permissions/resource-access';
import { expandAvailability } from '../services/scheduling/availability';
import { loadDayContext, type DayContext } from '../services/scheduling/directive-service';
import { spanMinutes } from '@docket/planning/intervals';
import { loadSchedulingPreferences } from '../services/scheduling/repository';
import {
  selectMomentum,
  selectStatusCards,
  suggestionReason,
  type TodayPlanCandidate,
  type TodayStatusCandidate,
} from '../services/hub/today-projection';
import { addDays, instantAt, weekStartOf } from '@docket/planning/zoned-time';
import {
  callerActorIds,
  callerOrgIds,
  taskCategoriesFor,
  toTaskItem,
  type TaskRow,
} from './hub-helpers';
import type { WorkStatusCategory } from '@docket/work/work-status-contract';
import { needsYouTaskIds } from './hub-needs-you';
import {
  acceptedTodayCandidates,
  acceptedTodayCalendar,
  acceptedTodayState,
  acceptedTodayFocus,
} from './hub-today-accepted';
import {
  loadDependencyFacts,
  loadPlannedWork,
  loadStatusWork,
  selectBlockedTasks,
  selectTasks,
} from './hub-today-work';

/** Build the Hub Today payload without its HTTP envelope. */
export async function buildHubTodayPayload(
  userId: string,
  date: string,
): Promise<z.input<typeof HubTodayOut>> {
  const [orgIds, hubRows, actorIds] = await Promise.all([
    callerOrgIds(userId),
    db.select({ id: hub.id }).from(hub).where(eq(hub.userId, userId)).limit(1),
    callerActorIds(userId),
  ]);
  const hubId = hubRows[0]?.id;
  if (orgIds.length === 0 || !hubId) return emptyToday(date);

  const [preferences, planRows, activeIntervals] = await Promise.all([
    loadSchedulingPreferences(db, hubId),
    db
      .select()
      .from(dailyPlanItem)
      .where(and(eq(dailyPlanItem.hubId, hubId), eq(dailyPlanItem.date, date))),
    db
      .select({ taskId: timeInterval.taskId })
      .from(timeInterval)
      .where(
        and(
          eq(timeInterval.hubId, hubId),
          eq(timeInterval.mode, 'human_active'),
          isNull(timeInterval.endedAt),
          isNull(timeInterval.supersededById),
        ),
      )
      .limit(1),
  ]);
  const dayStart = instantAt(date, 0, preferences.timezone);
  const dayEnd = instantAt(addDays(date, 1), 0, preferences.timezone);
  const duePredicate = and(
    inArray(task.organizationId, orgIds),
    isNull(task.archivedAt),
    isNull(task.completedAt),
    isNull(task.canceledAt),
    gte(task.dueDate, dayStart),
    lt(task.dueDate, dayEnd),
  );
  const [context, planned, dueRows, approvalRows, blockedRows, momentumRows, inboxRows] =
    await Promise.all([
      loadDayContext(db, { hubId, userId, date, preferences }),
      loadPlannedWork(orgIds, planRows, { hubId, userId, date, dayStart, dayEnd }),
      db.select().from(task).where(duePredicate).limit(60),
      needsYouTaskIds(userId).then((ids) => selectTasks(orgIds, ids)),
      actorIds.length > 0 ? selectBlockedTasks(orgIds, actorIds) : Promise.resolve([]),
      actorIds.length > 0
        ? db
            .select()
            .from(task)
            .where(
              and(
                inArray(task.organizationId, orgIds),
                inArray(task.assigneeId, actorIds),
                isNull(task.archivedAt),
                isNull(task.completedAt),
                isNull(task.canceledAt),
                gt(task.estimateMinutes, 0),
              ),
            )
            // Rank urgency and deadlines before recency so stale work stays eligible.
            .orderBy(
              sql`case ${task.priority} when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end`,
              sql`${task.dueDate} asc nulls last`,
              desc(task.updatedAt),
            )
            .limit(60)
        : Promise.resolve([]),
      db
        .select({ n: count() })
        .from(notification)
        .where(and(eq(notification.userId, userId), isNull(notification.readAt))),
    ]);

  const { accepted, scopedPlanRows, plannedRows } = planned;
  const candidateTasks = uniqueTasks([
    ...plannedRows,
    ...dueRows,
    ...approvalRows,
    ...blockedRows,
    ...momentumRows,
  ]);
  const [dependencyFacts, statusWork] = await Promise.all([
    loadDependencyFacts(orgIds, candidateTasks),
    loadStatusWork(orgIds, candidateTasks, dayStart),
  ]);
  const { projectRows, initiativeRows, initiativeLinks, milestones } = statusWork;
  const refs: ResourceAccessRef[] = [
    ...candidateTasks.map((row) => resourceRef(row, 'task')),
    ...projectRows.map((row) => resourceRef(row, 'project')),
    ...initiativeRows.map((row) => resourceRef(row, 'initiative')),
  ];
  const access = await resolveResourceAccess(userId, refs);
  const canView = (ref: ResourceAccessRef): boolean =>
    access.get(resourceAccessKey(ref))?.canView === true;
  const visibleTask = (row: TaskRow): boolean => canView(resourceRef(row, 'task'));
  const visiblePlanned = plannedRows.filter(visibleTask);
  const activeTaskId = activeIntervals[0]?.taskId ?? null;
  const now = new Date();
  // One read covers the plan, the suggestions and everything that needs attention.
  const categories = await taskCategoriesFor(candidateTasks.filter(visibleTask));
  const categoryOf = (row: TaskRow): WorkStatusCategory => categories.get(row.id) ?? 'backlog';
  const planCandidates = acceptedTodayCandidates({
    rows: scopedPlanRows,
    visibleTasks: visiblePlanned,
    categoryOf,
    accepted,
    activeTaskId,
    now,
    ...dependencyFacts,
  });
  const planState = acceptedTodayState(accepted, context.readiness, planCandidates);
  const focus = acceptedTodayFocus(accepted, {
    items: planCandidates,
    now,
    activeTaskId,
  });

  const visibleProjects = projectRows.filter((row) => canView(resourceRef(row, 'project')));
  const visibleInitiatives = initiativeRows.filter((row) =>
    canView(resourceRef(row, 'initiative')),
  );
  const latestUpdate = latestUpdates(statusWork.updates);
  const statusCards = buildStatusCards({
    projects: visibleProjects,
    initiatives: visibleInitiatives,
    links: initiativeLinks,
    projectProgress: statusWork.projectProgress,
    initiativeProgress: statusWork.initiativeProgress,
    updates: latestUpdate,
    milestones,
    focus,
    plan: planCandidates,
    date: dayStart,
  });

  const capacity = availableCapacity(context, preferences.windows, now);
  const plannedIds = new Set(planCandidates.map((item) => item.id));
  const visibleMomentum = momentumRows.filter(visibleTask);
  const selectedMomentum = selectMomentum({
    candidates: visibleMomentum.map((row) => ({
      id: row.id,
      visible: true,
      alreadyPlanned: plannedIds.has(row.id),
      blocked: dependencyFacts.blockedTaskIds.has(row.id),
      terminal: row.completedAt !== null || row.canceledAt !== null || row.archivedAt !== null,
      estimateMinutes: row.estimateMinutes ?? 0,
      dependencyImpact: dependencyFacts.impactByTaskId.get(row.id) ?? 0,
      priority: row.priority,
      dueDate: row.dueDate?.toISOString().slice(0, 10) ?? null,
      startDate: row.startDate?.toISOString().slice(0, 10) ?? null,
      updatedAt: row.updatedAt.toISOString(),
    })),
    date,
    remainingMinutes: capacity.totalMinutes,
    largestSpanMinutes: capacity.largestSpanMinutes,
  });
  const momentumById = new Map(visibleMomentum.map((row) => [row.id, row]));
  const suggestions: z.input<typeof HubTodaySuggestion>[] = selectedMomentum.flatMap(
    (candidate) => {
      const row = momentumById.get(candidate.id);
      if (!row?.estimateMinutes || row.estimateMinutes <= 0) return [];
      const impact = dependencyFacts.impactByTaskId.get(row.id) ?? 0;
      return [
        {
          ...toTaskItem(row, categoryOf(row)),
          estimateMinutes: row.estimateMinutes,
          dependencyImpact: impact,
          reason: suggestionReason(row, date, impact),
        },
      ];
    },
  );

  const visibleDue = dueRows.filter(visibleTask);
  const visibleApprovals = approvalRows.filter(visibleTask);
  const visibleBlocked = blockedRows.filter(visibleTask);
  const dueToday = visibleDue.map((row) => toTaskItem(row, categoryOf(row)));
  const approvals = visibleApprovals.map((row) => toTaskItem(row, categoryOf(row)));
  const blocked = visibleBlocked.map((row) => toTaskItem(row, categoryOf(row)));
  const inbox = inboxRows[0]?.n ?? 0;
  const attentionCount = approvals.length + blocked.length + dueToday.length + inbox;
  const firstAttention = approvals[0] ?? blocked[0] ?? dueToday[0];

  return {
    date,
    planState,
    brief: {
      text: briefText(planState, attentionCount, focus.now !== null),
      href: firstAttention
        ? `/orgs/${firstAttention.organizationId}/tasks/${firstAttention.id}`
        : null,
      attentionCount,
    },
    plan: planCandidates,
    focus,
    statusCards,
    suggestions,
    calendar: acceptedTodayCalendar(accepted, planCandidates),
    needsAttention: { approvals, blocked, dueToday, inbox },
  };
}

function emptyToday(date: string): z.input<typeof HubTodayOut> {
  return {
    date,
    planState: 'unplanned',
    brief: { text: 'Athena can help shape the day.', href: null, attentionCount: 0 },
    plan: [],
    focus: { now: null, after: null },
    statusCards: [],
    suggestions: [],
    calendar: [],
    needsAttention: { approvals: [], blocked: [], dueToday: [], inbox: 0 },
  };
}

function resourceRef(
  row: { readonly id: string; readonly organizationId: string },
  kind: 'task' | 'project' | 'initiative',
): ResourceAccessRef {
  return { id: row.id, organizationId: row.organizationId, kind };
}

function uniqueTasks(rows: readonly TaskRow[]): TaskRow[] {
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}

function availableCapacity(
  context: DayContext,
  windows: readonly AvailabilityWindow[],
  now: Date,
): { readonly totalMinutes: number; readonly largestSpanMinutes: number } {
  const free = expandAvailability({
    weekStartDate: weekStartOf(context.date),
    timezone: context.timezone,
    windows,
    busy: context.blocks,
  }).free.flatMap((span) => {
    // A generic Task has no work-shape declaration, so a commute gap is not enough evidence that
    // it can genuinely be completed there. Desk and field windows are explicit work time; transit
    // remains reserved for the scheduler's interstitial shapes.
    if (span.kind === 'transit' || span.date !== context.date || span.end <= now.getTime())
      return [];
    const remaining = { ...span, start: Math.max(span.start, now.getTime()) };
    return remaining.end > remaining.start ? [remaining] : [];
  });
  const minutes = free.map(spanMinutes);
  return {
    totalMinutes: minutes.reduce((sum, value) => sum + value, 0),
    largestSpanMinutes: Math.max(0, ...minutes),
  };
}

function latestUpdates(
  rows: readonly (typeof statusUpdate.$inferSelect)[],
): Map<string, typeof statusUpdate.$inferSelect> {
  const result = new Map<string, typeof statusUpdate.$inferSelect>();
  for (const row of rows) {
    const key = `${row.subjectType}:${row.subjectId}`;
    if (!result.has(key)) result.set(key, row);
  }
  return result;
}

function buildStatusCards(input: {
  readonly projects: readonly (typeof project.$inferSelect)[];
  readonly initiatives: readonly (typeof initiative.$inferSelect)[];
  readonly links: readonly (typeof initiativeProject.$inferSelect)[];
  readonly projectProgress: ReadonlyMap<
    string,
    { readonly completed: number; readonly total: number }
  >;
  readonly initiativeProgress: ReadonlyMap<
    string,
    {
      readonly onTrack: number;
      readonly atRisk: number;
      readonly offTrack: number;
      readonly total: number;
    }
  >;
  readonly updates: ReadonlyMap<string, typeof statusUpdate.$inferSelect>;
  readonly milestones: readonly (typeof milestone.$inferSelect)[];
  readonly focus: {
    readonly now: TodayPlanCandidate | null;
    readonly after: TodayPlanCandidate | null;
  };
  readonly plan: readonly TodayPlanCandidate[];
  readonly date: Date;
}): z.input<typeof HubTodayStatusCard>[] {
  const repeatedStoryByProject = new Map<string, string>();
  const repeatedStoryByInitiative = new Map<string, string>();
  for (const link of [...input.links].sort((left, right) =>
    left.initiativeId.localeCompare(right.initiativeId),
  )) {
    const projectUpdate = input.updates.get(`project:${link.projectId}`);
    const initiativeUpdate = input.updates.get(`initiative:${link.initiativeId}`);
    if (!projectUpdate || !initiativeUpdate) continue;
    const projectStory = projectUpdate.body.replace(/\s+/g, ' ').trim();
    const initiativeStory = initiativeUpdate.body.replace(/\s+/g, ' ').trim();
    if (projectStory.length === 0 || projectStory !== initiativeStory) continue;
    const storyKey = `shared-update:${link.initiativeId}`;
    repeatedStoryByProject.set(link.projectId, storyKey);
    repeatedStoryByInitiative.set(link.initiativeId, storyKey);
  }
  const focusProjectIds = new Set(
    [input.focus.now?.projectId, input.focus.after?.projectId].filter((id): id is string =>
      Boolean(id),
    ),
  );
  const todayProjectIds = new Set(
    input.plan.map((item) => item.projectId).filter((id): id is string => Boolean(id)),
  );
  const linkedInitiativeIds = new Set(
    input.links
      .filter((link) => todayProjectIds.has(link.projectId))
      .map((link) => link.initiativeId),
  );
  const candidates: TodayStatusCandidate[] = [
    ...input.projects.map((row) =>
      statusCandidate(
        row,
        'project',
        focusProjectIds,
        todayProjectIds,
        input.updates,
        input.date,
        repeatedStoryByProject.get(row.id) ?? `project:${row.id}`,
      ),
    ),
    ...input.initiatives.map((row) => ({
      ...statusCandidate(
        row,
        'initiative',
        new Set<string>(),
        linkedInitiativeIds,
        input.updates,
        input.date,
        repeatedStoryByInitiative.get(row.id) ?? `initiative:${row.id}`,
      ),
      linkedToFocus: input.links.some(
        (link) => link.initiativeId === row.id && focusProjectIds.has(link.projectId),
      ),
    })),
  ];
  const selected = selectStatusCards(candidates);
  const projectById = new Map(input.projects.map((row) => [row.id, row]));
  const initiativeById = new Map(input.initiatives.map((row) => [row.id, row]));

  const cards: z.input<typeof HubTodayStatusCard>[] = [];
  for (const candidate of selected) {
    if (candidate.kind === 'project') {
      const row = projectById.get(candidate.id);
      if (!row) continue;
      const nextMilestone = input.milestones.find((item) => item.projectId === row.id);
      cards.push({
        kind: 'project',
        id: row.id,
        organizationId: row.organizationId,
        name: row.name,
        status: row.status,
        health: row.health,
        latestUpdate: serializeUpdate(input.updates.get(`project:${row.id}`)),
        nextMilestone: nextMilestone?.targetDate
          ? {
              id: nextMilestone.id,
              name: nextMilestone.name,
              targetDate: nextMilestone.targetDate.toISOString().slice(0, 10),
            }
          : null,
        progress: input.projectProgress.get(row.id) ?? { completed: 0, total: 0 },
      });
      continue;
    }
    const row = initiativeById.get(candidate.id);
    if (!row) continue;
    cards.push({
      kind: 'initiative',
      id: row.id,
      organizationId: row.organizationId,
      name: row.name,
      status: row.status,
      health: row.health,
      latestUpdate: serializeUpdate(input.updates.get(`initiative:${row.id}`)),
      targetDate: row.targetDate?.toISOString().slice(0, 10) ?? null,
      connectedWork: input.initiativeProgress.get(row.id) ?? {
        onTrack: 0,
        atRisk: 0,
        offTrack: 0,
        total: 0,
      },
    });
  }
  return cards;
}

function statusCandidate(
  row: {
    readonly id: string;
    readonly organizationId: string;
    readonly health: 'on_track' | 'at_risk' | 'off_track' | null;
    readonly targetDate: Date | null;
  },
  kind: 'project' | 'initiative',
  focusIds: ReadonlySet<string>,
  todayIds: ReadonlySet<string>,
  updates: ReadonlyMap<string, typeof statusUpdate.$inferSelect>,
  date: Date,
  storyKey: string,
): TodayStatusCandidate {
  const latest = updates.get(`${kind}:${row.id}`);
  const staleBefore = new Date(date.getTime() - 30 * 24 * 60 * 60 * 1_000);
  const targetSoonAfter = new Date(date.getTime() + 14 * 24 * 60 * 60 * 1_000);
  return {
    id: row.id,
    kind,
    organizationId: row.organizationId,
    storyKey,
    linkedToFocus: focusIds.has(row.id),
    linkedToToday: todayIds.has(row.id),
    risk: row.health === 'off_track' ? 2 : row.health === 'at_risk' ? 1 : 0,
    stale: !latest || latest.createdAt < staleBefore,
    targetSoon: Boolean(row.targetDate && row.targetDate <= targetSoonAfter),
    updatedAt: latest?.createdAt.toISOString() ?? null,
  };
}

function serializeUpdate(
  row: typeof statusUpdate.$inferSelect | undefined,
): { excerpt: string; createdAt: string } | null {
  if (!row) return null;
  return {
    excerpt: row.body.replace(/\s+/g, ' ').trim().slice(0, 180),
    createdAt: row.createdAt.toISOString(),
  };
}

function briefText(
  planState: 'unplanned' | 'active' | 'cleared',
  attentionCount: number,
  hasActionableFocus: boolean,
): string {
  if (attentionCount > 0) {
    return `${String(attentionCount)} ${attentionCount === 1 ? 'item needs' : 'items need'} your attention today.`;
  }
  if (planState === 'unplanned') return 'Athena can fit priorities around the time you have.';
  if (planState === 'cleared')
    return 'Your accepted plan is clear. Athena found a few feasible next moves.';
  if (!hasActionableFocus)
    return 'Your remaining plan is blocked. Athena found feasible work you can move meanwhile.';
  return 'Your next two moves are ready.';
}
