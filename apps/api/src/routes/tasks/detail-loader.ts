/**
 * `@docket/api` — Task detail, aggregate-detail projection, and search-index helpers.
 *
 * Shared by the task read, expansion, and lifecycle routes to keep visibility-filtered
 * detail serialization and search write-through consistent across endpoints.
 */
import { db, task, taskDependency, taskRelatedTask } from '@docket/db';
import { TaskId } from '@docket/work/ids';
import { TaskDetail } from '@docket/work/task-model';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import type { TaskDetailAggregate } from '../../contracts/detail-aggregate';
import { NotFoundError } from '../../error';
import { labelsForSubject } from '../../lib/labels';
import { rawResultRows } from '../../lib/raw-result';
import { enqueueSearchDelete, enqueueSearchUpsert } from '../../search/write-through';
import { loadTaskDetailRow } from '../task-detail-row';
import { buildTaskViewFilter, loadTask, toOut, toRef, type TaskRow } from '../task-helpers';

/** A single row returned by the aggregate related-tasks union query. */
interface RelatedTaskRow {
  readonly relation: 'parent' | 'blockedBy' | 'blocking' | 'subtask' | 'related';
  readonly id: string;
  readonly title: string;
  readonly state: string;
  readonly teamId: string;
  readonly projectId: string | null;
  readonly programId: string | null;
  readonly visibility: 'public' | 'private';
}

/** A minimal task edge row selected for visibility filtering in detail responses. */
interface TaskEdgeRow {
  readonly id: string;
  readonly title: string;
  readonly state: string;
  readonly teamId: string;
  readonly projectId: string | null;
  readonly programId: string | null;
  readonly visibility: 'public' | 'private';
}

/** Loaded task row, workflow states, and detail projection for aggregate-detail responses. */
export interface TaskDetailAggregateResult {
  readonly row: Awaited<ReturnType<typeof loadTask>>;
  readonly detail: z.input<typeof TaskDetail>;
  readonly workflowStates: z.input<typeof TaskDetailAggregate>['references']['workflowStates'];
}

/** The aggregate route refuses malformed Task ids before it can start a data read. */
export const aggregateIdParam = z.object({ id: TaskId });

/** The task representation and one opaque operation token returned by description expansion. */
export const TaskExpansionOut = z.object({
  task: TaskDetail,
  undoToken: z.string().nullable(),
});

/**
 * Ride the shared write-through seam for every task write.
 *
 * @remarks
 * Calling `enqueueSearchIndexJob` directly here would quietly skip the two other things that seam
 * does: MCP subscribers would never learn the task changed, and a task description's references
 * would never be extracted. Anything that writes a task goes through {@link enqueueSearchUpsert}.
 *
 * @param organizationId - Tenant scoping the search index entry.
 * @param entityId - Task identifier to index or delete.
 * @param operation - Write-through operation (`upsert` by default).
 */
export async function enqueueTaskSearchIndex(
  organizationId: string,
  entityId: string,
  operation: 'upsert' | 'delete' = 'upsert',
): Promise<void> {
  await (operation === 'upsert'
    ? enqueueSearchUpsert(organizationId, 'task', entityId)
    : enqueueSearchDelete(organizationId, 'task', entityId));
}

async function fetchAggregateRelatedRows(
  orgId: string,
  parentTaskId: string | null,
  id: string,
): Promise<RelatedTaskRow[]> {
  const relatedResult = await db.execute(sql`
    WITH related AS (
      SELECT 'parent'::text AS relation, t.id, t.title, t.state,
        t.team_id AS "teamId", t.project_id AS "projectId",
        t.program_id AS "programId", t.visibility
      FROM task t
      WHERE t.id = ${parentTaskId}
        AND t.organization_id = ${orgId}
        AND t.archived_at IS NULL
      UNION ALL
      SELECT 'blockedBy'::text AS relation, t.id, t.title, t.state,
        t.team_id AS "teamId", t.project_id AS "projectId",
        t.program_id AS "programId", t.visibility
      FROM task_dependency d
      INNER JOIN task t ON t.id = d.blocking_task_id
      WHERE d.blocked_task_id = ${id}
        AND d.organization_id = ${orgId}
        AND t.archived_at IS NULL
      UNION ALL
      SELECT 'blocking'::text AS relation, t.id, t.title, t.state,
        t.team_id AS "teamId", t.project_id AS "projectId",
        t.program_id AS "programId", t.visibility
      FROM task_dependency d
      INNER JOIN task t ON t.id = d.blocked_task_id
      WHERE d.blocking_task_id = ${id}
        AND d.organization_id = ${orgId}
        AND t.archived_at IS NULL
      UNION ALL
      SELECT 'subtask'::text AS relation, t.id, t.title, t.state,
        t.team_id AS "teamId", t.project_id AS "projectId",
        t.program_id AS "programId", t.visibility
      FROM task t
      WHERE t.parent_task_id = ${id}
        AND t.organization_id = ${orgId}
        AND t.archived_at IS NULL
      UNION ALL
      SELECT 'related'::text AS relation, t.id, t.title, t.state,
        t.team_id AS "teamId", t.project_id AS "projectId",
        t.program_id AS "programId", t.visibility
      FROM task_related_task r
      INNER JOIN task t ON t.id = CASE
        WHEN r.task_id = ${id} THEN r.related_task_id
        ELSE r.task_id
      END
      WHERE (r.task_id = ${id} OR r.related_task_id = ${id})
        AND r.organization_id = ${orgId}
        AND t.archived_at IS NULL
    )
    SELECT * FROM related
  `);
  return rawResultRows<RelatedTaskRow>(relatedResult);
}

/**
 * Read the Task content needed by both the legacy detail route and the local-first aggregate.
 *
 * @param orgId - The tenant that scopes every read.
 * @param actorId - The caller whose task grants filter the related records.
 * @param id - The Task to read.
 * @returns The Task row, its filtered detail projection, and its own team's workflow states.
 */
export async function loadTaskDetailAggregate(
  orgId: string,
  actorId: string,
  id: string,
): Promise<TaskDetailAggregateResult> {
  const [taskWithTeamRows, canView] = await Promise.all([
    loadTaskDetailRow(orgId, id),
    buildTaskViewFilter(orgId, actorId),
  ]);
  const taskWithTeam = taskWithTeamRows[0];
  if (!taskWithTeam) throw new NotFoundError('Task not found');
  const { row, workflowStates } = taskWithTeam;
  if (!canView(row)) throw new NotFoundError('Task not found');

  const [rawRelatedRows, labels] = await Promise.all([
    fetchAggregateRelatedRows(orgId, row.parentTaskId, id),
    labelsForSubject('task', orgId, row.id),
  ]);
  const relatedRows = rawRelatedRows.filter(canView);
  const related = (relation: RelatedTaskRow['relation']) =>
    relatedRows.filter((candidate) => candidate.relation === relation);
  const visibleParentId = related('parent')[0]?.id ?? null;

  return {
    row,
    workflowStates,
    detail: {
      ...toOut(row, labels),
      sourcePeople: taskWithTeam.sourcePeople,
      milestoneId: row.milestoneId,
      cycleId: row.cycleId,
      parentTaskId: visibleParentId,
      estimate: row.estimate,
      estimateMinutes: row.estimateMinutes,
      completedAt: row.completedAt?.toISOString() ?? null,
      canceledAt: row.canceledAt?.toISOString() ?? null,
      blocking: related('blocking').map(toRef),
      blockedBy: related('blockedBy').map(toRef),
      subtasks: related('subtask').map(toRef),
      relatedTasks: related('related').map(toRef),
    },
  };
}

interface TaskDetailRelations {
  readonly visibleParentId: string | null;
  readonly blockedByRows: TaskEdgeRow[];
  readonly blockingRows: TaskEdgeRow[];
  readonly subtaskRows: TaskEdgeRow[];
  readonly relatedTaskRows: TaskEdgeRow[];
}

async function fetchVisibleParentId(
  orgId: string,
  parentTaskId: string | null,
  canView: Awaited<ReturnType<typeof buildTaskViewFilter>>,
): Promise<string | null> {
  if (parentTaskId === null) return null;
  const parentRows = await db
    .select({
      id: task.id,
      teamId: task.teamId,
      projectId: task.projectId,
      programId: task.programId,
      visibility: task.visibility,
    })
    .from(task)
    .where(and(eq(task.id, parentTaskId), eq(task.organizationId, orgId), isNull(task.archivedAt)))
    .limit(1);
  return parentRows[0] && canView(parentRows[0]) ? parentRows[0].id : null;
}

async function fetchTaskDetailRelations(
  orgId: string,
  id: string,
  parentTaskId: string | null,
  canView: Awaited<ReturnType<typeof buildTaskViewFilter>>,
): Promise<TaskDetailRelations> {
  const edgeColumns = {
    id: task.id,
    title: task.title,
    state: task.state,
    teamId: task.teamId,
    projectId: task.projectId,
    programId: task.programId,
    visibility: task.visibility,
  };
  const [visibleParentId, blockedByRows, blockingRows, subtaskRows, relatedTaskRows] =
    await Promise.all([
      fetchVisibleParentId(orgId, parentTaskId, canView),
      db
        .select(edgeColumns)
        .from(taskDependency)
        .innerJoin(task, eq(taskDependency.blockingTaskId, task.id))
        .where(
          and(
            eq(taskDependency.blockedTaskId, id),
            eq(taskDependency.organizationId, orgId),
            isNull(task.archivedAt),
          ),
        ),
      db
        .select(edgeColumns)
        .from(taskDependency)
        .innerJoin(task, eq(taskDependency.blockedTaskId, task.id))
        .where(
          and(
            eq(taskDependency.blockingTaskId, id),
            eq(taskDependency.organizationId, orgId),
            isNull(task.archivedAt),
          ),
        ),
      db
        .select(edgeColumns)
        .from(task)
        .where(
          and(eq(task.parentTaskId, id), eq(task.organizationId, orgId), isNull(task.archivedAt)),
        ),
      db
        .select(edgeColumns)
        .from(taskRelatedTask)
        .innerJoin(
          task,
          or(
            and(eq(taskRelatedTask.taskId, id), eq(task.id, taskRelatedTask.relatedTaskId)),
            and(eq(taskRelatedTask.relatedTaskId, id), eq(task.id, taskRelatedTask.taskId)),
          ),
        )
        .where(
          and(
            eq(taskRelatedTask.organizationId, orgId),
            isNull(task.archivedAt),
            or(eq(taskRelatedTask.taskId, id), eq(taskRelatedTask.relatedTaskId, id)),
          ),
        ),
    ]);
  return { visibleParentId, blockedByRows, blockingRows, subtaskRows, relatedTaskRows };
}

/**
 * Load the visibility-filtered {@link TaskDetail} projection used by task-detail responses.
 *
 * @param orgId - Tenant scoping the read.
 * @param actorId - Caller whose visibility filter gates the task and its edges.
 * @param id - Target task ID.
 * @param loaded - Optional pre-loaded task row to avoid a duplicate read.
 * @returns Serialized task detail projection with visible edge lists.
 */
export async function loadTaskDetail(
  orgId: string,
  actorId: string,
  id: string,
  loaded?: TaskRow,
): Promise<z.input<typeof TaskDetail>> {
  const row = loaded ?? (await loadTask(orgId, id));
  const canView = await buildTaskViewFilter(orgId, actorId);
  if (!canView(row)) throw new NotFoundError('Task not found');

  const [relations, labels] = await Promise.all([
    fetchTaskDetailRelations(orgId, id, row.parentTaskId, canView),
    labelsForSubject('task', orgId, row.id),
  ]);

  return {
    ...toOut(row, labels),
    milestoneId: row.milestoneId,
    cycleId: row.cycleId,
    parentTaskId: relations.visibleParentId,
    estimate: row.estimate,
    estimateMinutes: row.estimateMinutes,
    completedAt: row.completedAt?.toISOString() ?? null,
    canceledAt: row.canceledAt?.toISOString() ?? null,
    blocking: relations.blockingRows.filter(canView).map(toRef),
    blockedBy: relations.blockedByRows.filter(canView).map(toRef),
    subtasks: relations.subtaskRows.filter(canView).map(toRef),
    relatedTasks: relations.relatedTaskRows.filter(canView).map(toRef),
  };
}
