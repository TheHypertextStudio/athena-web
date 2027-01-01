/** Cross-workspace candidate selection using canonical resource visibility. */
import { actor, dailyPlanItem, db, task, taskDependency } from '@docket/db';
import type { DailyPlanSnapshot, DailyPlanTask } from '@docket/planning/daily-plan-flow';
import type { ProposalCandidate } from '@docket/planning/daily-proposal';
import type { Interval } from '@docket/planning/intervals';
import { and, eq, inArray, isNull, or, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { timed, type StageTimes } from '../lib/stage-timing';
import { resolveResourceAccess, resourceAccessKey } from '../permissions/resource-access';
import { visibleProjectNames } from '../routes/daily-plan-day-read';
import { topologicalOrder, type DependencyEdge } from './scheduling/day-planner';
import { loadActuals } from './scheduling/repository';
import { type DurationSamples, medianMinutes } from './scheduling/duration-model';

/** Candidate display facts alongside the pure scheduler input. */
export interface VisibleProposalCandidate extends ProposalCandidate {
  readonly projectName: string | null;
  readonly reason: string;
  readonly active: boolean;
}

/** Whose work to read, and for which day. */
export interface ProposalWorkInput {
  readonly userId: string;
  readonly hubId: string;
  readonly date: string;
  /** The plan the person already has, or null when the day has none. */
  readonly draft: DailyPlanSnapshot | null;
  readonly dayEnd: Date;
  readonly now: Date;
  /** Where to record how long each read took. */
  readonly times?: StageTimes | undefined;
}

/** Everything a proposal reads about the person's open work. */
export interface ProposalWork {
  readonly rows: readonly TaskRow[];
  readonly selectedIds: ReadonlySet<string>;
  readonly edges: readonly DependencyEdge[];
  readonly projectNames: ReadonlyMap<string, string>;
  readonly history: ReadonlyMap<string, DurationSamples>;
}

/** The day's draft and ledger facts that rank and describe the work. */
export interface ProposalCandidatesInput {
  readonly draft: DailyPlanSnapshot;
  readonly dayEnd: Date;
  readonly recorded: ReadonlyMap<string, number>;
  readonly recordedIntervals: ReadonlyMap<string, readonly Interval[]>;
  readonly activeTaskIds: ReadonlySet<string>;
}

// Only what ranking and display read. A task row also holds its description, template and sync
// bookkeeping, which add up over thousands of open tasks.
const candidateColumns = {
  id: task.id,
  organizationId: task.organizationId,
  projectId: task.projectId,
  title: task.title,
  priority: task.priority,
  estimateMinutes: task.estimateMinutes,
  startDate: task.startDate,
  dueDate: task.dueDate,
};

type TaskRow = Pick<typeof task.$inferSelect, keyof typeof candidateColumns>;

/** Which open tasks to weigh, and the ones the person already chose for the day. */
interface WorkScope {
  readonly selectedIds: ReadonlySet<string>;
  /** Matches the open tasks assigned to, created by or chosen by the person; null when there can be none. */
  readonly openWork: SQL | undefined | null;
}

async function workScope(input: ProposalWorkInput): Promise<WorkScope> {
  const [memberships, selected] = await Promise.all([
    db
      .select({ id: actor.id })
      .from(actor)
      .where(
        and(
          eq(actor.userId, input.userId),
          eq(actor.kind, 'human'),
          eq(actor.status, 'active'),
          isNull(actor.archivedAt),
        ),
      ),
    db
      .select()
      .from(dailyPlanItem)
      .where(and(eq(dailyPlanItem.hubId, input.hubId), eq(dailyPlanItem.date, input.date))),
  ]);
  const selectedIds = new Set([
    ...(input.draft?.tasks ?? []).map((entry) => entry.taskId),
    ...selected.filter((entry) => entry.status !== 'done').map((entry) => entry.refTaskId),
  ]);
  const actorIds = memberships.map((membership) => membership.id);
  if (actorIds.length === 0 && selectedIds.size === 0) return { selectedIds, openWork: null };
  return {
    selectedIds,
    openWork: and(
      // Finished work is never proposed, so its rows and access checks are not worth loading.
      isNull(task.archivedAt),
      isNull(task.completedAt),
      isNull(task.canceledAt),
      or(
        actorIds.length > 0 ? inArray(task.assigneeId, actorIds) : undefined,
        actorIds.length > 0 ? inArray(task.createdBy, actorIds) : undefined,
        selectedIds.size > 0 ? inArray(task.id, [...selectedIds]) : undefined,
      ),
    ),
  };
}

/** The unfinished tasks that hold back the matching work. */
async function loadBlockers(openWork: SQL | undefined): Promise<DependencyEdge[]> {
  const blocking = alias(task, 'blocking_task');
  return (
    db
      .select({
        blockingTaskId: taskDependency.blockingTaskId,
        blockedTaskId: taskDependency.blockedTaskId,
      })
      .from(taskDependency)
      // Matched by the same condition as the work itself, instead of sending every task's id back.
      .innerJoin(task, eq(task.id, taskDependency.blockedTaskId))
      .innerJoin(blocking, eq(blocking.id, taskDependency.blockingTaskId))
      .where(
        and(
          openWork,
          isNull(blocking.completedAt),
          isNull(blocking.canceledAt),
          isNull(blocking.archivedAt),
        ),
      )
  );
}

function eligibleTask(
  row: TaskRow,
  input: ProposalWorkInput,
  selectedIds: ReadonlySet<string>,
): boolean {
  if (input.draft?.settings?.excludedTaskIds?.includes(row.id)) return false;
  return selectedIds.has(row.id) || !row.startDate || row.startDate < input.dayEnd;
}

async function visibleCandidates(
  rows: TaskRow[],
  input: ProposalWorkInput,
  selectedIds: ReadonlySet<string>,
): Promise<TaskRow[]> {
  const refs = rows.map((row) => ({
    kind: 'task' as const,
    id: row.id,
    organizationId: row.organizationId,
  }));
  const access = await resolveResourceAccess(input.userId, refs);
  return rows.filter(
    (row) =>
      access.get(
        resourceAccessKey({ kind: 'task', id: row.id, organizationId: row.organizationId }),
      )?.canView && eligibleTask(row, input, selectedIds),
  );
}

function orderCandidates(
  { rows, selectedIds, edges }: ProposalWork,
  input: ProposalCandidatesInput,
): TaskRow[] {
  const order = topologicalOrder(
    rows.map((row) => ({
      taskId: row.id,
      organizationId: row.organizationId,
      title: row.title,
      priority: row.priority,
      estimateMinutes: row.estimateMinutes,
      startDate: row.startDate?.getTime() ?? null,
      dueDate: row.dueDate?.getTime() ?? null,
    })),
    edges,
  );
  const rank = new Map(order.map((entry, index) => [entry.taskId, index]));
  const explicitOrder = new Map(input.draft.tasks.map((entry) => [entry.taskId, entry.sort]));
  return [...rows].sort((left, right) => {
    const ranked = (rank.get(left.id) ?? 0) - (rank.get(right.id) ?? 0);
    if (input.draft.settings?.sequenceEdited)
      return (
        (explicitOrder.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
          (explicitOrder.get(right.id) ?? Number.MAX_SAFE_INTEGER) || ranked
      );
    return Number(selectedIds.has(right.id)) - Number(selectedIds.has(left.id)) || ranked;
  });
}

function selectionReason(
  row: TaskRow,
  input: ProposalCandidatesInput,
  selectedIds: ReadonlySet<string>,
  projectName: string | null,
): string {
  if (selectedIds.has(row.id)) return 'Selected for today';
  if (row.dueDate && row.dueDate < input.dayEnd) return 'Due today or overdue';
  if (projectName) return `Next task in ${projectName}`;
  return 'Existing backlog work';
}

function candidateDuration(
  row: TaskRow,
  edited: DailyPlanTask | undefined,
  history: number | null,
): { minutes: number; source: ProposalCandidate['durationSource'] } {
  const budget =
    edited?.durationSource === 'default' && !edited.durationResolved
      ? undefined
      : edited?.plannedMinutes;
  const duration = resolveCandidateDuration(budget, row.estimateMinutes, history);
  return {
    minutes: duration.minutes,
    source: budget !== undefined ? (edited?.durationSource ?? duration.source) : duration.source,
  };
}

/** The unfinished blockers of each blocked task. */
function blockersByTask(edges: readonly DependencyEdge[]): Map<string, string[]> {
  const blockers = new Map<string, string[]>();
  for (const edge of edges) {
    const known = blockers.get(edge.blockedTaskId);
    if (known) known.push(edge.blockingTaskId);
    else blockers.set(edge.blockedTaskId, [edge.blockingTaskId]);
  }
  return blockers;
}

/** Read the open work the person selected, was assigned or created, and can see. */
export async function loadProposalWork(input: ProposalWorkInput): Promise<ProposalWork> {
  const times = input.times ?? {};
  const { selectedIds, openWork } = await timed(times, 'scopeMs', workScope(input));
  if (openWork === null)
    return { rows: [], selectedIds, edges: [], projectNames: new Map(), history: new Map() };
  const [rows, edges, actuals] = await Promise.all([
    timed(times, 'rowsMs', Promise.resolve(db.select(candidateColumns).from(task).where(openWork))),
    timed(times, 'edgesMs', loadBlockers(openWork)),
    timed(
      times,
      'actualsMs',
      loadActuals(db, input.hubId, new Date(input.now.getTime() - 120 * 86_400_000)),
    ),
  ]);
  const [eligible, projectNames] = await Promise.all([
    timed(times, 'accessMs', visibleCandidates(rows, input, selectedIds)),
    timed(times, 'projectsMs', visibleProjectNames(input.userId, rows)),
  ]);
  const eligibleIds = new Set(eligible.map((row) => row.id));
  return {
    rows: eligible,
    selectedIds,
    edges: edges.filter((edge) => eligibleIds.has(edge.blockedTaskId)),
    projectNames,
    history: actuals.byTaskId,
  };
}

/** Rank the person's work for one day and describe why each task is on the list. */
export function proposalCandidates(
  work: ProposalWork,
  input: ProposalCandidatesInput,
): VisibleProposalCandidate[] {
  const { selectedIds, projectNames, history } = work;
  const blockers = blockersByTask(work.edges);
  const drafted = new Map(input.draft.tasks.map((entry) => [entry.taskId, entry]));
  return orderCandidates(work, input).map((row) => {
    const edited = drafted.get(row.id);
    const duration = candidateDuration(
      row,
      edited,
      medianMinutes(history.get(row.id)?.minutes ?? []),
    );
    const projectName = row.projectId ? (projectNames.get(row.projectId) ?? null) : null;
    return {
      taskId: row.id,
      organizationId: row.organizationId,
      projectId: row.projectId,
      projectName,
      title: row.title,
      plannedMinutes: duration.minutes,
      recordedMinutes: input.recorded.get(row.id) ?? 0,
      recordedIntervals: input.recordedIntervals.get(row.id) ?? [],
      durationSource: duration.source,
      selectionSource:
        edited?.selectionSource ?? (selectedIds.has(row.id) ? 'explicit' : 'suggested'),
      blockerIds: blockers.get(row.id) ?? [],
      reason: selectionReason(row, input, selectedIds, projectName),
      active: input.activeTaskIds.has(row.id),
    };
  });
}

/** Resolve the full daily budget; the proposal engine subtracts recorded work once. */
export function resolveCandidateDuration(
  edited: number | undefined,
  estimate: number | null,
  history: number | null,
): { minutes: number; source: ProposalCandidate['durationSource'] } {
  if (edited !== undefined) return { minutes: edited, source: 'edited' };
  if (estimate !== null && estimate > 0)
    return { minutes: Math.round(estimate), source: 'estimate' };
  if (history !== null && history > 0) return { minutes: history, source: 'history' };
  return { minutes: 45, source: 'default' };
}
