/**
 * Cross-object and association reference assertions for forward and replay object commands.
 */
import { actor, initiative, label, milestone, program, project, team, type task } from '@docket/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import type { ObjectCommandIn } from '../../contracts/object-command';
import { NotFoundError } from '../../error';
import { assertCycle } from '../../services/task-cycle-assignment';

import { assertResourceCapability, ownedValidation, type Dbh } from './shared';

/** Input for verifying a milestone belongs to an expected active project. */
export interface MilestoneProjectCheckInput {
  readonly database: Dbh;
  readonly orgId: string;
  readonly milestoneId: string | null;
  readonly projectId: string | null;
}

/** Input for verifying a generic reference row exists in an organization. */
export interface ReferenceCheckInput {
  readonly database: Dbh;
  readonly table: typeof actor | typeof program | typeof team;
  readonly orgId: string;
  readonly id: string | null;
  readonly message: string;
}

/** Input for validating references required by a forward object command. */
export interface ValidateReferencesInput {
  readonly database: Dbh;
  readonly orgId: string;
  readonly actorId: string;
  readonly command: ObjectCommandIn;
  readonly rows: readonly (typeof task.$inferSelect | typeof project.$inferSelect)[];
}

/** Assert that a non-null project ID refers to an active project in `orgId`. */
export async function assertActiveProject(
  database: Dbh,
  orgId: string,
  id: string | null,
): Promise<void> {
  if (id === null) return;
  const rows = await database
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.organizationId, orgId), eq(project.id, id), isNull(project.archivedAt)))
    .limit(1);
  if (!rows[0]) throw new NotFoundError('Project not found');
}

/** Assert that a non-null milestone ID exists in `orgId` and belongs to `projectId`. */
export async function assertMilestoneForProject(input: MilestoneProjectCheckInput): Promise<void> {
  const { database, orgId, milestoneId, projectId } = input;
  if (milestoneId === null) return;
  const rows = await database
    .select({ projectId: milestone.projectId })
    .from(milestone)
    .innerJoin(project, eq(milestone.projectId, project.id))
    .where(
      and(
        eq(milestone.id, milestoneId),
        eq(project.organizationId, orgId),
        isNull(project.archivedAt),
      ),
    )
    .limit(1);
  if (!rows[0]) throw new NotFoundError('Milestone not found');
  if (rows[0].projectId !== projectId) {
    throw ownedValidation("Milestone must belong to the task's project", ['operation', 'value']);
  }
}

/** Assert that a non-null reference row exists in `orgId`. */
export async function assertReference(input: ReferenceCheckInput): Promise<void> {
  const { database, table, orgId, id, message } = input;
  if (id === null) return;
  const rows = await database
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.organizationId, orgId), eq(table.id, id)))
    .limit(1);
  if (!rows[0]) throw new NotFoundError(message);
}

/** Assert that a non-null actor ID is an active human project lead in `orgId`. */
export async function assertActiveHumanProjectLead(
  database: Dbh,
  orgId: string,
  id: string | null,
): Promise<void> {
  if (id === null) return;
  const rows = await database
    .select({ id: actor.id })
    .from(actor)
    .where(
      and(
        eq(actor.organizationId, orgId),
        eq(actor.id, id),
        eq(actor.kind, 'human'),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    )
    .limit(1);
  if (!rows[0]) throw new NotFoundError('Lead not found');
}

/** Assert that a non-null actor ID is an active human or agent task assignee in `orgId`. */
export async function assertActiveTaskAssignee(
  database: Dbh,
  orgId: string,
  id: string | null,
): Promise<void> {
  if (id === null) return;
  const rows = await database
    .select({ id: actor.id })
    .from(actor)
    .where(
      and(
        eq(actor.organizationId, orgId),
        eq(actor.id, id),
        inArray(actor.kind, ['human', 'agent']),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    )
    .limit(1);
  if (!rows[0]) throw new NotFoundError('Assignee not found');
}

async function assertContributedContainer(
  database: Dbh,
  orgId: string,
  actorId: string,
  kind: 'project' | 'program' | 'team',
  id: string | null,
): Promise<void> {
  if (id === null) return;
  await assertResourceCapability({
    database,
    orgId,
    actorId,
    kind,
    id,
    required: 'contribute',
  });
}

async function validateTaskPropertyReference(
  input: ValidateReferencesInput,
  property: string,
  value: unknown,
): Promise<void> {
  const { database, orgId, actorId, rows } = input;
  const stringOrNull = typeof value === 'string' ? value : null;
  if (property === 'assigneeId') await assertActiveTaskAssignee(database, orgId, stringOrNull);
  if (property === 'projectId') {
    await assertActiveProject(database, orgId, stringOrNull);
    await assertContributedContainer(database, orgId, actorId, 'project', stringOrNull);
  }
  if (property === 'programId') {
    await assertReference({
      database,
      table: program,
      orgId,
      id: stringOrNull,
      message: 'Program not found',
    });
    await assertContributedContainer(database, orgId, actorId, 'program', stringOrNull);
  }
  if (property === 'cycleId') {
    await assertCycle(database, orgId, stringOrNull, rows as readonly { teamId: string }[]);
  }
  if (property === 'milestoneId' && stringOrNull !== null) {
    const projectIds = new Set(
      (rows as readonly (typeof task.$inferSelect)[]).map((row) => row.projectId),
    );
    if (projectIds.size !== 1) {
      throw ownedValidation("Milestone must belong to the task's project", ['operation', 'value']);
    }
    await assertMilestoneForProject({
      database,
      orgId,
      milestoneId: stringOrNull,
      projectId: projectIds.values().next().value ?? null,
    });
  }
}

async function validateProjectPropertyReference(
  input: ValidateReferencesInput,
  property: string,
  value: unknown,
): Promise<void> {
  const { database, orgId, actorId } = input;
  const stringOrNull = typeof value === 'string' ? value : null;
  if (property === 'leadId') await assertActiveHumanProjectLead(database, orgId, stringOrNull);
  if (property === 'teamId') {
    await assertReference({
      database,
      table: team,
      orgId,
      id: stringOrNull,
      message: 'Team not found',
    });
    await assertContributedContainer(database, orgId, actorId, 'team', stringOrNull);
  }
  if (property === 'programId') {
    await assertReference({
      database,
      table: program,
      orgId,
      id: stringOrNull,
      message: 'Program not found',
    });
    await assertContributedContainer(database, orgId, actorId, 'program', stringOrNull);
  }
}

/** Validate all cross-object and association references for a forward command. */
export async function validateReferences(input: ValidateReferencesInput): Promise<void> {
  const { database, orgId, command } = input;
  const op = command.operation;
  if (op.type === 'replace_property') {
    if (command.objectKind === 'task') {
      await validateTaskPropertyReference(input, op.property, op.value);
    } else {
      await validateProjectPropertyReference(input, op.property, op.value);
    }
    return;
  }
  if (op.type !== 'add_association' && op.type !== 'remove_association') return;
  const table = op.association === 'label' ? label : initiative;
  const referenceRows = await database
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.organizationId, orgId), inArray(table.id, op.associationIds)));
  if (referenceRows.length !== new Set<string>(op.associationIds as string[]).size) {
    throw new NotFoundError(
      op.association === 'label' ? 'Label not found' : 'Initiative not found',
    );
  }
}
