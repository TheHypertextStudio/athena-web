/**
 * `@docket/api` — Task read and list routes (`GET /`, `GET /:id/aggregate-detail`, `GET /:id`).
 *
 * Implements visibility-aware keyset pagination over active tasks and the detail
 * projections consumed by task pages and local-first views.
 */
import { db, project, task, taskLabel } from '@docket/db';
import { TaskDetail, TaskListQuery, TaskOut } from '@docket/work/task-model';
import {
  and,
  desc,
  eq,
  exists,
  getTableColumns,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { Hono } from 'hono';

import type { AppEnv } from '../../context';
import { TaskDetailAggregate } from '../../contracts/detail-aggregate';
import { pageOf } from '../../contracts/pagination';
import { detailCapabilities } from '../../lib/detail-capabilities';
import { encodeListCursor, pageResult, seekAfter } from '../../lib/list-cursor';
import { ok } from '../../lib/ok';
import { nameReferences, type NamedReference } from '../../lib/task-audit';
import { apiDoc } from '../../lib/openapi-route';
import { zParam, zQuery } from '../../lib/validate';
import { buildTaskViewFilter, idParam, type TaskRow } from '../task-helpers';
import { taskListOutput } from '../task-list-output';

import { aggregateIdParam, loadTaskDetail, loadTaskDetailAggregate } from './detail-loader';

/** Input parameters for scanning visibility-filtered task pages. */
interface ScanVisibleTasksInput {
  readonly orgId: string;
  readonly cursor: string | undefined;
  readonly limit: number;
  readonly programFilter: SQL | undefined;
  readonly labelFilter: SQL | undefined;
  readonly milestoneId: string | undefined;
  /** Leaves each description in the database, for a list that will not show it. */
  readonly omitDescription: boolean;
  readonly canView: Awaited<ReturnType<typeof buildTaskViewFilter>>;
}

function buildTaskLabelFilter(orgId: string, labelId: string | undefined): SQL | undefined {
  if (labelId === undefined) return undefined;
  // Label filter: an EXISTS against the join, so a task carrying the label once is returned
  // once — a plain inner join would duplicate rows and corrupt the keyset page size.
  return exists(
    db
      .select({ one: sql`1` })
      .from(taskLabel)
      .where(
        and(
          eq(taskLabel.taskId, task.id),
          eq(taskLabel.labelId, labelId),
          eq(taskLabel.organizationId, orgId),
        ),
      ),
  );
}

async function buildTaskProgramFilter(
  orgId: string,
  programId: string | undefined,
): Promise<SQL | undefined> {
  if (programId === undefined) return undefined;
  // Same "under the Program" union the Program's own work view applies: a task carrying the
  // Program directly, or belonging to one of the Program's Projects.
  const projectRows = await db
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.programId, programId), eq(project.organizationId, orgId)));
  const projectIds = projectRows.map((p) => p.id);
  return projectIds.length > 0
    ? or(eq(task.programId, programId), inArray(task.projectId, projectIds))
    : eq(task.programId, programId);
}

async function scanVisibleTasks(input: ScanVisibleTasksInput): Promise<TaskRow[]> {
  const { orgId, limit, programFilter, labelFilter, milestoneId, omitDescription, canView } = input;
  const columns = getTableColumns(task);
  const selection = omitDescription
    ? { ...columns, description: sql<string | null>`null` }
    : columns;
  const queryAfter = (after: string | undefined) =>
    db
      .select(selection)
      .from(task)
      .where(
        and(
          eq(task.organizationId, orgId),
          isNull(task.archivedAt),
          seekAfter(task.createdAt, task.id, after),
          ...(programFilter ? [programFilter] : []),
          ...(labelFilter ? [labelFilter] : []),
          ...(milestoneId === undefined ? [] : [eq(task.milestoneId, milestoneId)]),
        ),
      )
      .orderBy(desc(task.createdAt), desc(task.id));

  // Access is a predicate rather than a SQL join because the grant cascade spans several
  // optional ancestors. Do not filter a `limit + 1` database page after the fact: a hidden
  // row between two visible rows would then become the cursor boundary and make the latter
  // unreachable. The bounded path scans raw keyset batches until it has one extra *visible*
  // row, so `pageResult` still encodes the last returned visible task.
  const visible: TaskRow[] = [];
  let scanCursor = input.cursor;
  const scanBatchSize = Math.max(limit + 1, 100);
  while (visible.length <= limit) {
    const batch = await queryAfter(scanCursor).limit(scanBatchSize);
    if (batch.length === 0) break;
    visible.push(...batch.filter(canView));
    if (visible.length > limit || batch.length < scanBatchSize) break;
    const lastScanned = batch[batch.length - 1];
    /* v8 ignore next -- @preserve non-empty batch above guarantees a last row */
    if (!lastScanned) break;
    scanCursor = encodeListCursor(lastScanned.createdAt, lastScanned.id);
  }
  return visible;
}

/** Chained task read and list sub-router mounted on the tasks router. */
export const taskReadRoutes = new Hono<AppEnv>()
  .get(
    '/',
    apiDoc({
      tag: 'Tasks',
      summary: 'List tasks',
      response: pageOf(TaskOut),
      description: `List active tasks in the organization, newest first. Tasks use \`createdAt\` and then \`id\` for stable ordering. Archived tasks are excluded.

\`limit\` defaults to 50 and accepts at most 100. Reuse a cursor only with the same \`programId\`, \`labelId\`, and \`milestoneId\` filters. \`labelId\` selects tasks with that label. \`milestoneId\` selects tasks on that milestone. \`programId\` selects tasks attached directly to the program or to one of its projects. \`omit=description\` returns every description as null, which makes a long list much smaller. Docket applies task visibility before filling the page. Organization membership is required. Each item is a {@link TaskOut}; use \`GET /:id\` for dependencies and subtasks.`,
    }),
    zQuery(TaskListQuery),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const { cursor, limit, programId, labelId, milestoneId, omit } = c.req.valid('query');

      const [programFilter, canView] = await Promise.all([
        buildTaskProgramFilter(orgId, programId),
        buildTaskViewFilter(orgId, actorId),
      ]);
      const visible = await scanVisibleTasks({
        orgId,
        cursor,
        limit,
        programFilter,
        labelFilter: buildTaskLabelFilter(orgId, labelId),
        milestoneId,
        omitDescription: omit === 'description',
        canView,
      });
      const { items, nextCursor } = pageResult(visible, limit, (r) => r.createdAt);
      return ok(c, pageOf(TaskOut), {
        items: await taskListOutput(orgId, items),
        nextCursor,
      });
    },
  )
  .get(
    '/:id/aggregate-detail',
    apiDoc({
      tag: 'Tasks',
      summary: 'Get the bounded Task detail aggregate',
      response: TaskDetailAggregate,
      description:
        'Return the task snapshot, the caller’s available controls, team workflow states, and initial document content in one request. Organization-wide picker rosters and optional sections are not included.',
    }),
    zParam(aggregateIdParam),
    async (c) => {
      const { orgId, actorId, capabilities } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const { row, detail, workflowStates } = await loadTaskDetailAggregate(orgId, actorId, id);
      return ok(c, TaskDetailAggregate, {
        target: 'task',
        snapshot: {
          target: 'task',
          organizationId: row.organizationId,
          id: row.id,
          title: row.title,
          status: row.state,
          priority: row.priority,
          updatedAt: row.updatedAt.toISOString(),
        },
        viewer: { actorId },
        capabilities: detailCapabilities(capabilities),
        references: { workflowStates, named: await nameReferences(orgId, taskReferences(detail)) },
        defaultView: { task: detail },
      });
    },
  )
  .get(
    '/:id',
    apiDoc({
      tag: 'Tasks',
      summary: 'Get task detail',
      response: TaskDetail,
      description: `Fetch one task with its full relational context: the flat task fields plus the planning ids omitted from {@link TaskOut} (\`milestoneId\`, \`cycleId\`, \`parentTaskId\`, \`estimate\`), the terminal timestamps (\`completedAt\`/\`canceledAt\`), and three resolved edge lists — \`blocking\` (tasks this one blocks), \`blockedBy\` (tasks blocking this one), and \`subtasks\` (active children). Each edge is a slim {@link TaskRef} carrying \`projectId\` so the UI can render cross-project links.

A cross-org or unknown id 404s (existence-hiding: another tenant's task is indistinguishable from a non-existent one). Subtasks exclude archived children. Requires org membership (\`view\`). Returns {@link TaskDetail}. For just the edge lists without the parent task, see \`GET /:id/dependencies\`; for the canvas projection across many tasks, see the graph endpoint.`,
    }),
    zParam(idParam),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      return ok(c, TaskDetail, await loadTaskDetail(orgId, actorId, id));
    },
  );

/** The reference ids a Task page names, as the detail loader returns them. */
interface TaskReferenceIds {
  readonly assigneeId?: string | null | undefined;
  readonly delegateId?: string | null | undefined;
  readonly projectId?: string | null | undefined;
  readonly programId?: string | null | undefined;
  readonly milestoneId?: string | null | undefined;
  readonly cycleId?: string | null | undefined;
  readonly parentTaskId?: string | null | undefined;
}

/** The entities a Task page names beside its body, for the aggregate to resolve in one pass. */
function taskReferences(detail: TaskReferenceIds): Omit<NamedReference, 'name'>[] {
  const refs: [NamedReference['kind'], string | null | undefined][] = [
    ['actor', detail.assigneeId],
    ['actor', detail.delegateId],
    ['project', detail.projectId],
    ['program', detail.programId],
    ['milestone', detail.milestoneId],
    ['cycle', detail.cycleId],
    ['task', detail.parentTaskId],
  ];
  return refs.flatMap(([kind, id]) => (id ? [{ kind, id }] : []));
}
