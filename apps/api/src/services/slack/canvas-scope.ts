/**
 * `@docket/api` — Work-object target scoping helpers for living read-only Slack Canvases.
 */
import {
  initiative,
  initiativeProject,
  program,
  project,
  team,
  workStatus,
  type Database,
  type SlackBindingTargetKind,
} from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';

import type { CanvasHealthInfo } from './canvas-types';

/** Normalized target scope used to gather cycles, milestones, deliverables, and blockers. */
export interface ScopedCanvasTarget {
  readonly targetName: string;
  readonly health: CanvasHealthInfo;
  readonly projectIds: readonly string[];
  readonly teamIdsForCycle: readonly string[];
  readonly directTaskScope: 'project_ids' | 'team_id' | 'program_id';
  readonly directScopeId: string;
}

const DEFAULT_HEALTH_LABELS: Readonly<Record<'on_track' | 'at_risk' | 'off_track', string>> = {
  on_track: 'On track',
  at_risk: 'At risk',
  off_track: 'Off track',
};

async function lookupStatusName(
  database: Database,
  statusId: string | null,
): Promise<string | null> {
  if (!statusId) return null;
  const [row] = await database
    .select({ name: workStatus.name })
    .from(workStatus)
    .where(eq(workStatus.id, statusId))
    .limit(1);
  return row?.name ?? null;
}

function buildHealthInfo(
  value: 'on_track' | 'at_risk' | 'off_track' | null,
  statusName: string | null,
): CanvasHealthInfo {
  if (!value) {
    return { value: null, label: 'No health set', statusName };
  }
  return { value, label: DEFAULT_HEALTH_LABELS[value], statusName };
}

async function resolveProjectScope(
  orgId: string,
  targetId: string,
  database: Database,
): Promise<ScopedCanvasTarget | null> {
  const [row] = await database
    .select()
    .from(project)
    .where(
      and(eq(project.id, targetId), eq(project.organizationId, orgId), isNull(project.archivedAt)),
    )
    .limit(1);
  if (!row || row.visibility === 'private') return null;
  const statusName = await lookupStatusName(database, row.statusId);
  return {
    targetName: row.name,
    health: buildHealthInfo(row.health, statusName),
    projectIds: [row.id],
    teamIdsForCycle: row.teamId ? [row.teamId] : [],
    directTaskScope: 'project_ids',
    directScopeId: row.id,
  };
}

async function resolveInitiativeScope(
  orgId: string,
  targetId: string,
  database: Database,
): Promise<ScopedCanvasTarget | null> {
  const [row] = await database
    .select()
    .from(initiative)
    .where(
      and(
        eq(initiative.id, targetId),
        eq(initiative.organizationId, orgId),
        isNull(initiative.archivedAt),
      ),
    )
    .limit(1);
  if (!row) return null;
  const [statusName, linkedProjects] = await Promise.all([
    lookupStatusName(database, row.statusId),
    database
      .select({ id: project.id, teamId: project.teamId })
      .from(initiativeProject)
      .innerJoin(
        project,
        and(
          eq(project.id, initiativeProject.projectId),
          eq(project.organizationId, orgId),
          eq(project.visibility, 'public'),
          isNull(project.archivedAt),
        ),
      )
      .where(
        and(
          eq(initiativeProject.initiativeId, row.id),
          eq(initiativeProject.organizationId, orgId),
        ),
      ),
  ]);
  const teamIds = [
    ...(row.leadTeamId ? [row.leadTeamId] : []),
    ...linkedProjects.map((entry) => entry.teamId).filter((id): id is string => Boolean(id)),
  ];
  return {
    targetName: row.name,
    health: buildHealthInfo(row.health, statusName),
    projectIds: linkedProjects.map((entry) => entry.id),
    teamIdsForCycle: Array.from(new Set(teamIds)),
    directTaskScope: 'project_ids',
    directScopeId: row.id,
  };
}

async function resolveProgramScope(
  orgId: string,
  targetId: string,
  database: Database,
): Promise<ScopedCanvasTarget | null> {
  const [row] = await database
    .select()
    .from(program)
    .where(
      and(eq(program.id, targetId), eq(program.organizationId, orgId), isNull(program.archivedAt)),
    )
    .limit(1);
  if (!row || row.visibility === 'private') return null;
  const [statusName, childProjects] = await Promise.all([
    lookupStatusName(database, row.statusId),
    database
      .select({ id: project.id })
      .from(project)
      .where(
        and(
          eq(project.programId, row.id),
          eq(project.organizationId, orgId),
          eq(project.visibility, 'public'),
          isNull(project.archivedAt),
        ),
      ),
  ]);
  return {
    targetName: row.name,
    health: buildHealthInfo(row.health, statusName),
    projectIds: childProjects.map((entry) => entry.id),
    teamIdsForCycle: row.teamId ? [row.teamId] : [],
    directTaskScope: 'program_id',
    directScopeId: row.id,
  };
}

async function resolveTeamScope(
  orgId: string,
  targetId: string,
  database: Database,
): Promise<ScopedCanvasTarget | null> {
  const [row] = await database
    .select()
    .from(team)
    .where(and(eq(team.id, targetId), eq(team.organizationId, orgId), isNull(team.archivedAt)))
    .limit(1);
  if (!row || row.visibility === 'private') return null;
  const teamProjects = await database
    .select({ id: project.id })
    .from(project)
    .where(
      and(
        eq(project.teamId, row.id),
        eq(project.organizationId, orgId),
        eq(project.visibility, 'public'),
        isNull(project.archivedAt),
      ),
    );
  return {
    targetName: row.name,
    health: { value: null, label: 'Team status', statusName: null },
    projectIds: teamProjects.map((entry) => entry.id),
    teamIdsForCycle: [row.id],
    directTaskScope: 'team_id',
    directScopeId: row.id,
  };
}

/**
 * Resolve the public scope for a bound Docket work object, or `null` when missing or private.
 */
export async function resolveScopedCanvasTarget(
  orgId: string,
  kind: SlackBindingTargetKind,
  targetId: string,
  database: Database,
): Promise<ScopedCanvasTarget | null> {
  switch (kind) {
    case 'project':
      return resolveProjectScope(orgId, targetId, database);
    case 'initiative':
      return resolveInitiativeScope(orgId, targetId, database);
    case 'program':
      return resolveProgramScope(orgId, targetId, database);
    case 'team':
      return resolveTeamScope(orgId, targetId, database);
  }
}
