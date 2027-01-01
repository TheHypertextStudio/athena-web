/**
 * `@docket/api` — read one workspace's work graph for one viewer.
 *
 * @remarks
 * Every graph Docket draws starts here: the web and native graph through `GET /work-graph`, and the
 * assistant view through `readGraphData`. Work the viewer may not open is dropped before anything is
 * counted, so a hidden item never shows up as a number either.
 */
import {
  db,
  initiative,
  initiativeHierarchyLink,
  initiativeProgram,
  initiativeProject,
  milestone,
  program,
  project,
  projectDependency,
  task,
  taskDependency,
  taskLabel,
  workStatus,
} from '@docket/db';
import type { WorkGraphOut } from '@docket/work/work-graph-contract';
import type { WorkStatusCategory } from '@docket/work/work-status-contract';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';

import { blockedTaskIdsSql } from '../lib/task-blocked';
import { loadWorkTemplateDisplays } from '../lib/work-template-identities';
import { buildTaskViewFilter } from '../routes/task-helpers';
import { graphViewableKeys } from './access';

/** The graph before its ids are branded by the response schema. */
export type WorkGraphRows = z.input<typeof WorkGraphOut>;

/** Whose graph to read, and whether finished Tasks belong in it. */
export interface WorkspaceGraphQuery {
  readonly orgId: string;
  readonly actorId: string;
  /** Include completed and canceled Tasks. Counts on Projects include them either way. */
  readonly closed: boolean;
}

const work = {
  category: workStatus.category,
  statusName: workStatus.name,
};

/** The visible work in a workspace, before it is shaped for one kind of client. */
export type VisibleWork = Awaited<ReturnType<typeof readVisibleWork>>;

/**
 * Read everything needed to draw a workspace's work graph.
 *
 * @param query - The workspace, the viewer, and whether finished Tasks are included.
 * @returns visible work in a stable order, so the same data always draws the same picture.
 */
export async function readWorkspaceGraph(query: WorkspaceGraphQuery): Promise<WorkGraphRows> {
  const visible = await readVisibleWork(query);
  const { links } = visible;
  const shown = query.closed
    ? visible.tasks
    : visible.tasks.filter((row) => !isClosed(row.category));
  const ids = {
    tasks: idSet(shown),
    projects: idSet(visible.projects),
    programs: idSet(visible.programs),
    initiatives: idSet(visible.initiatives),
  };
  const labelIds = idsByOwner(links.labels);
  const projectInitiatives = idsByOwner(links.projectLinks, ids.initiatives);
  const programInitiatives = idsByOwner(links.programLinks, ids.initiatives);
  const parentOf = new Map(links.nesting.map((link) => [link.childId, link.parentId]));
  const counts = taskCounts(visible.tasks);
  const typed = [...shown, ...visible.projects, ...visible.programs, ...visible.initiatives];
  const workTypes = await loadWorkTemplateDisplays(
    query.orgId,
    typed.map((row) => row.workTypeId),
  );
  return {
    tasks: shown.map(({ visibility: _visibility, ...row }) => ({
      ...row,
      projectId: visibleRef(row.projectId, ids.projects),
      programId: visibleRef(row.programId, ids.programs),
      parentTaskId: visibleRef(row.parentTaskId, ids.tasks),
      labelIds: labelIds(row.id),
      startDate: day(row.startDate),
      dueDate: day(row.dueDate),
      outside: false,
    })),
    projects: visible.projects.map(({ mainInitiativeId, ...row }) => ({
      ...row,
      programId: visibleRef(row.programId, ids.programs),
      initiativeIds: mainFirst(projectInitiatives(row.id), mainInitiativeId),
      targetDate: day(row.targetDate),
      taskCount: counts.get(row.id)?.total ?? 0,
      completedTaskCount: counts.get(row.id)?.completed ?? 0,
    })),
    programs: visible.programs.map((row) => ({
      ...row,
      initiativeIds: programInitiatives(row.id),
    })),
    initiatives: visible.initiatives.map((row) => ({
      ...row,
      parentId: visibleRef(parentOf.get(row.id) ?? null, ids.initiatives),
      targetDate: day(row.targetDate),
    })),
    milestones: visible.milestones
      .filter((row) => ids.projects.has(row.projectId))
      .map((row) => ({ ...row, targetDate: day(row.targetDate) })),
    workTypes,
    dependencies: visibleDependencies(links, ids.tasks, ids.projects),
  };
}

function readTasks(orgId: string) {
  return db
    .select({
      id: task.id,
      title: task.title,
      ...work,
      workTypeId: task.workTypeId,
      priority: task.priority,
      teamId: task.teamId,
      projectId: task.projectId,
      programId: task.programId,
      milestoneId: task.milestoneId,
      parentTaskId: task.parentTaskId,
      assigneeId: task.assigneeId,
      startDate: task.startDate,
      dueDate: task.dueDate,
      estimate: task.estimate,
      visibility: task.visibility,
      blocked: sql<boolean>`${task.id} in ${blockedTaskIdsSql([orgId])}`,
    })
    .from(task)
    .innerJoin(workStatus, eq(workStatus.id, task.statusId))
    .where(and(eq(task.organizationId, orgId), isNull(task.archivedAt)))
    .orderBy(task.id);
}

function readProjects(orgId: string) {
  return db
    .select({
      id: project.id,
      name: project.name,
      ...work,
      workTypeId: project.workTypeId,
      priority: project.priority,
      health: project.health,
      leadId: project.leadId,
      teamId: project.teamId,
      programId: project.programId,
      mainInitiativeId: project.mainInitiativeId,
      targetDate: project.targetDate,
    })
    .from(project)
    .innerJoin(workStatus, eq(workStatus.id, project.statusId))
    .where(and(eq(project.organizationId, orgId), isNull(project.archivedAt)))
    .orderBy(project.id);
}

function readPrograms(orgId: string) {
  return db
    .select({ id: program.id, name: program.name, ...work, workTypeId: program.workTypeId })
    .from(program)
    .innerJoin(workStatus, eq(workStatus.id, program.statusId))
    .where(and(eq(program.organizationId, orgId), isNull(program.archivedAt)))
    .orderBy(program.id);
}

function readInitiatives(orgId: string) {
  return db
    .select({
      id: initiative.id,
      name: initiative.name,
      ...work,
      workTypeId: initiative.workTypeId,
      priority: initiative.priority,
      targetDate: initiative.targetDate,
    })
    .from(initiative)
    .innerJoin(workStatus, eq(workStatus.id, initiative.statusId))
    .where(and(eq(initiative.organizationId, orgId), isNull(initiative.archivedAt)))
    .orderBy(initiative.id);
}

function readMilestones(orgId: string) {
  return db
    .select({
      id: milestone.id,
      name: milestone.name,
      projectId: milestone.projectId,
      targetDate: milestone.targetDate,
      sort: milestone.sort,
    })
    .from(milestone)
    .where(and(eq(milestone.organizationId, orgId), isNull(milestone.archivedAt)))
    .orderBy(milestone.sort, milestone.id);
}

/** Every saved link that places work or orders it. */
async function readLinks(orgId: string) {
  const [taskEdges, projectEdges, nesting, programLinks, projectLinks, labels] = await Promise.all([
    db
      .select({
        blockingId: taskDependency.blockingTaskId,
        blockedId: taskDependency.blockedTaskId,
      })
      .from(taskDependency)
      .where(eq(taskDependency.organizationId, orgId)),
    db
      .select({
        blockingId: projectDependency.blockingProjectId,
        blockedId: projectDependency.blockedProjectId,
      })
      .from(projectDependency)
      .where(eq(projectDependency.organizationId, orgId)),
    db
      .select({
        parentId: initiativeHierarchyLink.parentInitiativeId,
        childId: initiativeHierarchyLink.childInitiativeId,
      })
      .from(initiativeHierarchyLink)
      .where(eq(initiativeHierarchyLink.contextOrganizationId, orgId)),
    db
      .select({ ownerId: initiativeProgram.programId, id: initiativeProgram.initiativeId })
      .from(initiativeProgram)
      .where(eq(initiativeProgram.organizationId, orgId)),
    db
      .select({ ownerId: initiativeProject.projectId, id: initiativeProject.initiativeId })
      .from(initiativeProject)
      .where(eq(initiativeProject.organizationId, orgId)),
    db
      .select({ ownerId: taskLabel.taskId, id: taskLabel.labelId })
      .from(taskLabel)
      .where(eq(taskLabel.organizationId, orgId)),
  ]);
  return { taskEdges, projectEdges, nesting, programLinks, projectLinks, labels };
}

/** One saved link from an owner to something it lists. */
interface OwnedLink {
  readonly ownerId: string;
  readonly id: string;
}
/** Group links by owner, in a stable order, keeping only ids the viewer may see. */
function idsByOwner(links: readonly OwnedLink[], visible?: ReadonlySet<string>) {
  const groups = new Map<string, string[]>();
  for (const link of links) {
    if (visible && !visible.has(link.id)) continue;
    groups.set(link.ownerId, [...(groups.get(link.ownerId) ?? []), link.id].sort());
  }
  return (ownerId: string): string[] => groups.get(ownerId) ?? [];
}
const isClosed = (category: WorkStatusCategory) =>
  category === 'completed' || category === 'canceled';

const day = (value: Date | null) => value?.toISOString() ?? null;

const idSet = (rows: readonly { readonly id: string }[]) => new Set(rows.map((row) => row.id));

/** A reference the viewer may follow, or null when it points at hidden work. */
const visibleRef = (id: string | null, visible: ReadonlySet<string>) =>
  id !== null && visible.has(id) ? id : null;

/** Read the containers and Tasks this viewer may open. */
async function readVisibleWork({ orgId, actorId }: WorkspaceGraphQuery) {
  const [tasks, projects, programs, initiatives, milestones, links, canViewTask] =
    await Promise.all([
      readTasks(orgId),
      readProjects(orgId),
      readPrograms(orgId),
      readInitiatives(orgId),
      readMilestones(orgId),
      readLinks(orgId),
      buildTaskViewFilter(orgId, actorId),
    ]);
  const keys = await graphViewableKeys({ orgId, actorId }, [
    ...projects.map(({ id }) => ({ id, kind: 'project' as const })),
    ...programs.map(({ id }) => ({ id, kind: 'program' as const })),
    ...initiatives.map(({ id }) => ({ id, kind: 'initiative' as const })),
  ]);
  return {
    tasks: tasks.filter(canViewTask),
    projects: projects.filter((row) => keys.has(`project:${row.id}`)),
    programs: programs.filter((row) => keys.has(`program:${row.id}`)),
    initiatives: initiatives.filter((row) => keys.has(`initiative:${row.id}`)),
    milestones,
    links,
  };
}

/** A Project's Initiatives with the chosen one first. A choice no longer linked changes nothing. */
function mainFirst(ids: string[], main: string | null): string[] {
  return main === null || !ids.includes(main) ? ids : [main, ...ids.filter((id) => id !== main)];
}

/** Tasks per Project. Counts completed Tasks and leaves out canceled ones. */
function taskCounts(tasks: VisibleWork['tasks']) {
  const counts = new Map<string, { total: number; completed: number }>();
  for (const row of tasks) {
    if (row.projectId === null || row.category === 'canceled') continue;
    const count = counts.get(row.projectId) ?? { total: 0, completed: 0 };
    counts.set(row.projectId, {
      total: count.total + 1,
      completed: count.completed + (row.category === 'completed' ? 1 : 0),
    });
  }
  return counts;
}

/** The two ends of a saved dependency. */
interface EdgeEnds {
  readonly blockingId: string;
  readonly blockedId: string;
}

/** Dependencies whose two ends are both visible. */
function visibleDependencies(
  links: VisibleWork['links'],
  tasks: ReadonlySet<string>,
  projects: ReadonlySet<string>,
): WorkGraphRows['dependencies'] {
  const between = (ids: ReadonlySet<string>) => (edge: EdgeEnds) =>
    ids.has(edge.blockingId) && ids.has(edge.blockedId);
  return [
    ...links.taskEdges.filter(between(tasks)).map((edge) => ({ kind: 'task' as const, ...edge })),
    ...links.projectEdges
      .filter(between(projects))
      .map((edge) => ({ kind: 'project' as const, ...edge })),
  ].sort(
    (left, right) =>
      left.blockingId.localeCompare(right.blockingId) ||
      left.blockedId.localeCompare(right.blockedId),
  );
}
