import {
  type dailyPlanItem,
  db,
  initiative,
  initiativeProject,
  milestone,
  project,
  task,
  taskDependency,
  update as statusUpdate,
} from '@docket/db';
import { and, asc, count, desc, eq, exists, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { acceptedTodayRows, loadAcceptedToday, type AcceptedToday } from './hub-today-accepted';
import type { TaskRow } from './hub-helpers';

type PlanRow = typeof dailyPlanItem.$inferSelect;
type ProjectRow = typeof project.$inferSelect;
type InitiativeRow = typeof initiative.$inferSelect;
type InitiativeLink = typeof initiativeProject.$inferSelect;
type StatusUpdateRow = typeof statusUpdate.$inferSelect;

/** Select live and closed Tasks by id within the caller's workspaces. */
export async function selectTasks(
  orgIds: readonly string[],
  ids: readonly string[],
): Promise<TaskRow[]> {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(task)
    .where(and(inArray(task.organizationId, orgIds), inArray(task.id, ids)));
}

/** The day a plan is read for. */
export interface PlannedDay {
  readonly hubId: string;
  readonly userId: string;
  readonly date: string;
  readonly dayStart: Date;
  readonly dayEnd: Date;
}

/** The day's plan as accepted, the rows it covers, and the Tasks they name. */
export interface PlannedWork {
  readonly accepted: AcceptedToday;
  readonly scopedPlanRows: PlanRow[];
  readonly plannedRows: TaskRow[];
}

/** Read the accepted plan for a day, then the Tasks on it. */
export async function loadPlannedWork(
  orgIds: readonly string[],
  planRows: readonly PlanRow[],
  day: PlannedDay,
): Promise<PlannedWork> {
  const accepted = await loadAcceptedToday(day);
  const scopedPlanRows = acceptedTodayRows(planRows, orgIds, accepted);
  const plannedIds = [...new Set(scopedPlanRows.map((row) => row.refTaskId))];
  return { accepted, scopedPlanRows, plannedRows: await selectTasks(orgIds, plannedIds) };
}

/**
 * Select the caller's live tasks blocked by at least one blocker that is still open.
 *
 * @remarks
 * Both sides are filtered to live work, which the surrounding queries have always done and this one
 * did not. Without it an archived, completed, or canceled task stayed in "Blocked" forever, and a
 * blocker that was itself canceled or archived went on blocking something it could no longer
 * affect. Neither was visible while Today rendered this list as a number.
 *
 * The database picks the blocked Tasks. Reading every open Task the caller holds, descriptions
 * included, to find the few that are blocked was most of the data Today asked for.
 */
export async function selectBlockedTasks(
  orgIds: readonly string[],
  actorIds: readonly string[],
): Promise<TaskRow[]> {
  const blocking = alias(task, 'blocking');
  return db
    .select()
    .from(task)
    .where(
      and(
        inArray(task.organizationId, orgIds),
        inArray(task.assigneeId, actorIds),
        isNull(task.archivedAt),
        isNull(task.completedAt),
        isNull(task.canceledAt),
        exists(
          db
            .select({ one: sql`1` })
            .from(taskDependency)
            .innerJoin(blocking, eq(blocking.id, taskDependency.blockingTaskId))
            .where(
              and(
                eq(taskDependency.blockedTaskId, task.id),
                isNull(blocking.completedAt),
                isNull(blocking.canceledAt),
                isNull(blocking.archivedAt),
              ),
            ),
        ),
      ),
    );
}

/** Which candidates are blocked, and how many open Tasks each one holds up. */
export async function loadDependencyFacts(
  orgIds: readonly string[],
  candidates: readonly TaskRow[],
): Promise<{ blockedTaskIds: Set<string>; impactByTaskId: Map<string, number> }> {
  if (candidates.length === 0) return { blockedTaskIds: new Set(), impactByTaskId: new Map() };
  const ids = candidates.map((row) => row.id);
  const edges = await db
    .select()
    .from(taskDependency)
    .where(
      and(
        inArray(taskDependency.organizationId, orgIds),
        or(inArray(taskDependency.blockingTaskId, ids), inArray(taskDependency.blockedTaskId, ids)),
      ),
    );
  const relatedIds = [
    ...new Set(edges.flatMap((edge) => [edge.blockingTaskId, edge.blockedTaskId])),
  ];
  const related = relatedIds.length
    ? await db
        .select({
          id: task.id,
          completedAt: task.completedAt,
          canceledAt: task.canceledAt,
          archivedAt: task.archivedAt,
        })
        .from(task)
        .where(inArray(task.id, relatedIds))
    : [];
  // Match selectBlockedTasks: canceled or archived tasks neither block work nor inflate impact.
  const closedById = new Map(
    related.map((r) => [
      r.id,
      r.completedAt !== null || r.canceledAt !== null || r.archivedAt !== null,
    ]),
  );
  const blockedTaskIds = new Set<string>();
  const impactByTaskId = new Map<string, number>();
  for (const edge of edges) {
    if (!closedById.get(edge.blockingTaskId)) blockedTaskIds.add(edge.blockedTaskId);
    if (!closedById.get(edge.blockedTaskId)) {
      impactByTaskId.set(edge.blockingTaskId, (impactByTaskId.get(edge.blockingTaskId) ?? 0) + 1);
    }
  }
  return { blockedTaskIds, impactByTaskId };
}

/** Completed and total task counts for a project in status rollups. */
export interface StatusProjectProgress {
  readonly completed: number;
  readonly total: number;
}

/** Health distribution counts for an initiative in status rollups. */
export interface StatusInitiativeProgress {
  readonly onTrack: number;
  readonly atRisk: number;
  readonly offTrack: number;
  readonly total: number;
}

/** The Projects and Initiatives Today's status cards may show, with what each card needs. */
export interface StatusWork {
  readonly projectRows: ProjectRow[];
  readonly initiativeRows: InitiativeRow[];
  readonly initiativeLinks: InitiativeLink[];
  readonly milestones: (typeof milestone.$inferSelect)[];
  readonly updates: StatusUpdateRow[];
  readonly projectProgress: ReadonlyMap<string, StatusProjectProgress>;
  readonly initiativeProgress: ReadonlyMap<string, StatusInitiativeProgress>;
}

async function selectStatusProjects(
  orgIds: readonly string[],
  candidateTasks: readonly TaskRow[],
): Promise<ProjectRow[]> {
  const candidateProjectIds = [
    ...new Set(
      candidateTasks.map((row) => row.projectId).filter((id): id is string => id !== null),
    ),
  ].slice(0, 40);
  const [candidateProjectRows, recentProjectRows] = await Promise.all([
    candidateProjectIds.length > 0
      ? db
          .select()
          .from(project)
          .where(
            and(
              inArray(project.organizationId, orgIds),
              inArray(project.id, candidateProjectIds),
              isNull(project.archivedAt),
            ),
          )
      : Promise.resolve([]),
    db
      .select()
      .from(project)
      .where(
        and(
          inArray(project.organizationId, orgIds),
          inArray(project.status, ['planned', 'active']),
          isNull(project.archivedAt),
        ),
      )
      .orderBy(desc(project.updatedAt), project.id)
      .limit(40),
  ]);
  return [
    ...new Map(
      [...candidateProjectRows, ...recentProjectRows].map((row) => [row.id, row]),
    ).values(),
  ].slice(0, 40);
}

async function loadInitiativeFacts(initiativeIds: readonly string[], orgIds: readonly string[]) {
  const [directInitiativeLinks, initiativeUpdates, initiativeProgressRows] = await Promise.all([
    initiativeIds.length > 0
      ? db
          .select()
          .from(initiativeProject)
          .where(inArray(initiativeProject.initiativeId, initiativeIds))
          .limit(200)
      : Promise.resolve([]),
    initiativeIds.length > 0
      ? db
          .selectDistinctOn([statusUpdate.subjectId])
          .from(statusUpdate)
          .where(
            and(
              inArray(statusUpdate.organizationId, orgIds),
              eq(statusUpdate.subjectType, 'initiative'),
              inArray(statusUpdate.subjectId, initiativeIds),
            ),
          )
          .orderBy(statusUpdate.subjectId, desc(statusUpdate.createdAt), desc(statusUpdate.id))
      : Promise.resolve([]),
    initiativeIds.length > 0
      ? db
          .select({
            initiativeId: initiativeProject.initiativeId,
            total: count(project.id),
            onTrack: sql<number>`count(*) filter (where ${project.health} = 'on_track')`.mapWith(
              Number,
            ),
            atRisk: sql<number>`count(*) filter (where ${project.health} = 'at_risk')`.mapWith(
              Number,
            ),
            offTrack: sql<number>`count(*) filter (where ${project.health} = 'off_track')`.mapWith(
              Number,
            ),
          })
          .from(initiativeProject)
          .innerJoin(project, eq(project.id, initiativeProject.projectId))
          .where(
            and(inArray(initiativeProject.initiativeId, initiativeIds), isNull(project.archivedAt)),
          )
          .groupBy(initiativeProject.initiativeId)
      : Promise.resolve([]),
  ]);
  return { directInitiativeLinks, initiativeUpdates, initiativeProgressRows };
}

async function loadProjectFacts(
  projectIds: readonly string[],
  orgIds: readonly string[],
  dayStart: Date,
) {
  const [
    projectProgressRows,
    projectUpdates,
    milestones,
    projectInitiativeLinks,
    recentInitiatives,
  ] = await Promise.all([
    projectIds.length > 0
      ? db
          .select({
            projectId: task.projectId,
            total: count(task.id),
            completed: count(task.completedAt),
          })
          .from(task)
          .where(and(inArray(task.projectId, projectIds), isNull(task.archivedAt)))
          .groupBy(task.projectId)
      : Promise.resolve([]),
    projectIds.length > 0
      ? db
          .selectDistinctOn([statusUpdate.subjectId])
          .from(statusUpdate)
          .where(
            and(
              inArray(statusUpdate.organizationId, orgIds),
              eq(statusUpdate.subjectType, 'project'),
              inArray(statusUpdate.subjectId, projectIds),
            ),
          )
          .orderBy(statusUpdate.subjectId, desc(statusUpdate.createdAt), desc(statusUpdate.id))
      : Promise.resolve([]),
    projectIds.length > 0
      ? db
          .selectDistinctOn([milestone.projectId])
          .from(milestone)
          .where(
            and(
              inArray(milestone.projectId, projectIds),
              gte(milestone.targetDate, dayStart),
              isNull(milestone.archivedAt),
            ),
          )
          .orderBy(milestone.projectId, asc(milestone.targetDate), milestone.id)
      : Promise.resolve([]),
    projectIds.length > 0
      ? db
          .select()
          .from(initiativeProject)
          .where(inArray(initiativeProject.projectId, projectIds))
          .limit(200)
      : Promise.resolve([]),
    db
      .select()
      .from(initiative)
      .where(
        and(
          inArray(initiative.organizationId, orgIds),
          inArray(initiative.status, ['proposed', 'active']),
          isNull(initiative.archivedAt),
        ),
      )
      .orderBy(desc(initiative.updatedAt), initiative.id)
      .limit(20),
  ]);
  return {
    projectProgressRows,
    projectUpdates,
    milestones,
    projectInitiativeLinks,
    recentInitiatives,
  };
}

async function selectStatusInitiatives(
  orgIds: readonly string[],
  projectInitiativeLinks: readonly InitiativeLink[],
  recentInitiatives: readonly InitiativeRow[],
): Promise<InitiativeRow[]> {
  const linkedInitiativeIds = [...new Set(projectInitiativeLinks.map((link) => link.initiativeId))];
  const linkedInitiatives =
    linkedInitiativeIds.length > 0
      ? await db
          .select()
          .from(initiative)
          .where(
            and(
              inArray(initiative.organizationId, orgIds),
              inArray(initiative.id, linkedInitiativeIds),
              isNull(initiative.archivedAt),
            ),
          )
      : [];
  return [
    ...new Map([...linkedInitiatives, ...recentInitiatives].map((row) => [row.id, row])).values(),
  ].slice(0, 20);
}

/** Read the Projects and Initiatives for Today's status cards, starting from the candidate Tasks. */
export async function loadStatusWork(
  orgIds: readonly string[],
  candidateTasks: readonly TaskRow[],
  dayStart: Date,
): Promise<StatusWork> {
  const projectRows = await selectStatusProjects(orgIds, candidateTasks);
  const facts = await loadProjectFacts(
    projectRows.map((row) => row.id),
    orgIds,
    dayStart,
  );
  const { projectProgressRows, projectUpdates, milestones, projectInitiativeLinks } = facts;
  const initiativeRows = await selectStatusInitiatives(
    orgIds,
    projectInitiativeLinks,
    facts.recentInitiatives,
  );
  const { directInitiativeLinks, initiativeUpdates, initiativeProgressRows } =
    await loadInitiativeFacts(
      initiativeRows.map((row) => row.id),
      orgIds,
    );
  const initiativeLinks = [
    ...new Map(
      [...projectInitiativeLinks, ...directInitiativeLinks].map((row) => [
        `${row.initiativeId}:${row.projectId}`,
        row,
      ]),
    ).values(),
  ];

  return {
    projectRows,
    initiativeRows,
    initiativeLinks,
    milestones,
    updates: [...projectUpdates, ...initiativeUpdates],
    projectProgress: new Map(
      projectProgressRows.flatMap((row) =>
        row.projectId === null
          ? []
          : [[row.projectId, { completed: row.completed, total: row.total }] as const],
      ),
    ),
    initiativeProgress: new Map(
      initiativeProgressRows.map(({ initiativeId, ...counts }) => [initiativeId, counts]),
    ),
  };
}
