import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';
import { expect } from 'vitest';

import type personalAthenaRouter from '../../src/routes/personal-athena';
import { appWithSession, fakeSession, one, seedStatuses } from './routes-harness';

/** One workspace with an owner, a second member, and a task inside a project. */
export interface AssignmentSeed {
  readonly userId: string;
  readonly otherUserId: string;
  readonly orgId: string;
  readonly actorId: string;
  readonly otherActorId: string;
  readonly roleId: string;
  readonly teamId: string;
  readonly projectId: string;
  readonly taskId: string;
}

/** The two people in the workspace, and the role that lets both of them contribute. */
type SeededMembers = Pick<
  AssignmentSeed,
  'userId' | 'otherUserId' | 'actorId' | 'otherActorId' | 'roleId'
>;

/** Seed the owner and a second member with contribute access to the whole workspace. */
async function seedMembers(
  schema: typeof DbModule,
  organizationId: string,
  suffix: string,
): Promise<SeededMembers> {
  const db = schema.db;
  const [role] = await db
    .insert(schema.role)
    .values({
      organizationId,
      key: `member-${suffix}`,
      name: 'Member',
      capabilities: ['view', 'contribute'],
    })
    .returning({ id: schema.role.id });
  const [owner, other] = await db
    .insert(schema.user)
    .values([
      { name: 'Owner', email: `owner-${suffix}@example.com` },
      { name: 'Other', email: `other-${suffix}@example.com` },
    ])
    .returning({ id: schema.user.id });
  const [ownerActor, otherActor] = await db
    .insert(schema.actor)
    .values([
      {
        organizationId,
        kind: 'human',
        displayName: 'Owner',
        userId: assertDefined(owner).id,
        roleId: assertDefined(role).id,
      },
      {
        organizationId,
        kind: 'human',
        displayName: 'Other',
        userId: assertDefined(other).id,
        roleId: assertDefined(role).id,
      },
    ])
    .returning({ id: schema.actor.id });
  await db.insert(schema.grant).values({
    organizationId,
    subjectKind: 'role',
    subjectId: assertDefined(role).id,
    resourceKind: 'organization',
    resourceId: organizationId,
    capabilities: ['view', 'contribute'],
  });
  return {
    userId: assertDefined(owner).id,
    otherUserId: assertDefined(other).id,
    actorId: assertDefined(ownerActor).id,
    otherActorId: assertDefined(otherActor).id,
    roleId: assertDefined(role).id,
  };
}

/** Seed the workspace an assignment test needs. */
export async function seedAssignmentWorkspace(schema: typeof DbModule): Promise<AssignmentSeed> {
  const db = schema.db;
  const suffix = Math.random().toString(36).slice(2, 10);
  const org = one(
    await db
      .insert(schema.organization)
      .values({
        name: `Assignment ${suffix}`,
        slug: `assignment-${suffix}`,
        lifecycleState: 'active',
      })
      .returning({ id: schema.organization.id }),
  );
  const statusId = await seedStatuses(db, schema, org.id);
  const members = await seedMembers(schema, org.id, suffix);
  const [team] = await db
    .insert(schema.team)
    .values({ organizationId: org.id, name: 'Core', key: `A${suffix.slice(0, 4)}` })
    .returning({ id: schema.team.id });
  const [project] = await db
    .insert(schema.project)
    .values({
      organizationId: org.id,
      name: 'Launch',
      status: 'active',
      statusId: statusId('project', 'active'),
      teamId: assertDefined(team).id,
      leadId: members.actorId,
      createdBy: members.actorId,
    })
    .returning({ id: schema.project.id });
  const [task] = await db
    .insert(schema.task)
    .values({
      organizationId: org.id,
      teamId: assertDefined(team).id,
      projectId: assertDefined(project).id,
      title: 'Ship it',
      state: 'todo',
      statusId: statusId('task', 'todo'),
      assigneeId: members.actorId,
      createdBy: members.actorId,
    })
    .returning({ id: schema.task.id });
  return {
    ...members,
    orgId: org.id,
    teamId: assertDefined(team).id,
    projectId: assertDefined(project).id,
    taskId: assertDefined(task).id,
  };
}

/** The fields assignment tests read back. */
export interface CreatedAssignment {
  readonly id: string;
  readonly activeSessionId: string;
  readonly status: string;
}

/** Create one assignment through the owner's own route. */
export async function createAssignment(
  personalAthena: typeof personalAthenaRouter,
  seedData: AssignmentSeed,
  entityType: 'project' | 'task' = 'task',
): Promise<CreatedAssignment> {
  const app = appWithSession(personalAthena, fakeSession(seedData.userId));
  const response = await app.request('/assignments', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      organizationId: seedData.orgId,
      entityType,
      entityId: entityType === 'task' ? seedData.taskId : seedData.projectId,
      objective: 'Keep this moving and report meaningful changes.',
    }),
  });
  expect(response.status).toBe(201);
  return (await response.json()) as CreatedAssignment;
}
