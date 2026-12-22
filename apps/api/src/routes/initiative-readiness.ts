/** `GET /:id/readiness`: how far along each Project under an Initiative is, and what is next. */
import { actor, db, task } from '@docket/db';
import { InitiativeId } from '@docket/work/ids';
import { InitiativeReadinessOut } from '@docket/work/work-screen-contract';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv, AuthSession } from '../context';
import { NotFoundError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zParam } from '../lib/validate';
import { resourceAccessKey } from '../permissions/resource-access';
import { associatedProjects, loadInitiative } from './initiative-helpers';
import { loadAccessibleInitiativeHierarchyGraph } from './initiative-hierarchy';
import { accessibleInitiativeWorkKeys } from './initiative-work-access';
import { buildTaskViewCondition, visibleProjectTaskCounts } from './task-helpers';

type ProjectRow = Awaited<ReturnType<typeof associatedProjects>>[number];

/** Soonest target date first, undated Projects last, then by name. */
function byTargetDate(left: ProjectRow, right: ProjectRow): number {
  const a = left.targetDate?.getTime() ?? Number.POSITIVE_INFINITY;
  const b = right.targetDate?.getTime() ?? Number.POSITIVE_INFINITY;
  return a === b ? left.name.localeCompare(right.name) : a - b;
}

/** The Projects linked to one Initiative that this session may view. */
async function viewableProjects(
  orgId: string,
  initiativeId: string,
  session: AuthSession,
): Promise<ProjectRow[]> {
  const projects = await associatedProjects(orgId, initiativeId);
  const keys = await accessibleInitiativeWorkKeys(session, projects, []);
  return projects
    .filter((row) =>
      keys.has(
        resourceAccessKey({ organizationId: row.organizationId, kind: 'project', id: row.id }),
      ),
    )
    .sort(byTargetDate);
}

/** Each Project's open Task due soonest, among the Tasks this caller may see. */
async function nextOpenTasks(orgId: string, actorId: string, projectIds: readonly string[]) {
  const rows = await db
    .selectDistinctOn([task.projectId], {
      projectId: task.projectId,
      id: task.id,
      title: task.title,
      dueDate: task.dueDate,
    })
    .from(task)
    .where(
      and(
        eq(task.organizationId, orgId),
        inArray(task.projectId, [...projectIds]),
        isNull(task.archivedAt),
        isNull(task.completedAt),
        isNull(task.canceledAt),
        await buildTaskViewCondition(orgId, actorId),
      ),
    )
    .orderBy(asc(task.projectId), sql`${task.dueDate} asc nulls last`, asc(task.createdAt));
  return new Map(rows.map((row) => [row.projectId, row]));
}

/** Names of the people leading these Projects. */
async function leadNames(orgId: string, projects: readonly ProjectRow[]) {
  const ids = [...new Set(projects.flatMap((row) => (row.leadId === null ? [] : [row.leadId])))];
  if (ids.length === 0) return new Map<string, string>();
  const rows = await db
    .select({ id: actor.id, displayName: actor.displayName })
    .from(actor)
    .where(and(eq(actor.organizationId, orgId), inArray(actor.id, ids)));
  return new Map(rows.map((row) => [row.id, row.displayName]));
}

/** Assemble the readiness rows; every count and Task respects the caller's own visibility. */
async function readinessOf(
  orgId: string,
  actorId: string,
  projects: readonly ProjectRow[],
): Promise<z.input<typeof InitiativeReadinessOut>> {
  if (projects.length === 0) return { projects: [] };
  const ids = projects.map((row) => row.id);
  const [counts, next, leads] = await Promise.all([
    visibleProjectTaskCounts(orgId, actorId, ids),
    nextOpenTasks(orgId, actorId, ids),
    leadNames(orgId, projects),
  ]);
  return {
    projects: projects.map((row) => {
      const upcoming = next.get(row.id);
      const leadName = row.leadId === null ? undefined : leads.get(row.leadId);
      return {
        id: row.id,
        organizationId: row.organizationId,
        name: row.name,
        status: row.status,
        health: row.health,
        targetDate: row.targetDate?.toISOString() ?? null,
        targetDateResolution: row.targetDateResolution,
        targetDateFiscalYearStartMonth: row.targetDateFiscalYearStartMonth,
        lead:
          row.leadId === null || leadName === undefined
            ? null
            : { actorId: row.leadId, displayName: leadName },
        tasks: counts.get(row.id) ?? { total: 0, completed: 0 },
        nextTask: upcoming
          ? {
              id: upcoming.id,
              title: upcoming.title,
              dueDate: upcoming.dueDate?.toISOString() ?? null,
            }
          : null,
      };
    }),
  };
}

/** Initiative readiness router, mounted beside the core Initiative routes. */
const initiativeReadiness = new Hono<AppEnv>().get(
  '/:id/readiness',
  apiDoc({
    tag: 'Initiatives',
    summary: 'Get the readiness of an initiative',
    description:
      'Returns each Project linked directly to the Initiative with its finished and total Tasks, lead, target date and the open Task due soonest. Projects are ordered by target date, with undated Projects last. Projects and Tasks the caller cannot view are left out of the rows and the counts.',
    response: InitiativeReadinessOut,
  }),
  zParam(z.object({ id: InitiativeId })),
  async (c) => {
    const { orgId, actorId } = c.get('actorCtx');
    const { id } = c.req.valid('param');
    const session = c.get('session');
    await loadInitiative(orgId, id);
    const graph = await loadAccessibleInitiativeHierarchyGraph(orgId, [id], session);
    if (!graph.projection.nodeIds.has(id)) throw new NotFoundError('Initiative not found');
    const projects = await viewableProjects(orgId, id, session);
    return ok(c, InitiativeReadinessOut, await readinessOf(orgId, actorId, projects));
  },
);

export default initiativeReadiness;
