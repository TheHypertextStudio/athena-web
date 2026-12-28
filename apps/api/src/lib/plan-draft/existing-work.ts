/**
 * `@docket/api` — showing the work already under a plan's root initiative.
 */
import {
  db,
  initiativeProgram,
  initiativeProject,
  milestone,
  planDraft,
  program,
  project,
  task,
} from '@docket/db';
import type {
  PlanDocument,
  PlanNode,
  PlanNodeFields,
  PlanNodeKind,
} from '@docket/work/plan-draft-contract';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';

import { resourceAccessKey, viewableResourceKeys } from '../../permissions/resource-access';
import { templateReferenceWriteError } from '../templates/copy-reference-errors';
import { existingEdges } from './existing-edges';

/** The most existing records one plan adds to its document. */
export const MAX_EXISTING_NODES = 250;

type PlanRow = typeof planDraft.$inferSelect;

function dayString(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function confirmedNode(
  kind: PlanNodeKind,
  id: string,
  parentRef: string,
  fields: PlanNodeFields,
  initiativeIds: string[] = [],
): PlanNode {
  return {
    ref: `${kind}-${id}`,
    kind,
    parentRef,
    initiativeRefs: [],
    initiativeIds: initiativeIds as PlanNode['initiativeIds'],
    fields,
    templateId: null,
    status: 'confirmed',
    objectId: id,
  };
}

async function linkedPrograms(orgId: string, initiativeId: string) {
  return db
    .select({
      id: program.id,
      name: program.name,
      status: program.status,
      health: program.health,
      visibility: program.visibility,
      updateCadence: program.updateCadence,
      ownerId: program.ownerId,
      teamId: program.teamId,
    })
    .from(initiativeProgram)
    .innerJoin(program, eq(initiativeProgram.programId, program.id))
    .where(
      and(
        eq(initiativeProgram.organizationId, orgId),
        eq(initiativeProgram.initiativeId, initiativeId),
        isNull(program.archivedAt),
      ),
    )
    .orderBy(asc(program.name), asc(program.id));
}

async function linkedProjects(orgId: string, initiativeId: string) {
  return db
    .select({
      id: project.id,
      name: project.name,
      status: project.status,
      priority: project.priority,
      health: project.health,
      visibility: project.visibility,
      leadId: project.leadId,
      teamId: project.teamId,
      startDate: project.startDate,
      startDateResolution: project.startDateResolution,
      targetDate: project.targetDate,
      targetDateResolution: project.targetDateResolution,
    })
    .from(initiativeProject)
    .innerJoin(project, eq(initiativeProject.projectId, project.id))
    .where(
      and(
        eq(initiativeProject.organizationId, orgId),
        eq(initiativeProject.initiativeId, initiativeId),
        isNull(project.archivedAt),
      ),
    )
    .orderBy(asc(project.name), asc(project.id));
}

async function projectMilestones(orgId: string, projectIds: readonly string[], limit: number) {
  if (projectIds.length === 0 || limit <= 0) return [];
  return db
    .select({
      id: milestone.id,
      name: milestone.name,
      projectId: milestone.projectId,
      targetDate: milestone.targetDate,
      sort: milestone.sort,
    })
    .from(milestone)
    .where(and(eq(milestone.organizationId, orgId), inArray(milestone.projectId, [...projectIds])))
    .orderBy(asc(milestone.sort), asc(milestone.id))
    .limit(limit);
}

async function openTasks(
  orgId: string,
  projectIds: readonly string[],
  programIds: readonly string[],
  limit: number,
) {
  if ((projectIds.length === 0 && programIds.length === 0) || limit <= 0) return [];
  const scope =
    projectIds.length > 0 && programIds.length > 0
      ? or(
          inArray(task.projectId, [...projectIds]),
          and(isNull(task.projectId), inArray(task.programId, [...programIds])),
        )
      : projectIds.length > 0
        ? inArray(task.projectId, [...projectIds])
        : and(isNull(task.projectId), inArray(task.programId, [...programIds]));
  return db
    .select({
      id: task.id,
      title: task.title,
      projectId: task.projectId,
      programId: task.programId,
      parentTaskId: task.parentTaskId,
      milestoneId: task.milestoneId,
      cycleId: task.cycleId,
      state: task.state,
      priority: task.priority,
      visibility: task.visibility,
      assigneeId: task.assigneeId,
      delegateId: task.delegateId,
      teamId: task.teamId,
      startDate: task.startDate,
      dueDate: task.dueDate,
      estimate: task.estimate,
      estimateMinutes: task.estimateMinutes,
    })
    .from(task)
    .where(
      and(
        eq(task.organizationId, orgId),
        isNull(task.archivedAt),
        isNull(task.completedAt),
        isNull(task.canceledAt),
        scope,
      ),
    )
    .orderBy(sql`${task.parentTaskId} asc nulls first`, asc(task.createdAt), asc(task.id))
    .limit(limit);
}

async function secondaryInitiatives(
  orgId: string,
  kind: 'project' | 'program',
  ids: readonly string[],
  rootInitiativeId: string,
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (ids.length === 0) return map;
  const rows =
    kind === 'project'
      ? await db
          .select({ ownerId: initiativeProject.projectId, initId: initiativeProject.initiativeId })
          .from(initiativeProject)
          .where(
            and(
              eq(initiativeProject.organizationId, orgId),
              inArray(initiativeProject.projectId, [...ids]),
            ),
          )
      : await db
          .select({ ownerId: initiativeProgram.programId, initId: initiativeProgram.initiativeId })
          .from(initiativeProgram)
          .where(
            and(
              eq(initiativeProgram.organizationId, orgId),
              inArray(initiativeProgram.programId, [...ids]),
            ),
          );
  for (const row of rows) {
    if (row.initId === rootInitiativeId) continue;
    const list = map.get(row.ownerId) ?? [];
    list.push(row.initId);
    map.set(row.ownerId, list);
  }
  return map;
}

async function visibleRows<Row extends { id: string }>(
  ownerUserId: string,
  orgId: string,
  kind: 'program' | 'project' | 'task',
  rows: readonly Row[],
): Promise<Row[]> {
  const ref = (id: string) => ({ organizationId: orgId, kind, id });
  const keys = await viewableResourceKeys(
    ownerUserId,
    rows.map((row) => ref(row.id)),
  );
  return rows.filter((row) => keys.has(resourceAccessKey(ref(row.id))));
}

function addNodeIfMissing(
  refByObject: Map<string, string>,
  added: PlanNode[],
  id: string,
  make: () => PlanNode,
): void {
  if (refByObject.has(id)) return;
  const node = make();
  refByObject.set(id, node.ref);
  added.push(node);
}

interface TaskParentCols {
  readonly parentTaskId: string | null;
  readonly projectId: string | null;
  readonly programId: string | null;
}

function parentRefForTask(
  row: TaskParentCols,
  refByObject: ReadonlyMap<string, string>,
): string | undefined {
  if (row.parentTaskId !== null) return refByObject.get(row.parentTaskId);
  if (row.projectId !== null) return refByObject.get(row.projectId);
  if (row.programId !== null) return refByObject.get(row.programId);
  return undefined;
}

function collectProgramNodes(
  rows: Awaited<ReturnType<typeof linkedPrograms>>,
  extra: ReadonlyMap<string, string[]>,
  rootRef: string,
  refByObject: Map<string, string>,
  added: PlanNode[],
): void {
  for (const row of rows.slice(0, MAX_EXISTING_NODES)) {
    addNodeIfMissing(refByObject, added, row.id, () =>
      confirmedNode(
        'program',
        row.id,
        rootRef,
        {
          title: row.name,
          status: row.status,
          visibility: row.visibility,
          updateCadence: row.updateCadence,
          ownerId: row.ownerId,
          teamId: row.teamId,
          ...(row.health ? { health: row.health } : {}),
        } as PlanNodeFields,
        extra.get(row.id) ?? [],
      ),
    );
  }
}

function collectProjectNodes(
  rows: Awaited<ReturnType<typeof linkedProjects>>,
  extra: ReadonlyMap<string, string[]>,
  rootRef: string,
  refByObject: Map<string, string>,
  added: PlanNode[],
): void {
  for (const row of rows.slice(0, Math.max(0, MAX_EXISTING_NODES - added.length))) {
    addNodeIfMissing(refByObject, added, row.id, () =>
      confirmedNode(
        'project',
        row.id,
        rootRef,
        {
          title: row.name,
          status: row.status,
          priority: row.priority,
          visibility: row.visibility,
          leadId: row.leadId,
          teamId: row.teamId,
          startDate: dayString(row.startDate),
          startDateResolution: row.startDateResolution,
          targetDate: dayString(row.targetDate),
          targetDateResolution: row.targetDateResolution,
          ...(row.health ? { health: row.health } : {}),
        } as PlanNodeFields,
        extra.get(row.id) ?? [],
      ),
    );
  }
}

function collectTaskNodes(
  rows: Awaited<ReturnType<typeof openTasks>>,
  refByObject: Map<string, string>,
  added: PlanNode[],
): void {
  const topLevel = rows.filter((row) => row.parentTaskId === null);
  const topIds = new Set(topLevel.map((row) => row.id));
  const subtasks = rows.filter((row) => row.parentTaskId !== null && topIds.has(row.parentTaskId));
  for (const row of [...topLevel, ...subtasks]) {
    const parentRef = parentRefForTask(row, refByObject);
    if (parentRef === undefined) continue;
    addNodeIfMissing(refByObject, added, row.id, () =>
      confirmedNode('task', row.id, parentRef, {
        title: row.title,
        status: row.state,
        priority: row.priority,
        visibility: row.visibility,
        assigneeId: row.assigneeId,
        delegateId: row.delegateId,
        teamId: row.teamId,
        cycleId: row.cycleId,
        milestoneId: row.milestoneId,
        startDate: dayString(row.startDate),
        dueDate: dayString(row.dueDate),
        estimate: row.estimate,
        estimateMinutes: row.estimateMinutes,
      } as PlanNodeFields),
    );
  }
}

/** The confirmed nodes a plan is missing for work already under its root initiative. */
export async function missingExistingWork(
  ownerUserId: string,
  orgId: string,
  rootInitiativeId: string,
  document: PlanDocument,
): Promise<PlanNode[]> {
  const root = document.nodes.find((node) => node.objectId === rootInitiativeId);
  if (!root) return [];
  const refByObject = new Map(
    document.nodes.flatMap((node) => (node.objectId === null ? [] : [[node.objectId, node.ref]])),
  );
  const [rawPrograms, rawProjects] = await Promise.all([
    linkedPrograms(orgId, rootInitiativeId),
    linkedProjects(orgId, rootInitiativeId),
  ]);
  const [programs, projects] = await Promise.all([
    visibleRows(ownerUserId, orgId, 'program', rawPrograms),
    visibleRows(ownerUserId, orgId, 'project', rawProjects),
  ]);
  const [programInits, projectInits] = await Promise.all([
    secondaryInitiatives(
      orgId,
      'program',
      programs.map((r) => r.id),
      rootInitiativeId,
    ),
    secondaryInitiatives(
      orgId,
      'project',
      projects.map((r) => r.id),
      rootInitiativeId,
    ),
  ]);
  const added: PlanNode[] = [];
  collectProgramNodes(programs, programInits, root.ref, refByObject, added);
  collectProjectNodes(projects, projectInits, root.ref, refByObject, added);
  const shownProjects = projects.filter((r) => refByObject.has(r.id)).map((r) => r.id);
  const shownPrograms = programs.filter((r) => refByObject.has(r.id)).map((r) => r.id);
  const ms = await projectMilestones(
    orgId,
    shownProjects,
    Math.max(0, MAX_EXISTING_NODES - added.length),
  );
  for (const row of ms) {
    const parentRef = refByObject.get(row.projectId);
    if (!parentRef) continue;
    addNodeIfMissing(refByObject, added, row.id, () =>
      confirmedNode('milestone', row.id, parentRef, {
        title: row.name,
        targetDate: dayString(row.targetDate),
        sort: row.sort,
      }),
    );
  }
  const tasks = await visibleRows(
    ownerUserId,
    orgId,
    'task',
    await openTasks(
      orgId,
      shownProjects,
      shownPrograms,
      Math.max(0, MAX_EXISTING_NODES - added.length),
    ),
  );
  collectTaskNodes(tasks, refByObject, added);
  return added;
}

/** A rooted plan's document with the root initiative's existing work and relations added. */
export async function withExistingWork(
  ownerUserId: string,
  orgId: string,
  rootInitiativeId: string,
  document: PlanDocument,
): Promise<PlanDocument> {
  const added = await missingExistingWork(ownerUserId, orgId, rootInitiativeId, document);
  const nextDoc =
    added.length === 0 ? document : { ...document, nodes: [...document.nodes, ...added] };
  const addedEdges = await existingEdges(orgId, nextDoc);
  return addedEdges.length === 0
    ? nextDoc
    : { ...nextDoc, edges: [...nextDoc.edges, ...addedEdges] };
}

/** Bring a reopened rooted plan up to date with the work and edges its initiative has gained since. */
export async function refreshExistingWork(row: PlanRow): Promise<PlanRow> {
  if (row.rootInitiativeId === null) return row;
  const added = await missingExistingWork(
    row.ownerUserId,
    row.organizationId,
    row.rootInitiativeId,
    row.document,
  );
  const candidate =
    added.length === 0
      ? row.document
      : { ...row.document, nodes: [...row.document.nodes, ...added] };
  const addedEdges = await existingEdges(row.organizationId, candidate);
  if (added.length === 0 && addedEdges.length === 0) return row;
  const nextDocument =
    addedEdges.length === 0
      ? candidate
      : { ...candidate, edges: [...candidate.edges, ...addedEdges] };
  const updated = await db
    .update(planDraft)
    .set({ document: nextDocument, revision: row.revision + 1 })
    .where(and(eq(planDraft.id, row.id), eq(planDraft.revision, row.revision)))
    .returning()
    .catch(templateReferenceWriteError);
  if (updated[0]) return updated[0];
  const current = await db.select().from(planDraft).where(eq(planDraft.id, row.id)).limit(1);
  return current[0] ?? row;
}

/** Whether a rooted plan reached `MAX_EXISTING_NODES` and may omit older linked records. */
export async function isExistingWorkTruncated(row: PlanRow): Promise<boolean> {
  if (row.rootInitiativeId === null) return false;
  const confirmedCount = row.document.nodes.filter(
    (node) => node.status === 'confirmed' && node.objectId !== row.rootInitiativeId,
  ).length;
  if (confirmedCount < MAX_EXISTING_NODES) return false;
  const [programs, projects] = await Promise.all([
    linkedPrograms(row.organizationId, row.rootInitiativeId),
    linkedProjects(row.organizationId, row.rootInitiativeId),
  ]);
  const [visiblePrograms, visibleProjects] = await Promise.all([
    visibleRows(row.ownerUserId, row.organizationId, 'program', programs),
    visibleRows(row.ownerUserId, row.organizationId, 'project', projects),
  ]);
  if (visiblePrograms.length + visibleProjects.length > MAX_EXISTING_NODES) return true;
  const remaining = MAX_EXISTING_NODES - visiblePrograms.length - visibleProjects.length;
  const projIds = visibleProjects.map((entry) => entry.id);
  const progIds = visiblePrograms.map((entry) => entry.id);
  const ms = await projectMilestones(row.organizationId, projIds, remaining + 1);
  if (ms.length > remaining) return true;
  const taskBudget = remaining - ms.length;
  const rawTasks = await openTasks(row.organizationId, projIds, progIds, taskBudget + 1);
  const visibleTasks = await visibleRows(row.ownerUserId, row.organizationId, 'task', rawTasks);
  return visibleTasks.length > taskBudget;
}
