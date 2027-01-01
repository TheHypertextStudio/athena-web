/** `@docket/api` — task dependency-graph router (mounted at `/v1/orgs/:orgId/graph`). */
import { db, task, taskDependency, taskLabel } from '@docket/db';
import {
  dependencyEdgeId,
  GraphOut,
  subtaskEdgeId,
  type TaskGraphNode,
} from '@docket/work/task-model';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zQuery } from '../lib/validate';

import { buildTaskViewFilter, loadNeighborhood, type TaskRow } from './task-helpers';

/**
 * Scope selector for the graph read. All three are host-driven and mutually layerable:
 * `rootTaskId` (neighborhood) takes precedence; otherwise `projectId` narrows to one
 * project; otherwise the whole org. Every scope is permission-filtered identically.
 */
const GraphQuery = z.object({
  projectId: z
    .string()
    .optional()
    .describe(
      'Narrow the graph to one project (active tasks with this `projectId`). Ignored when `rootTaskId` is set, which takes precedence. Omitting both scopes the graph to the whole org.',
    ),
  rootTaskId: z
    .string()
    .optional()
    .describe(
      "Center the graph on this task's neighborhood instead of a project/org scope. Takes precedence over `projectId`. The reachable radius is bounded by `depth`.",
    ),
  depth: z.coerce
    .number()
    .int()
    .min(1)
    .max(5)
    .optional()
    .describe(
      'Neighborhood radius (in edge hops) around `rootTaskId`. Integer 1–5; defaults to 2. Only meaningful together with `rootTaskId`.',
    ),
});

/**
 * The task columns a graph read uses: the node projection plus what the view filter reads.
 *
 * @remarks
 * Deliberately not the whole row. An organization graph covers every active task, and a task's
 * description is most of its bytes while never appearing on a node.
 */
const GRAPH_TASK_COLUMNS = {
  id: task.id,
  title: task.title,
  state: task.state,
  priority: task.priority,
  visibility: task.visibility,
  teamId: task.teamId,
  projectId: task.projectId,
  programId: task.programId,
  assigneeId: task.assigneeId,
  parentTaskId: task.parentTaskId,
  startDate: task.startDate,
  dueDate: task.dueDate,
  estimate: task.estimate,
  milestoneId: task.milestoneId,
  cycleId: task.cycleId,
} as const;

/** One task as the graph reads it. */
type GraphTaskRow = Pick<TaskRow, keyof typeof GRAPH_TASK_COLUMNS>;

/** The same ordering as `localeCompare` with no arguments, without rebuilding a collator per pair. */
const collator = new Intl.Collator();
const compareText = (left: string, right: string): number => collator.compare(left, right);

/** Project a task row into the slim graph-node shape. */
function toGraphNode(t: GraphTaskRow, labelIds: readonly string[]): z.input<typeof TaskGraphNode> {
  return {
    id: t.id,
    title: t.title,
    state: t.state,
    priority: t.priority,
    teamId: t.teamId,
    projectId: t.projectId,
    programId: t.programId,
    labelIds: [...labelIds],
    assigneeId: t.assigneeId,
    parentTaskId: t.parentTaskId,
    startDate: t.startDate?.toISOString() ?? null,
    dueDate: t.dueDate?.toISOString() ?? null,
    estimate: t.estimate,
    milestoneId: t.milestoneId,
    cycleId: t.cycleId,
  };
}

/** The tasks in the requested scope, before access filtering. */
async function readGraphCandidates(
  orgId: string,
  scope: z.output<typeof GraphQuery>,
): Promise<readonly GraphTaskRow[]> {
  if (scope.rootTaskId !== undefined) {
    return loadNeighborhood(orgId, scope.rootTaskId, scope.depth ?? 2);
  }
  return db
    .select(GRAPH_TASK_COLUMNS)
    .from(task)
    .where(
      and(
        eq(task.organizationId, orgId),
        isNull(task.archivedAt),
        ...(scope.projectId !== undefined ? [eq(task.projectId, scope.projectId)] : []),
      ),
    );
}

/** Read the label and dependency rows that may touch the node set. */
async function readGraphLinks(orgId: string, ids: string[], wholeOrganization: boolean) {
  // An organization graph already covers every task, so naming each id would only send the whole
  // node set back to the database. The caller still prunes every row to the node set.
  return Promise.all([
    db
      .select({ taskId: taskLabel.taskId, labelId: taskLabel.labelId })
      .from(taskLabel)
      .where(
        and(
          eq(taskLabel.organizationId, orgId),
          wholeOrganization ? undefined : inArray(taskLabel.taskId, ids),
        ),
      ),
    db
      .select({ blocking: taskDependency.blockingTaskId, blocked: taskDependency.blockedTaskId })
      .from(taskDependency)
      .where(
        and(
          eq(taskDependency.organizationId, orgId),
          wholeOrganization
            ? undefined
            : and(
                inArray(taskDependency.blockingTaskId, ids),
                inArray(taskDependency.blockedTaskId, ids),
              ),
        ),
      ),
  ]);
}

/** Parent-to-child edges, where both ends are in the node set. */
function subtaskEdges(
  nodes: readonly GraphTaskRow[],
  ids: ReadonlySet<string>,
): z.input<typeof GraphOut>['edges'] {
  return nodes.flatMap((t) =>
    t.parentTaskId !== null && ids.has(t.parentTaskId)
      ? [
          {
            id: subtaskEdgeId(t.parentTaskId, t.id),
            source: t.parentTaskId,
            target: t.id,
            kind: 'subtask' as const,
          },
        ]
      : [],
  );
}

/**
 * Graph router. One read returns the viewable node set for a scope plus the dependency
 * and subtask edges among those nodes (edges with an endpoint outside the set are pruned).
 * Membership is enforced by `orgContextMiddleware`; per-task visibility by the view filter.
 */
const graph = new Hono<AppEnv>().get(
  '/',
  apiDoc({
    tag: 'Tasks',
    summary: 'Get the dependency graph',
    response: GraphOut,
    description: `Return visible tasks and the dependency and subtask edges between them. Set \`rootTaskId\` to read a neighborhood around one task and use \`depth\` from 1 through 5; the default depth is 2. Otherwise, set \`projectId\` to read one project. With neither parameter, Docket returns active tasks across the organization.

Archived and inaccessible tasks are excluded. Docket also excludes any edge whose source or target is not in the returned node set. A \`dependency\` edge means \`source\` blocks \`target\`; a \`subtask\` edge points from parent to child. Each edge includes a stable ID.`,
  }),
  zQuery(GraphQuery),
  async (c) => {
    const { orgId, actorId } = c.get('actorCtx');
    const scope = c.req.valid('query');

    const canView = await buildTaskViewFilter(orgId, actorId);

    // 1. Candidate node set by scope, before access filtering.
    const candidates = await readGraphCandidates(orgId, scope);

    // 2. Keep only what the caller may view; edges live within this set.
    // Postgres does not preserve row order without an ORDER BY, and an UPDATE may move one tuple
    // behind its peers. The graph layout treats source order as its deterministic tie-breaker, so
    // canonicalize by the stable object id before projecting nodes or hierarchy edges. A property
    // edit must not make the same graph jump to a different arrangement.
    const viewable = candidates
      .filter(canView)
      .sort((left, right) => compareText(left.id, right.id));
    const ids = new Set(viewable.map((t) => t.id));

    // Subtask edges come from the nodes themselves; dependency edges need both ends viewable.
    const edges = subtaskEdges(viewable, ids);
    const labelIdsByTask = new Map<string, string[]>();
    if (ids.size > 0) {
      const wholeOrganization = scope.rootTaskId === undefined && scope.projectId === undefined;
      const [labelRows, depRows] = await readGraphLinks(orgId, [...ids], wholeOrganization);
      for (const row of labelRows) {
        if (!ids.has(row.taskId)) continue;
        labelIdsByTask.set(row.taskId, [...(labelIdsByTask.get(row.taskId) ?? []), row.labelId]);
      }
      for (const d of depRows) {
        if (!ids.has(d.blocking) || !ids.has(d.blocked)) continue;
        edges.push({
          id: dependencyEdgeId(d.blocking, d.blocked),
          source: d.blocking,
          target: d.blocked,
          kind: 'dependency',
        });
      }
    }
    edges.sort((left, right) => compareText(left.id, right.id));

    return ok(c, GraphOut, {
      nodes: viewable.map((row) => toGraphNode(row, labelIdsByTask.get(row.id) ?? [])),
      edges,
    });
  },
);

export default graph;
