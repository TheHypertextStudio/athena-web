import { WorkViewQueryRequest } from '@docket/work/work-view-contract';
import { withPostDeliverables } from '../content/deliverables';
import {
  actor,
  agent,
  agentSession,
  comment,
  cycle,
  db,
  organization,
  program,
  project,
  savedView,
  sessionActivity,
  task,
  team,
  update,
  workStatus,
} from '@docket/db';
import { defaultCycleName } from '@docket/work/cycle-contract';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import { NotFoundError } from '../error';
import { isWithinWindow } from '../lib/cycle-window';
import { contentOrigin } from '../lib/provenance/authored-content';
import { visibleSavedView } from '../lib/saved-views/visibility';
import { queryWorkView } from '../lib/work-views/query';
import { subjectRefOf } from './hydrated-refs';
import type { TaskViewFilter } from './resource-work-hydrators';

/** Org summary + entity counts. */
export async function hydrateOrg(orgId: string, id: string): Promise<unknown> {
  const rows = await db.select().from(organization).where(eq(organization.id, orgId)).limit(1);
  const org = rows[0];
  if (org?.id !== id) throw new NotFoundError();
  const [teams, projects, programs, statusRows] = await Promise.all([
    db.select({ id: team.id }).from(team).where(eq(team.organizationId, orgId)),
    db.select({ id: project.id }).from(project).where(eq(project.organizationId, orgId)),
    db.select({ id: program.id }).from(program).where(eq(program.organizationId, orgId)),
    db
      .select({
        entityType: workStatus.entityType,
        key: workStatus.key,
        name: workStatus.name,
        category: workStatus.category,
      })
      .from(workStatus)
      .where(
        and(
          eq(workStatus.organizationId, orgId),
          isNull(workStatus.teamId),
          inArray(workStatus.entityType, ['initiative', 'program', 'project']),
        ),
      )
      .orderBy(asc(workStatus.entityType), asc(workStatus.position)),
  ]);
  const statuses: Record<
    'initiative' | 'program' | 'project',
    { key: string; name: string; category: string }[]
  > = { initiative: [], program: [], project: [] };
  for (const row of statusRows) {
    if (
      row.entityType === 'initiative' ||
      row.entityType === 'program' ||
      row.entityType === 'project'
    ) {
      statuses[row.entityType].push({ key: row.key, name: row.name, category: row.category });
    }
  }
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    isPersonal: org.isPersonal,
    vocabulary: org.vocabulary,
    counts: { teams: teams.length, projects: projects.length, programs: programs.length },
    statuses,
  };
}

/** Team: workflow states, triage flag, members (human Actors). */
export async function hydrateTeam(orgId: string, id: string): Promise<unknown> {
  const rows = await db
    .select()
    .from(team)
    .where(and(eq(team.id, id), eq(team.organizationId, orgId)))
    .limit(1);
  const t = rows[0];
  if (!t) throw new NotFoundError();

  const [members, cycleRows] = await Promise.all([
    db
      .select({ id: actor.id, displayName: actor.displayName })
      .from(actor)
      .where(
        and(eq(actor.organizationId, orgId), eq(actor.kind, 'human'), isNull(actor.archivedAt)),
      ),
    db
      .select({
        id: cycle.id,
        name: cycle.name,
        startsAt: cycle.startsAt,
        endsAt: cycle.endsAt,
        status: cycle.status,
      })
      .from(cycle)
      .where(and(eq(cycle.organizationId, orgId), eq(cycle.teamId, t.id)))
      .orderBy(asc(cycle.startsAt)),
  ]);
  const now = new Date();
  const formatted = cycleRows.map((cy) => ({
    id: cy.id,
    name: cy.name,
    displayName: cy.name ?? defaultCycleName(cy.startsAt, cy.endsAt),
    startsAt: cy.startsAt.toISOString(),
    endsAt: cy.endsAt.toISOString(),
    status: cy.status,
    isCurrent: isWithinWindow(now, cy.startsAt, cy.endsAt),
  }));
  const current = formatted.find((cy) => cy.isCurrent) ?? null;
  const upcoming = formatted.filter(
    (cy) => !cy.isCurrent && Date.parse(cy.startsAt) > now.getTime(),
  );

  return {
    id: t.id,
    name: t.name,
    key: t.key,
    description: t.description,
    workflowStates: t.workflowStates,
    triageEnabled: t.triageEnabled,
    members,
    cycles: { current, upcoming },
  };
}

/** Update: author, subject ref, health, body, timestamp. */
export async function hydrateUpdate(orgId: string, id: string, actorId: string): Promise<unknown> {
  const rows = await db
    .select()
    .from(update)
    .where(and(eq(update.id, id), eq(update.organizationId, orgId)))
    .limit(1);
  const u = rows[0];
  if (!u) throw new NotFoundError();
  const authorRows = u.authorId
    ? await db
        .select({ id: actor.id, displayName: actor.displayName })
        .from(actor)
        .where(and(eq(actor.id, u.authorId), eq(actor.organizationId, orgId)))
        .limit(1)
    : [];
  const author = authorRows[0] ?? null;
  return withPostDeliverables(orgId, actorId, 'update', {
    id: u.id,
    authorId: u.authorId,
    origin: contentOrigin(u.origin),
    subjectType: u.subjectType,
    subjectId: u.subjectId,
    subject: await subjectRefOf(orgId, u.subjectType, u.subjectId),
    author,
    health: u.health,
    body: u.body,
    createdAt: u.createdAt.toISOString(),
  });
}

/** Comment: author, subject ref, body, thread parent. */
export async function hydrateComment(
  orgId: string,
  id: string,
  canViewTask: TaskViewFilter,
  actorId: string,
): Promise<unknown> {
  const rows = await db
    .select()
    .from(comment)
    .where(and(eq(comment.id, id), eq(comment.organizationId, orgId)))
    .limit(1);
  const c = rows[0];
  if (!c) throw new NotFoundError();
  if (c.subjectType === 'task') {
    // Keep the hydrator self-defending: callers can never accidentally serialize a task comment
    // merely because they remembered the generic comment gate but skipped the owning task gate.
    const [subject] = await db
      .select({
        id: task.id,
        teamId: task.teamId,
        projectId: task.projectId,
        programId: task.programId,
        visibility: task.visibility,
      })
      .from(task)
      .where(and(eq(task.id, c.subjectId), eq(task.organizationId, orgId), isNull(task.archivedAt)))
      .limit(1);
    if (!subject || !canViewTask(subject)) throw new NotFoundError();
  }
  const authorRows = c.authorId
    ? await db
        .select({ id: actor.id, displayName: actor.displayName })
        .from(actor)
        .where(and(eq(actor.id, c.authorId), eq(actor.organizationId, orgId)))
        .limit(1)
    : [];
  const author = authorRows[0] ?? null;
  return withPostDeliverables(orgId, actorId, 'comment', {
    id: c.id,
    authorId: c.authorId,
    origin: contentOrigin(c.origin),
    subjectType: c.subjectType,
    subjectId: c.subjectId,
    subject: await subjectRefOf(orgId, c.subjectType, c.subjectId),
    author,
    body: c.body,
    parentCommentId: c.parentCommentId,
    editedAt: c.editedAt?.toISOString() ?? null,
    editedById: c.editedById,
    editedOrigin: contentOrigin(c.editedOrigin),
    createdAt: c.createdAt.toISOString(),
  });
}

async function loadSessionAgent(
  orgId: string,
  agentId: string | null,
): Promise<{ readonly id: string; readonly displayName: string } | null> {
  if (!agentId) return null;
  const rows = await db
    .select({ id: agent.id, displayName: actor.displayName })
    .from(agent)
    .innerJoin(actor, eq(agent.actorId, actor.id))
    .where(and(eq(agent.id, agentId), eq(agent.organizationId, orgId)))
    .limit(1);
  return rows[0] ?? null;
}

async function loadSessionTask(
  orgId: string,
  taskId: string | null,
  canViewTask: TaskViewFilter,
): Promise<{ readonly id: string; readonly title: string; readonly state: string } | null> {
  if (!taskId) return null;
  const rows = await db
    .select({
      id: task.id,
      title: task.title,
      state: task.state,
      teamId: task.teamId,
      projectId: task.projectId,
      programId: task.programId,
      visibility: task.visibility,
    })
    .from(task)
    .where(and(eq(task.id, taskId), eq(task.organizationId, orgId), isNull(task.archivedAt)))
    .limit(1);
  const row = rows[0];
  if (!row || !canViewTask(row)) return null;
  return { id: row.id, title: row.title, state: row.state };
}

/** Agent Session: status, agent, task ref, trigger, accountability, activity stream. */
export async function hydrateSession(
  orgId: string,
  id: string,
  canViewTask: TaskViewFilter,
): Promise<unknown> {
  const rows = await db
    .select()
    .from(agentSession)
    .where(and(eq(agentSession.id, id), eq(agentSession.organizationId, orgId)))
    .limit(1);
  const s = rows[0];
  if (!s) throw new NotFoundError();

  const [activities, sessionAgent, visibleTask] = await Promise.all([
    db
      .select()
      .from(sessionActivity)
      .where(eq(sessionActivity.sessionId, id))
      .orderBy(asc(sessionActivity.createdAt)),
    loadSessionAgent(orgId, s.agentId),
    loadSessionTask(orgId, s.taskId, canViewTask),
  ]);
  // Session activities often quote the task title or a tool summary. Once the task reference is
  // hidden, retaining its transcript would recreate the same disclosure through a side channel.
  const visibleActivities = s.taskId && !visibleTask ? [] : activities;

  return {
    id: s.id,
    agentId: s.agentId,
    taskId: visibleTask?.id ?? null,
    agent: sessionAgent,
    task: visibleTask,
    trigger: s.trigger,
    status: s.status,
    accountability: { initiatorId: s.initiatorId },
    startedAt: s.startedAt?.toISOString() ?? null,
    endedAt: s.endedAt?.toISOString() ?? null,
    activities: visibleActivities.map((a) => ({
      id: a.id,
      type: a.type,
      body: a.body,
      approvalStatus: a.approvalStatus,
      createdAt: a.createdAt.toISOString(),
    })),
    createdAt: s.createdAt.toISOString(),
  };
}

/** Agent: provider connection (NO credentials), policy, accountable owner, guidance. */
export async function hydrateAgent(orgId: string, id: string): Promise<unknown> {
  const rows = await db
    .select()
    .from(agent)
    .where(and(eq(agent.id, id), eq(agent.organizationId, orgId)))
    .limit(1);
  const a = rows[0];
  if (!a) throw new NotFoundError();
  const actorRows = await db
    .select({ displayName: actor.displayName })
    .from(actor)
    .where(and(eq(actor.id, a.actorId), eq(actor.organizationId, orgId)))
    .limit(1);
  // The connection carries endpoint/protocol only -- credentials live in the boundary
  // layer and are never surfaced over MCP (no token passthrough; mcp-surface.md 4.3).
  const connection = a.connection
    ? { protocol: a.connection.protocol, endpoint: a.connection.endpoint }
    : null;
  return {
    id: a.id,
    actorId: a.actorId,
    displayName: actorRows[0]?.displayName ?? null,
    connection,
    approvalPolicy: a.approvalPolicy,
    accountableOwnerId: a.accountableOwnerId,
    guidance: a.guidance,
  };
}

interface ViewExecutionResult {
  readonly items: unknown[];
  readonly totalCount: number;
  readonly hasMore: boolean;
}

interface SavedViewExecutionRow {
  readonly target: unknown;
  readonly definition: unknown;
  readonly context: unknown;
}

/** Execute a saved work view for `actorId`, returning an empty slice when its definition is invalid. */
async function executeSavedView(
  orgId: string,
  actorId: string,
  row: SavedViewExecutionRow,
): Promise<ViewExecutionResult> {
  const parsed = WorkViewQueryRequest.safeParse({
    target: row.target,
    definition: row.definition,
    context: row.context,
    limit: 25,
  });
  if (!parsed.success) return { items: [], totalCount: 0, hasMore: false };
  const page = await queryWorkView({
    database: db,
    organizationId: orgId,
    actorId,
    request: parsed.data,
  });
  return { items: page.rows, totalCount: page.totalCount, hasMore: page.nextCursor !== null };
}

/**
 * Saved View: returns the stored definition plus bounded live execution results.
 *
 * @remarks
 * The row is loaded through the saved-view visibility rule, so a personal view of another member or
 * a team view the caller is not on hydrates as not-found even if a caller skipped `authorizeEntity`.
 */
export async function hydrateView(orgId: string, id: string, actorId: string): Promise<unknown> {
  const rows = await db
    .select()
    .from(savedView)
    .where(and(eq(savedView.id, id), visibleSavedView(orgId, actorId)))
    .limit(1);
  const v = rows[0];
  if (!v) throw new NotFoundError();
  const { items, totalCount, hasMore } = await executeSavedView(orgId, actorId, v);
  return {
    id: v.id,
    name: v.name,
    scope: v.scope,
    ownerActorId: v.ownerActorId,
    teamId: v.teamId,
    target: v.target,
    filters: v.filters,
    grouping: v.grouping ?? null,
    sort: v.sort,
    items,
    totalCount,
    hasMore,
  };
}
