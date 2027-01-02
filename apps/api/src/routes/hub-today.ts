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

  const loaded = await loadHubTodayInputs({ userId, date, orgIds, hubId, actorIds });
  const { accepted, scopedPlanRows, plannedRows } = loaded.planned;
  const candidateTasks = uniqueTasks([
    ...plannedRows,
    ...loaded.dueRows,
    ...loaded.approvalRows,
    ...loaded.blockedRows,
    ...loaded.momentumRows,
  ]);
  const [dependencyFacts, statusWork] = await Promise.all([
    loadDependencyFacts(orgIds, candidateTasks),
    loadStatusWork(orgIds, candidateTasks, loaded.dayStart),
  ]);
  const access = await resolveResourceAccess(userId, [
    ...candidateTasks.map((row) => resourceRef(row, 'task')),
    ...statusWork.projectRows.map((row) => resourceRef(row, 'project')),
    ...statusWork.initiativeRows.map((row) => resourceRef(row, 'initiative')),
  ]);
  const canView = (ref: ResourceAccessRef): boolean =>
    access.get(resourceAccessKey(ref))?.canView === true;
  const visibleTask = (row: TaskRow): boolean => canView(resourceRef(row, 'task'));

  const now = new Date();
  // One read covers the plan, the suggestions, and everything that needs attention.
  const categories = await taskCategoriesFor(candidateTasks.filter(visibleTask));
  const categoryOf = (row: TaskRow): WorkStatusCategory => categories.get(row.id) ?? 'backlog';

  const planCandidates = acceptedTodayCandidates({
    rows: scopedPlanRows,
    visibleTasks: plannedRows.filter(visibleTask),
    categoryOf,
    accepted,
    activeTaskId: loaded.activeTaskId,
    now,
    ...dependencyFacts,
  });
  const planState = acceptedTodayState(accepted, loaded.context.readiness, planCandidates);
  const focus = acceptedTodayFocus(accepted, {
    items: planCandidates,
    now,
    activeTaskId: loaded.activeTaskId,
  });
  const statusCards = buildStatusCards({
    projects: statusWork.projectRows.filter((row) => canView(resourceRef(row, 'project'))),
    initiatives: statusWork.initiativeRows.filter((row) => canView(resourceRef(row, 'initiative'))),
    links: statusWork.initiativeLinks,
    projectProgress: statusWork.projectProgress,
    initiativeProgress: statusWork.initiativeProgress,
    updates: latestUpdates(statusWork.updates),
    milestones: statusWork.milestones,
    focus,
    plan: planCandidates,
    date: loaded.dayStart,
  });
  const suggestions = buildMomentumSuggestions({
    momentumRows: loaded.momentumRows.filter(visibleTask),
    planCandidates,
    dependencyFacts,
    categoryOf,
    context: loaded.context,
    windows: loaded.windows,
    date,
    now,
  });

  const dueToday = loaded.dueRows
    .filter(visibleTask)
    .map((row) => toTaskItem(row, categoryOf(row)));
  const approvals = loaded.approvalRows
    .filter(visibleTask)
    .map((row) => toTaskItem(row, categoryOf(row)));
  const blocked = loaded.blockedRows
    .filter(visibleTask)
    .map((row) => toTaskItem(row, categoryOf(row)));
  const attentionCount = approvals.length + blocked.length + dueToday.length + loaded.inbox;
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
    needsAttention: { approvals, blocked, dueToday, inbox: loaded.inbox },
  };
}

interface HubTodayScope {
  readonly userId: string;
  readonly date: string;
  readonly orgIds: readonly string[];
  readonly hubId: string;
  readonly actorIds: readonly string[];
}

interface HubTodayLoadedInputs {
  readonly dayStart: Date;
  readonly windows: readonly AvailabilityWindow[];
  readonly context: DayContext;
  readonly planned: Awaited<ReturnType<typeof loadPlannedWork>>;
  readonly dueRows: readonly TaskRow[];
  readonly approvalRows: readonly TaskRow[];
  readonly blockedRows: readonly TaskRow[];
  readonly momentumRows: readonly TaskRow[];
  readonly activeTaskId: string | null;
  readonly inbox: number;
}

interface DependencyFacts {
  readonly blockedTaskIds: ReadonlySet<string>;
  readonly impactByTaskId: ReadonlyMap<string, number>;
}

interface MomentumSuggestionInput {
  readonly momentumRows: readonly TaskRow[];
  readonly planCandidates: readonly TodayPlanCandidate[];
  readonly dependencyFacts: DependencyFacts;
  readonly categoryOf: (row: TaskRow) => WorkStatusCategory;
  readonly context: DayContext;
  readonly windows: readonly AvailabilityWindow[];
  readonly date: string;
  readonly now: Date;
}

interface ResourceRefRow {
  readonly id: string;
  readonly organizationId: string;
}

interface AvailableCapacity {
  readonly totalMinutes: number;
  readonly largestSpanMinutes: number;
}

interface ProjectProgressSummary {
  readonly completed: number;
  readonly total: number;
}

interface InitiativeProgressSummary {
  readonly onTrack: number;
  readonly atRisk: number;
  readonly offTrack: number;
  readonly total: number;
}

interface TodayFocus {
  readonly now: TodayPlanCandidate | null;
  readonly after: TodayPlanCandidate | null;
}

interface BuildStatusCardsInput {
  readonly projects: readonly (typeof project.$inferSelect)[];
  readonly initiatives: readonly (typeof initiative.$inferSelect)[];
  readonly links: readonly (typeof initiativeProject.$inferSelect)[];
  readonly projectProgress: ReadonlyMap<string, ProjectProgressSummary>;
  readonly initiativeProgress: ReadonlyMap<string, InitiativeProgressSummary>;
  readonly updates: ReadonlyMap<string, typeof statusUpdate.$inferSelect>;
  readonly milestones: readonly (typeof milestone.$inferSelect)[];
  readonly focus: TodayFocus;
  readonly plan: readonly TodayPlanCandidate[];
  readonly date: Date;
}

interface RepeatedStories {
  readonly byProject: ReadonlyMap<string, string>;
  readonly byInitiative: ReadonlyMap<string, string>;
}

interface StatusCandidateRow {
  readonly id: string;
  readonly organizationId: string;
  readonly health: 'on_track' | 'at_risk' | 'off_track' | null;
  readonly targetDate: Date | null;
}

interface StatusCandidateInput {
  readonly row: StatusCandidateRow;
  readonly kind: 'project' | 'initiative';
  readonly focusIds: ReadonlySet<string>;
  readonly todayIds: ReadonlySet<string>;
  readonly updates: ReadonlyMap<string, typeof statusUpdate.$inferSelect>;
  readonly date: Date;
  readonly storyKey: string;
}

interface SerializedUpdate {
  readonly excerpt: string;
  readonly createdAt: string;
}

async function loadHubTodayInputs(scope: HubTodayScope): Promise<HubTodayLoadedInputs> {
  const { userId, date, orgIds, hubId, actorIds } = scope;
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
  const [context, planned, dueRows, approvalRows, blockedRows, momentumRows, inboxRows] =
    await Promise.all([
      loadDayContext(db, { hubId, userId, date, preferences }),
      loadPlannedWork(orgIds, planRows, { hubId, userId, date, dayStart, dayEnd }),
      db
        .select()
        .from(task)
        .where(
          and(
            inArray(task.organizationId, orgIds),
            isNull(task.archivedAt),
            isNull(task.completedAt),
            isNull(task.canceledAt),
            gte(task.dueDate, dayStart),
            lt(task.dueDate, dayEnd),
          ),
        )
        .limit(60),
      needsYouTaskIds(userId).then((ids) => selectTasks(orgIds, ids)),
      actorIds.length > 0 ? selectBlockedTasks(orgIds, actorIds) : Promise.resolve([]),
      loadMomentumTasks(orgIds, actorIds),
      db
        .select({ n: count() })
        .from(notification)
        .where(and(eq(notification.userId, userId), isNull(notification.readAt))),
    ]);
  return {
    dayStart,
    windows: preferences.windows,
    context,
    planned,
    dueRows,
    approvalRows,
    blockedRows,
    momentumRows,
    activeTaskId: activeIntervals[0]?.taskId ?? null,
    inbox: inboxRows[0]?.n ?? 0,
  };
}

async function loadMomentumTasks(
  orgIds: readonly string[],
  actorIds: readonly string[],
): Promise<TaskRow[]> {
  if (actorIds.length === 0) return [];
  return (
    db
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
  );
}

function buildMomentumSuggestions(
  input: MomentumSuggestionInput,
): z.input<typeof HubTodaySuggestion>[] {
  const capacity = availableCapacity(input.context, input.windows, input.now);
  const plannedIds = new Set(input.planCandidates.map((item) => item.id));
  const selectedMomentum = selectMomentum({
    candidates: input.momentumRows.map((row) => ({
      id: row.id,
      visible: true,
      alreadyPlanned: plannedIds.has(row.id),
      blocked: input.dependencyFacts.blockedTaskIds.has(row.id),
      terminal: row.completedAt !== null || row.canceledAt !== null || row.archivedAt !== null,
      estimateMinutes: row.estimateMinutes ?? 0,
      dependencyImpact: input.dependencyFacts.impactByTaskId.get(row.id) ?? 0,
      priority: row.priority,
      dueDate: row.dueDate?.toISOString().slice(0, 10) ?? null,
      startDate: row.startDate?.toISOString().slice(0, 10) ?? null,
      updatedAt: row.updatedAt.toISOString(),
    })),
    date: input.date,
    remainingMinutes: capacity.totalMinutes,
    largestSpanMinutes: capacity.largestSpanMinutes,
  });
  const momentumById = new Map(input.momentumRows.map((row) => [row.id, row]));
  return selectedMomentum.flatMap((candidate) => {
    const row = momentumById.get(candidate.id);
    if (!row?.estimateMinutes || row.estimateMinutes <= 0) return [];
    const impact = input.dependencyFacts.impactByTaskId.get(row.id) ?? 0;
    return [
      {
        ...toTaskItem(row, input.categoryOf(row)),
        estimateMinutes: row.estimateMinutes,
        dependencyImpact: impact,
        reason: suggestionReason(row, input.date, impact),
      },
    ];
  });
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
  row: ResourceRefRow,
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
): AvailableCapacity {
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

function buildStatusCards(input: BuildStatusCardsInput): z.input<typeof HubTodayStatusCard>[] {
  const repeated = findRepeatedStories(input.links, input.updates);
  const candidates = toStatusCardCandidates(input, repeated);
  const selected = selectStatusCards(candidates);
  return serializeStatusCards(selected, input);
}

function findRepeatedStories(
  links: readonly (typeof initiativeProject.$inferSelect)[],
  updates: ReadonlyMap<string, typeof statusUpdate.$inferSelect>,
): RepeatedStories {
  const byProject = new Map<string, string>();
  const byInitiative = new Map<string, string>();
  const ordered = [...links].sort((left, right) =>
    left.initiativeId.localeCompare(right.initiativeId),
  );
  for (const link of ordered) {
    const projectUpdate = updates.get(`project:${link.projectId}`);
    const initiativeUpdate = updates.get(`initiative:${link.initiativeId}`);
    if (!projectUpdate || !initiativeUpdate) continue;
    const projectStory = projectUpdate.body.replace(/\s+/g, ' ').trim();
    const initiativeStory = initiativeUpdate.body.replace(/\s+/g, ' ').trim();
    if (projectStory.length === 0 || projectStory !== initiativeStory) continue;
    const storyKey = `shared-update:${link.initiativeId}`;
    byProject.set(link.projectId, storyKey);
    byInitiative.set(link.initiativeId, storyKey);
  }
  return { byProject, byInitiative };
}

function toStatusCardCandidates(
  input: BuildStatusCardsInput,
  repeated: RepeatedStories,
): TodayStatusCandidate[] {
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
  return [
    ...input.projects.map((row) =>
      statusCandidate({
        row,
        kind: 'project',
        focusIds: focusProjectIds,
        todayIds: todayProjectIds,
        updates: input.updates,
        date: input.date,
        storyKey: repeated.byProject.get(row.id) ?? `project:${row.id}`,
      }),
    ),
    ...input.initiatives.map((row) => ({
      ...statusCandidate({
        row,
        kind: 'initiative',
        focusIds: new Set<string>(),
        todayIds: linkedInitiativeIds,
        updates: input.updates,
        date: input.date,
        storyKey: repeated.byInitiative.get(row.id) ?? `initiative:${row.id}`,
      }),
      linkedToFocus: input.links.some(
        (link) => link.initiativeId === row.id && focusProjectIds.has(link.projectId),
      ),
    })),
  ];
}

function serializeStatusCards(
  selected: readonly TodayStatusCandidate[],
  input: BuildStatusCardsInput,
): z.input<typeof HubTodayStatusCard>[] {
  const projectById = new Map(input.projects.map((row) => [row.id, row]));
  const initiativeById = new Map(input.initiatives.map((row) => [row.id, row]));
  const cards: z.input<typeof HubTodayStatusCard>[] = [];
  for (const candidate of selected) {
    const card =
      candidate.kind === 'project'
        ? toProjectCard(projectById.get(candidate.id), input)
        : toInitiativeCard(initiativeById.get(candidate.id), input);
    if (card) cards.push(card);
  }
  return cards;
}

function toProjectCard(
  row: typeof project.$inferSelect | undefined,
  input: BuildStatusCardsInput,
): z.input<typeof HubTodayStatusCard> | null {
  if (!row) return null;
  const nextMilestone = input.milestones.find((item) => item.projectId === row.id);
  return {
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
  };
}

function toInitiativeCard(
  row: typeof initiative.$inferSelect | undefined,
  input: BuildStatusCardsInput,
): z.input<typeof HubTodayStatusCard> | null {
  if (!row) return null;
  return {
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
  };
}

function statusCandidate(input: StatusCandidateInput): TodayStatusCandidate {
  const { row, kind, focusIds, todayIds, updates, date, storyKey } = input;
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
): SerializedUpdate | null {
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
