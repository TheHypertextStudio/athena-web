import {
  attachment,
  db,
  initiative,
  initiativeProgram,
  initiativeProject,
  program,
  project,
  task,
} from '@docket/db';
import type { InheritedResources, WorkResourceSubjectType } from '@docket/work/attachment-contract';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { CapabilityError, NotFoundError } from '../error';
import {
  attachmentOutput,
  authorizeResourceSubject,
  type ResourceSubject,
} from './resource-subject';

/** A directly enclosing record whose resources a child reads by reference. */
interface ResourceParent {
  readonly subjectType: WorkResourceSubjectType;
  readonly subjectId: string;
  readonly name: string;
}

/** Most resources returned from one parent; a parent past this keeps its full list on its own page. */
const MAX_INHERITED_PER_PARENT = 200;

async function taskParents(orgId: string, taskId: string): Promise<readonly ResourceParent[]> {
  const rows = await db
    .select({ subjectId: project.id, name: project.name })
    .from(task)
    .innerJoin(project, eq(project.id, task.projectId))
    .where(and(eq(task.organizationId, orgId), eq(task.id, taskId), isNull(project.archivedAt)));
  return rows.map((row) => ({ subjectType: 'project', ...row }));
}

async function projectParents(
  orgId: string,
  projectId: string,
): Promise<readonly ResourceParent[]> {
  const programs = await db
    .select({ subjectId: program.id, name: program.name })
    .from(project)
    .innerJoin(program, eq(program.id, project.programId))
    .where(
      and(eq(project.organizationId, orgId), eq(project.id, projectId), isNull(program.archivedAt)),
    );
  const initiatives = await db
    .select({ subjectId: initiative.id, name: initiative.name })
    .from(initiativeProject)
    .innerJoin(initiative, eq(initiative.id, initiativeProject.initiativeId))
    .where(
      and(
        eq(initiativeProject.organizationId, orgId),
        eq(initiativeProject.projectId, projectId),
        isNull(initiative.archivedAt),
      ),
    )
    .orderBy(asc(initiative.name));
  return [
    ...programs.map((row) => ({ subjectType: 'program' as const, ...row })),
    ...initiatives.map((row) => ({ subjectType: 'initiative' as const, ...row })),
  ];
}

async function programParents(
  orgId: string,
  programId: string,
): Promise<readonly ResourceParent[]> {
  const rows = await db
    .select({ subjectId: initiative.id, name: initiative.name })
    .from(initiativeProgram)
    .innerJoin(initiative, eq(initiative.id, initiativeProgram.initiativeId))
    .where(
      and(
        eq(initiativeProgram.organizationId, orgId),
        eq(initiativeProgram.programId, programId),
        isNull(initiative.archivedAt),
      ),
    )
    .orderBy(asc(initiative.name));
  return rows.map((row) => ({ subjectType: 'initiative', ...row }));
}

/**
 * The records directly above one piece of work: a task's project, a project's program and
 * initiatives, and a program's initiatives. Initiatives sit at the top and have none.
 */
function resourceParents(subject: ResourceSubject): Promise<readonly ResourceParent[]> {
  switch (subject.subjectType) {
    case 'task':
      return taskParents(subject.orgId, subject.subjectId);
    case 'project':
      return projectParents(subject.orgId, subject.subjectId);
    case 'program':
      return programParents(subject.orgId, subject.subjectId);
    case 'initiative':
      return Promise.resolve([]);
  }
}

/** Whether the actor may view one record's resources; a missing or hidden record reads as no. */
export async function readable(subject: ResourceSubject): Promise<boolean> {
  try {
    await authorizeResourceSubject(subject, 'view');
    return true;
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof CapabilityError) return false;
    throw error;
  }
}

/**
 * Read every parent's resources for an already-authorized child, by reference. A parent the
 * actor cannot view is left out rather than failing the child's read.
 */
export async function inheritedResources(
  subject: ResourceSubject,
): Promise<readonly InheritedResources[]> {
  const parents = await resourceParents(subject);
  const visible: ResourceParent[] = [];
  for (const parent of parents) {
    if (await readable({ orgId: subject.orgId, actorId: subject.actorId, ...parent }))
      visible.push(parent);
  }
  if (visible.length === 0) return [];
  const rows = await db
    .select()
    .from(attachment)
    .where(
      and(
        eq(attachment.organizationId, subject.orgId),
        inArray(
          attachment.subjectId,
          visible.map((parent) => parent.subjectId),
        ),
        isNull(attachment.archivedAt),
      ),
    )
    .orderBy(asc(attachment.createdAt), asc(attachment.id));
  return visible.map((parent) => ({
    ...parent,
    items: rows
      .filter((row) => row.subjectType === parent.subjectType && row.subjectId === parent.subjectId)
      .slice(0, MAX_INHERITED_PER_PARENT)
      .map(attachmentOutput),
  }));
}
