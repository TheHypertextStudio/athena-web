import {
  agentSession,
  db,
  initiative,
  initiativeProgram,
  initiativeProject,
  milestone,
  organization,
  program,
  project,
  task,
} from '@docket/db';
import type {
  HubInitiativeSummary,
  HubPortfolioOut,
  HubProgramLane,
  HubProjectBar,
} from '../contracts/hub';
import { and, eq, inArray, isNull, notInArray, or, sql } from 'drizzle-orm';
import type { z } from 'zod';

import {
  IN_FLIGHT_PROJECT_STATES,
  type MilestoneRow,
  type ProjectRow,
  callerOrgIds,
  toMilestoneItem,
  toOrgChip,
} from './hub-helpers';
import { groupBy } from '../lib/group-by';

interface ProjectTaskCounts {
  readonly total: number;
  readonly completed: number;
  readonly active: number;
}

interface ProjectAgentCounts {
  readonly active: number;
  readonly pendingApproval: number;
}

const LIVE_AGENT_STATUSES = ['pending', 'running', 'awaiting_input'] as const;
const TRACKED_AGENT_STATUSES = [...LIVE_AGENT_STATUSES, 'awaiting_approval'] as const;

async function loadInitiativeFilter(
  orgIds: readonly string[],
  initiativeId: string | undefined,
): Promise<{ projectIds?: Set<string>; programIds?: Set<string> }> {
  if (initiativeId === undefined) return {};
  const [projEdges, progEdges] = await Promise.all([
    db
      .select({ projectId: initiativeProject.projectId })
      .from(initiativeProject)
      .where(
        and(
          eq(initiativeProject.initiativeId, initiativeId),
          inArray(initiativeProject.organizationId, [...orgIds]),
        ),
      ),
    db
      .select({ programId: initiativeProgram.programId })
      .from(initiativeProgram)
      .where(
        and(
          eq(initiativeProgram.initiativeId, initiativeId),
          inArray(initiativeProgram.organizationId, [...orgIds]),
        ),
      ),
  ]);
  return {
    projectIds: new Set(projEdges.map((edge) => edge.projectId)),
    programIds: new Set(progEdges.map((edge) => edge.programId)),
  };
}

async function loadPortfolioInitiatives(
  orgIds: readonly string[],
): Promise<z.input<typeof HubInitiativeSummary>[]> {
  const activeInitiatives = await db
    .select({
      id: initiative.id,
      organizationId: initiative.organizationId,
      name: initiative.name,
    })
    .from(initiative)
    .where(
      and(
        inArray(initiative.organizationId, [...orgIds]),
        eq(initiative.status, 'active'),
        isNull(initiative.archivedAt),
      ),
    )
    .orderBy(initiative.name, initiative.id);
  if (activeInitiatives.length === 0) return [];
  const initiativeIds = activeInitiatives.map((item) => item.id);
  const [projEdges, progEdges] = await Promise.all([
    db
      .select({
        initiativeId: initiativeProject.initiativeId,
        projectId: initiativeProject.projectId,
      })
      .from(initiativeProject)
      .where(
        and(
          inArray(initiativeProject.initiativeId, initiativeIds),
          inArray(initiativeProject.organizationId, [...orgIds]),
        ),
      ),
    db
      .select({
        initiativeId: initiativeProgram.initiativeId,
        programId: initiativeProgram.programId,
      })
      .from(initiativeProgram)
      .where(
        and(
          inArray(initiativeProgram.initiativeId, initiativeIds),
          inArray(initiativeProgram.organizationId, [...orgIds]),
        ),
      ),
  ]);
  const projectsByInit = groupBy(projEdges, (edge) => edge.initiativeId);
  const programsByInit = groupBy(progEdges, (edge) => edge.initiativeId);
  return activeInitiatives.map((item) => ({
    id: item.id,
    organizationId: item.organizationId,
    name: item.name,
    projectIds: (projectsByInit.get(item.id) ?? []).map((edge) => edge.projectId),
    programIds: (programsByInit.get(item.id) ?? []).map((edge) => edge.programId),
  }));
}

async function loadProjectTaskCounts(
  orgIds: readonly string[],
  projectIds: readonly string[],
): Promise<Map<string, ProjectTaskCounts>> {
  if (projectIds.length === 0) return new Map();
  const rows = await db
    .select({
      projectId: task.projectId,
      total: sql<number>`count(*)::int`,
      completed: sql<number>`count(*) filter (where ${task.completedAt} is not null)::int`,
      active: sql<number>`count(*) filter (where ${task.completedAt} is null)::int`,
    })
    .from(task)
    .where(
      and(
        inArray(task.organizationId, [...orgIds]),
        inArray(task.projectId, [...projectIds]),
        isNull(task.archivedAt),
      ),
    )
    .groupBy(task.projectId);
  const result = new Map<string, ProjectTaskCounts>();
  for (const row of rows) {
    if (!row.projectId) continue;
    result.set(row.projectId, {
      total: row.total,
      completed: row.completed,
      active: row.active,
    });
  }
  return result;
}

async function loadProjectAgentCounts(
  userId: string,
  orgIds: readonly string[],
  projectIds: readonly string[],
): Promise<Map<string, ProjectAgentCounts>> {
  if (projectIds.length === 0) return new Map();
  const rows = await db
    .select({
      projectId: task.projectId,
      active: sql<number>`count(*) filter (where ${agentSession.status} in ('pending', 'running', 'awaiting_input'))::int`,
      pendingApproval: sql<number>`count(*) filter (where ${agentSession.status} = 'awaiting_approval')::int`,
    })
    .from(agentSession)
    .innerJoin(task, eq(task.id, agentSession.taskId))
    .where(
      and(
        inArray(task.organizationId, [...orgIds]),
        inArray(task.projectId, [...projectIds]),
        isNull(task.archivedAt),
        inArray(agentSession.status, [...TRACKED_AGENT_STATUSES]),
        or(
          and(
            eq(agentSession.executorKind, 'registered_agent'),
            inArray(agentSession.organizationId, [...orgIds]),
          ),
          and(eq(agentSession.executorKind, 'athena'), eq(agentSession.ownerUserId, userId)),
        ),
      ),
    )
    .groupBy(task.projectId);
  const result = new Map<string, ProjectAgentCounts>();
  for (const row of rows) {
    if (!row.projectId) continue;
    result.set(row.projectId, {
      active: row.active,
      pendingApproval: row.pendingApproval,
    });
  }
  return result;
}

async function loadProgramActiveTaskCounts(
  orgIds: readonly string[],
  programIds: readonly string[],
): Promise<Map<string, number>> {
  if (programIds.length === 0) return new Map();
  const rows = await db
    .select({
      programId: sql<string | null>`coalesce(${task.programId}, ${project.programId})`,
      active: sql<number>`count(distinct ${task.id})::int`,
    })
    .from(task)
    .leftJoin(
      project,
      and(eq(project.id, task.projectId), eq(project.organizationId, task.organizationId)),
    )
    .where(
      and(
        inArray(task.organizationId, [...orgIds]),
        isNull(task.archivedAt),
        isNull(task.completedAt),
        sql`coalesce(${task.programId}, ${project.programId}) in (${sql.join(
          programIds.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      ),
    )
    .groupBy(sql`coalesce(${task.programId}, ${project.programId})`);
  const result = new Map<string, number>();
  for (const row of rows) {
    if (row.programId) result.set(row.programId, row.active);
  }
  return result;
}

function projectMatchesWindow(
  projectRow: ProjectRow,
  from: string | undefined,
  to: string | undefined,
): boolean {
  if (from && projectRow.targetDate && projectRow.targetDate < new Date(from)) return false;
  if (to && projectRow.startDate && projectRow.startDate > new Date(to)) return false;
  return true;
}

interface ProjectBarMaps {
  readonly milestonesByProject: ReadonlyMap<string, readonly MilestoneRow[]>;
  readonly taskCounts: ReadonlyMap<string, ProjectTaskCounts>;
  readonly agentCounts: ReadonlyMap<string, ProjectAgentCounts>;
}

function projectBarCounts(projectId: string, maps: ProjectBarMaps) {
  const counts = maps.taskCounts.get(projectId);
  const agents = maps.agentCounts.get(projectId);
  return {
    completedTaskCount: counts?.completed ?? 0,
    totalTaskCount: counts?.total ?? 0,
    activeAgentCount: agents?.active ?? 0,
    pendingApprovalCount: agents?.pendingApproval ?? 0,
  };
}

function toProjectBar(p: ProjectRow, maps: ProjectBarMaps): z.input<typeof HubProjectBar> {
  return {
    id: p.id,
    organizationId: p.organizationId,
    name: p.name,
    status: p.status,
    health: p.health,
    startDate: p.startDate?.toISOString() ?? null,
    targetDate: p.targetDate?.toISOString() ?? null,
    milestones: (maps.milestonesByProject.get(p.id) ?? []).map(toMilestoneItem),
    ...projectBarCounts(p.id, maps),
  };
}

/**
 * Build the hub portfolio payload (without the HTTP envelope).
 * The route handler calls `ok(c, HubPortfolioOut, ...)` inline to preserve Hono's RPC types.
 */
export async function buildHubPortfolioPayload(
  userId: string,
  from: string | undefined,
  to: string | undefined,
  initiativeId: string | undefined,
): Promise<z.input<typeof HubPortfolioOut>> {
  const orgIds = await callerOrgIds(userId);
  if (orgIds.length === 0) return { swimlanes: [], initiatives: [] };

  const [filter, orgs, allPrograms, allProjects, initiatives] = await Promise.all([
    loadInitiativeFilter(orgIds, initiativeId),
    db
      .select()
      .from(organization)
      .where(inArray(organization.id, orgIds))
      .orderBy(organization.name),
    db
      .select()
      .from(program)
      .where(
        and(inArray(program.organizationId, orgIds), notInArray(program.status, ['archived'])),
      ),
    db
      .select()
      .from(project)
      .where(
        and(
          inArray(project.organizationId, orgIds),
          inArray(project.status, [...IN_FLIGHT_PROJECT_STATES]),
          isNull(project.archivedAt),
        ),
      ),
    loadPortfolioInitiatives(orgIds),
  ]);

  const programs = filter.programIds
    ? allPrograms.filter((p) => filter.programIds?.has(p.id))
    : allPrograms;
  const projects = filter.projectIds
    ? allProjects.filter((p) => filter.projectIds?.has(p.id))
    : allProjects;
  const windowed = projects.filter((p) => projectMatchesWindow(p, from, to));
  const projectIds = windowed.map((p) => p.id);
  const programIds = programs.map((p) => p.id);

  const [milestones, taskCounts, agentCounts, programActiveTasks] = await Promise.all([
    projectIds.length > 0
      ? db.select().from(milestone).where(inArray(milestone.projectId, projectIds))
      : Promise.resolve([] as MilestoneRow[]),
    loadProjectTaskCounts(orgIds, projectIds),
    loadProjectAgentCounts(userId, orgIds, projectIds),
    loadProgramActiveTaskCounts(orgIds, programIds),
  ]);
  const barMaps: ProjectBarMaps = {
    milestonesByProject: groupBy(milestones, (m) => m.projectId),
    taskCounts,
    agentCounts,
  };

  const projectsByOrg = groupBy(windowed, (p) => p.organizationId);
  const programsByOrg = groupBy(programs, (p) => p.organizationId);

  const swimlanes = orgs.map((org) => {
    const orgProjects = projectsByOrg.get(org.id) ?? [];
    const orgPrograms = programsByOrg.get(org.id) ?? [];
    const programScoped = orgProjects.filter(
      (p): p is ProjectRow & { programId: string } => p.programId !== null,
    );
    const projectsByProgram = groupBy(programScoped, (p) => p.programId);
    const lanes: z.input<typeof HubProgramLane>[] = orgPrograms.map((prog) => ({
      program: {
        id: prog.id,
        organizationId: prog.organizationId,
        name: prog.name,
        status: prog.status,
        health: prog.health,
      },
      projects: (projectsByProgram.get(prog.id) ?? []).map((p) => toProjectBar(p, barMaps)),
      activeTaskCount: programActiveTasks.get(prog.id) ?? 0,
    }));
    const unassigned = orgProjects
      .filter((p) => p.programId === null)
      .map((p) => toProjectBar(p, barMaps));
    return { organization: toOrgChip(org), programs: lanes, unassigned };
  });

  return { swimlanes, initiatives };
}
