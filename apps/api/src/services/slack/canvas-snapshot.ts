/**
 * `@docket/api` — Permission-safe snapshot loader for living read-only Slack Canvases.
 *
 * @remarks
 * Queries health, active Cycle, milestones, open public deliverables/tasks, and public blockers
 * for a bound Project, Initiative, Program, or Team. Personal workspaces and private records
 * return `null` or are omitted before leaving the database layer.
 */
import {
  actor,
  attachment,
  cycle,
  db,
  milestone,
  organization,
  project,
  task,
  taskDependency,
  workStatus,
  type Database,
  type SlackBindingTargetKind,
} from '@docket/db';
import { and, asc, eq, inArray, isNull, notInArray } from 'drizzle-orm';

import { webAppOrigin } from '../../lib/github-app';
import { resolveScopedCanvasTarget, type ScopedCanvasTarget } from './canvas-scope';
import {
  MAX_CANVAS_LIST_ITEMS,
  type CanvasBlockerInfo,
  type CanvasCycleInfo,
  type CanvasDeliverableInfo,
  type CanvasMilestoneInfo,
  type LoadCanvasSnapshotOptions,
  type WorkObjectCanvasSnapshot,
} from './canvas-types';
import type { SlackChannelBindingRow } from './channel-bindings-schemas';

export * from './canvas-types';

interface OpenTaskRow {
  readonly id: string;
  readonly title: string;
  readonly statusName: string;
  readonly ownerName: string | null;
  readonly dueDate: Date | null;
}

interface AttachmentQueryInput {
  readonly orgId: string;
  readonly subjectType: 'project' | 'task';
  readonly subjectIds: readonly string[];
  readonly limit: number;
  readonly origin: string;
  readonly database: Database;
}

function buildObjectUrl(
  origin: string,
  orgId: string,
  kind: SlackBindingTargetKind,
  id: string,
): string {
  const sectionMap: Readonly<Record<SlackBindingTargetKind, string>> = {
    project: 'projects',
    initiative: 'initiatives',
    program: 'programs',
    team: 'teams',
  };
  return `${origin}/orgs/${orgId}/${sectionMap[kind]}/${id}`;
}

async function loadActiveCycle(
  orgId: string,
  teamIds: readonly string[],
  origin: string,
  database: Database,
): Promise<CanvasCycleInfo | null> {
  if (teamIds.length === 0) return null;
  const [row] = await database
    .select({
      id: cycle.id,
      number: cycle.number,
      name: cycle.name,
      startsAt: cycle.startsAt,
      endsAt: cycle.endsAt,
    })
    .from(cycle)
    .where(
      and(
        eq(cycle.organizationId, orgId),
        inArray(cycle.teamId, [...teamIds]),
        eq(cycle.status, 'active'),
        isNull(cycle.archivedAt),
      ),
    )
    .orderBy(asc(cycle.endsAt))
    .limit(1);
  if (!row) return null;
  return { ...row, url: `${origin}/orgs/${orgId}/cycles/${row.id}` };
}

async function loadMilestones(
  orgId: string,
  projectIds: readonly string[],
  origin: string,
  database: Database,
): Promise<CanvasMilestoneInfo[]> {
  if (projectIds.length === 0) return [];
  const rows = await database
    .select({
      id: milestone.id,
      name: milestone.name,
      targetDate: milestone.targetDate,
      projectId: milestone.projectId,
      projectName: project.name,
    })
    .from(milestone)
    .innerJoin(
      project,
      and(
        eq(project.id, milestone.projectId),
        eq(project.organizationId, orgId),
        eq(project.visibility, 'public'),
        isNull(project.archivedAt),
      ),
    )
    .where(
      and(
        eq(milestone.organizationId, orgId),
        inArray(milestone.projectId, [...projectIds]),
        isNull(milestone.archivedAt),
      ),
    )
    .orderBy(asc(milestone.targetDate), asc(milestone.sort))
    .limit(MAX_CANVAS_LIST_ITEMS);

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    targetDate: row.targetDate,
    projectName: projectIds.length > 1 ? row.projectName : null,
    url: `${origin}/orgs/${orgId}/projects/${row.projectId}/milestones/${row.id}`,
  }));
}

async function loadOpenPublicTasks(
  orgId: string,
  scope: ScopedCanvasTarget,
  database: Database,
): Promise<OpenTaskRow[]> {
  const baseFilters = [
    eq(task.organizationId, orgId),
    eq(task.visibility, 'public'),
    isNull(task.archivedAt),
    notInArray(workStatus.category, ['completed', 'canceled']),
  ];
  if (scope.directTaskScope === 'team_id') {
    baseFilters.push(eq(task.teamId, scope.directScopeId));
  } else if (scope.directTaskScope === 'program_id') {
    baseFilters.push(eq(task.programId, scope.directScopeId));
  } else if (scope.projectIds.length > 0) {
    baseFilters.push(inArray(task.projectId, [...scope.projectIds]));
  } else {
    return [];
  }

  return database
    .select({
      id: task.id,
      title: task.title,
      statusName: workStatus.name,
      ownerName: actor.displayName,
      dueDate: task.dueDate,
    })
    .from(task)
    .innerJoin(workStatus, eq(workStatus.id, task.statusId))
    .leftJoin(actor, eq(actor.id, task.assigneeId))
    .where(and(...baseFilters))
    .orderBy(asc(task.dueDate), asc(task.title))
    .limit(MAX_CANVAS_LIST_ITEMS);
}

async function queryAttachmentsForSubject(
  input: AttachmentQueryInput,
): Promise<CanvasDeliverableInfo[]> {
  if (input.subjectIds.length === 0 || input.limit <= 0) return [];
  const rows = await input.database
    .select({
      id: attachment.id,
      title: attachment.title,
      purpose: attachment.purpose,
      ownerName: actor.displayName,
    })
    .from(attachment)
    .leftJoin(actor, eq(actor.id, attachment.createdBy))
    .where(
      and(
        eq(attachment.organizationId, input.orgId),
        eq(attachment.subjectType, input.subjectType),
        inArray(attachment.subjectId, [...input.subjectIds]),
        isNull(attachment.archivedAt),
      ),
    )
    .orderBy(asc(attachment.createdAt))
    .limit(input.limit);
  return rows.map((item) => ({
    id: item.id,
    kind: 'deliverable',
    title: item.title,
    status: item.purpose,
    ownerName: item.ownerName,
    dueDate: null,
    url: `${input.origin}/orgs/${input.orgId}/library/deliverables/${item.id}`,
  }));
}

async function loadPublicDeliverables(
  orgId: string,
  scope: ScopedCanvasTarget,
  openTaskIds: readonly string[],
  origin: string,
  database: Database,
): Promise<CanvasDeliverableInfo[]> {
  const fromProjects = await queryAttachmentsForSubject({
    orgId,
    subjectType: 'project',
    subjectIds: scope.projectIds,
    limit: MAX_CANVAS_LIST_ITEMS,
    origin,
    database,
  });
  const fromTasks = await queryAttachmentsForSubject({
    orgId,
    subjectType: 'task',
    subjectIds: openTaskIds,
    limit: MAX_CANVAS_LIST_ITEMS - fromProjects.length,
    origin,
    database,
  });
  return [...fromProjects, ...fromTasks];
}

async function loadPublicBlockers(
  orgId: string,
  openTasks: readonly OpenTaskRow[],
  origin: string,
  database: Database,
): Promise<CanvasBlockerInfo[]> {
  if (openTasks.length === 0) return [];
  const blockedIds = openTasks.map((entry) => entry.id);
  const titleById = new Map(openTasks.map((entry) => [entry.id, entry.title]));
  const rows = await database
    .select({
      blockedTaskId: taskDependency.blockedTaskId,
      blockingTaskId: taskDependency.blockingTaskId,
      blockingTitle: task.title,
      blockingStatus: workStatus.name,
    })
    .from(taskDependency)
    .innerJoin(
      task,
      and(
        eq(task.id, taskDependency.blockingTaskId),
        eq(task.organizationId, orgId),
        eq(task.visibility, 'public'),
        isNull(task.archivedAt),
      ),
    )
    .innerJoin(workStatus, eq(workStatus.id, task.statusId))
    .where(
      and(
        eq(taskDependency.organizationId, orgId),
        inArray(taskDependency.blockedTaskId, blockedIds),
        notInArray(workStatus.category, ['completed', 'canceled']),
      ),
    )
    .limit(MAX_CANVAS_LIST_ITEMS);

  return rows.map((row) => ({
    id: `${row.blockingTaskId}->${row.blockedTaskId}`,
    blockedTitle: titleById.get(row.blockedTaskId) ?? 'Task',
    blockedUrl: `${origin}/orgs/${orgId}/tasks/${row.blockedTaskId}`,
    blockingTitle: row.blockingTitle,
    blockingStatus: row.blockingStatus,
    blockingUrl: `${origin}/orgs/${orgId}/tasks/${row.blockingTaskId}`,
  }));
}

/**
 * Load a permission-safe Canvas snapshot for one channel binding.
 *
 * @returns `null` when the org is personal, archived, or the bound object is private/missing.
 */
export async function loadWorkObjectCanvasSnapshot(
  binding: SlackChannelBindingRow,
  options: LoadCanvasSnapshotOptions = {},
): Promise<WorkObjectCanvasSnapshot | null> {
  const database = options.database ?? db;
  const origin = (options.webOrigin ?? webAppOrigin()).replace(/\/$/, '');
  const now = options.now ?? new Date();

  const [org] = await database
    .select({ isPersonal: organization.isPersonal, vocabulary: organization.vocabulary })
    .from(organization)
    .where(and(eq(organization.id, binding.organizationId), isNull(organization.archivedAt)))
    .limit(1);
  if (!org || org.isPersonal) return null;

  const scope = await resolveScopedCanvasTarget(
    binding.organizationId,
    binding.targetKind,
    binding.targetId,
    database,
  );
  if (!scope) return null;

  const [activeCycle, milestones, openTasks] = await Promise.all([
    loadActiveCycle(binding.organizationId, scope.teamIdsForCycle, origin, database),
    loadMilestones(binding.organizationId, scope.projectIds, origin, database),
    loadOpenPublicTasks(binding.organizationId, scope, database),
  ]);
  const openTaskIds = openTasks.map((entry) => entry.id);
  const [deliverables, blockers] = await Promise.all([
    loadPublicDeliverables(binding.organizationId, scope, openTaskIds, origin, database),
    loadPublicBlockers(binding.organizationId, openTasks, origin, database),
  ]);

  const openDeliverables: CanvasDeliverableInfo[] = [
    ...deliverables,
    ...openTasks.map((entry) => ({
      id: entry.id,
      kind: 'task' as const,
      title: entry.title,
      status: entry.statusName,
      ownerName: entry.ownerName,
      dueDate: entry.dueDate,
      url: `${origin}/orgs/${binding.organizationId}/tasks/${entry.id}`,
    })),
  ].slice(0, MAX_CANVAS_LIST_ITEMS);

  return {
    organizationId: binding.organizationId,
    targetKind: binding.targetKind,
    targetId: binding.targetId,
    targetName: scope.targetName,
    targetUrl: buildObjectUrl(origin, binding.organizationId, binding.targetKind, binding.targetId),
    vocabulary: org.vocabulary,
    health: scope.health,
    activeCycle,
    milestones,
    openDeliverables,
    blockers,
    syncedAt: now,
  };
}
