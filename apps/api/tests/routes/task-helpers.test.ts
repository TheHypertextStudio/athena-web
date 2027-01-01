/**
 * `@docket/api` — bulk task-view filter tests.
 *
 * @remarks
 * The list-time filter must preserve the same exact-target versus ancestor cascade
 * distinction as `canActor('view', …)`. These use the migrated database rather than
 * stubbing grant rows, because the column projection is the boundary this regression
 * protects.
 */
import { describe, expect, it } from 'vitest';

import { and, eq } from 'drizzle-orm';

import type * as DbModule from '@docket/db';

import {
  buildTaskViewCondition,
  buildTaskViewFilter,
  toOut,
  type ViewableTaskParts,
} from '../../src/routes/task-helpers';
import { getDb, one, seedBaseOrg } from '../support/routes-harness';

interface PrivateTaskFixture {
  readonly schema: typeof DbModule;
  readonly orgId: string;
  readonly actorId: string;
  readonly teamId: string;
  readonly projectId: string;
  readonly programId: string;
  readonly task: ViewableTaskParts;
}

/** Seed one private task with every ancestor shape the bulk filter can traverse. */
async function seedPrivateTask(): Promise<PrivateTaskFixture> {
  const schema = await getDb();
  const { db } = schema;
  const base = await seedBaseOrg(db, schema);
  const programId = one(
    await db
      .insert(schema.program)
      .values({
        organizationId: base.orgId,
        name: 'Private program',
        statusId: base.statusId('program', 'active'),
      })
      .returning({ id: schema.program.id }),
  ).id;
  const projectId = one(
    await db
      .insert(schema.project)
      .values({
        organizationId: base.orgId,
        name: 'Private project',
        teamId: base.teamId,
        programId,
        createdBy: base.humanActorId,
        statusId: base.statusId('project', 'planned'),
      })
      .returning({ id: schema.project.id }),
  ).id;
  const task = one(
    await db
      .insert(schema.task)
      .values({
        organizationId: base.orgId,
        teamId: base.teamId,
        projectId,
        title: 'Private task',
        state: 'todo',
        statusId: base.statusId('task', 'todo'),
        visibility: 'private',
      })
      .returning({
        id: schema.task.id,
        teamId: schema.task.teamId,
        projectId: schema.task.projectId,
        programId: schema.task.programId,
        visibility: schema.task.visibility,
      }),
  );

  return {
    schema,
    orgId: base.orgId,
    actorId: base.humanActorId,
    teamId: base.teamId,
    projectId,
    programId,
    task,
  };
}

async function grantView(
  fixture: PrivateTaskFixture,
  resourceKind: 'organization' | 'team' | 'project' | 'program' | 'task',
  resourceId: string,
  cascades: boolean,
): Promise<void> {
  await fixture.schema.db.insert(fixture.schema.grant).values({
    organizationId: fixture.orgId,
    subjectKind: 'actor',
    subjectId: fixture.actorId,
    resourceKind,
    resourceId,
    capabilities: ['view'],
    effect: 'allow',
    cascades,
  });
}

/** Update the fixture's persisted task visibility and return its filter projection. */
async function setTaskVisibility(
  fixture: PrivateTaskFixture,
  visibility: 'public' | 'private',
): Promise<ViewableTaskParts> {
  return one(
    await fixture.schema.db
      .update(fixture.schema.task)
      .set({ visibility })
      .where(eq(fixture.schema.task.id, fixture.task.id))
      .returning({
        id: fixture.schema.task.id,
        teamId: fixture.schema.task.teamId,
        projectId: fixture.schema.task.projectId,
        programId: fixture.schema.task.programId,
        visibility: fixture.schema.task.visibility,
      }),
  );
}

/** Assign the fixture actor an in-org guest role. */
async function assignGuestRole(fixture: PrivateTaskFixture): Promise<void> {
  const guest = one(
    await fixture.schema.db
      .insert(fixture.schema.role)
      .values({
        organizationId: fixture.orgId,
        key: 'guest',
        name: 'Guest',
        defaultVisibility: 'public',
      })
      .returning({ id: fixture.schema.role.id }),
  );
  await fixture.schema.db
    .update(fixture.schema.actor)
    .set({ roleId: guest.id })
    .where(eq(fixture.schema.actor.id, fixture.actorId));
}

/** Turn the fixture's actor into a registered agent. */
async function makeAgent(fixture: PrivateTaskFixture): Promise<void> {
  await fixture.schema.db
    .update(fixture.schema.actor)
    .set({ kind: 'agent', userId: null })
    .where(eq(fixture.schema.actor.id, fixture.actorId));
}

describe('buildTaskViewFilter', () => {
  it('builds SQL conditions for each effective task-view scope', async () => {
    const fixture = await seedPrivateTask();
    await Promise.all([
      grantView(fixture, 'task', fixture.task.id, false),
      grantView(fixture, 'team', fixture.teamId, true),
      grantView(fixture, 'project', fixture.projectId, true),
      grantView(fixture, 'program', fixture.programId, true),
      grantView(fixture, 'organization', fixture.orgId, true),
    ]);
    await fixture.schema.db.insert(fixture.schema.grant).values([
      {
        organizationId: fixture.orgId,
        subjectKind: 'actor',
        subjectId: fixture.actorId,
        resourceKind: 'task',
        resourceId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
        capabilities: ['view'],
        effect: 'deny',
        cascades: false,
      },
      {
        organizationId: fixture.orgId,
        subjectKind: 'actor',
        subjectId: fixture.actorId,
        resourceKind: 'task',
        resourceId: '01ARZ3NDEKTSV4RRFFQ69G5FAW',
        capabilities: ['view'],
        effect: 'allow',
        cascades: false,
        expiresAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ]);

    expect(
      (await buildTaskViewCondition(fixture.orgId, fixture.actorId)).queryChunks,
    ).not.toHaveLength(0);

    const guestFixture = await seedPrivateTask();
    await assignGuestRole(guestFixture);
    expect(
      (await buildTaskViewCondition(guestFixture.orgId, guestFixture.actorId)).queryChunks,
    ).not.toHaveLength(0);
    expect(
      (await buildTaskViewCondition(guestFixture.orgId, '01ARZ3NDEKTSV4RRFFQ69G5FAV')).queryChunks,
    ).not.toHaveLength(0);
  });

  it('does not expose a private task through an allow grant with no capabilities', async () => {
    const fixture = await seedPrivateTask();
    await fixture.schema.db.insert(fixture.schema.grant).values({
      organizationId: fixture.orgId,
      subjectKind: 'actor',
      subjectId: fixture.actorId,
      resourceKind: 'task',
      resourceId: fixture.task.id,
      capabilities: [],
      effect: 'allow',
      cascades: false,
    });

    const canView = await buildTaskViewFilter(fixture.orgId, fixture.actorId);

    expect(canView(fixture.task)).toBe(false);
  });

  it('does not treat a role grant named after the actor as an actor grant', async () => {
    const fixture = await seedPrivateTask();
    await fixture.schema.db.insert(fixture.schema.grant).values({
      organizationId: fixture.orgId,
      subjectKind: 'role',
      subjectId: fixture.actorId,
      resourceKind: 'task',
      resourceId: fixture.task.id,
      capabilities: ['view'],
      effect: 'allow',
      cascades: false,
    });

    const canView = await buildTaskViewFilter(fixture.orgId, fixture.actorId);

    expect(canView(fixture.task)).toBe(false);
  });

  it('does not give an active guest the public-task baseline without a grant', async () => {
    const fixture = await seedPrivateTask();
    const publicTask = await setTaskVisibility(fixture, 'public');
    await assignGuestRole(fixture);

    const canView = await buildTaskViewFilter(fixture.orgId, fixture.actorId);

    expect(canView(publicTask)).toBe(false);
  });

  it('does not give a suspended actor the public-task baseline', async () => {
    const fixture = await seedPrivateTask();
    const publicTask = await setTaskVisibility(fixture, 'public');
    await fixture.schema.db
      .update(fixture.schema.actor)
      .set({ status: 'suspended' })
      .where(eq(fixture.schema.actor.id, fixture.actorId));

    const canView = await buildTaskViewFilter(fixture.orgId, fixture.actorId);

    expect(canView(publicTask)).toBe(false);
  });

  it('does not give an active but archived actor the public-task baseline', async () => {
    const fixture = await seedPrivateTask();
    const publicTask = await setTaskVisibility(fixture, 'public');
    await fixture.schema.db
      .update(fixture.schema.actor)
      .set({ archivedAt: new Date('2026-08-14T00:00:00.000Z') })
      .where(eq(fixture.schema.actor.id, fixture.actorId));

    const canView = await buildTaskViewFilter(fixture.orgId, fixture.actorId);

    expect(canView(publicTask)).toBe(false);
  });

  it('gives an active non-guest the public-task baseline', async () => {
    const fixture = await seedPrivateTask();
    const publicTask = await setTaskVisibility(fixture, 'public');

    const canView = await buildTaskViewFilter(fixture.orgId, fixture.actorId);

    expect(canView(publicTask)).toBe(true);
  });

  it('allows a direct non-cascading task grant', async () => {
    const fixture = await seedPrivateTask();
    await grantView(fixture, 'task', fixture.task.id, false);

    const canView = await buildTaskViewFilter(fixture.orgId, fixture.actorId);

    expect(canView(fixture.task)).toBe(true);
  });

  it.each([
    ['team', (fixture: PrivateTaskFixture) => fixture.teamId],
    ['project', (fixture: PrivateTaskFixture) => fixture.projectId],
    ['program', (fixture: PrivateTaskFixture) => fixture.programId],
    ['organization', (fixture: PrivateTaskFixture) => fixture.orgId],
  ] as const)('allows a cascading %s grant on a private descendant', async (kind, resourceId) => {
    const fixture = await seedPrivateTask();
    await grantView(fixture, kind, resourceId(fixture), true);

    const canView = await buildTaskViewFilter(fixture.orgId, fixture.actorId);

    expect(canView(fixture.task)).toBe(true);
  });

  it.each([
    ['team', (fixture: PrivateTaskFixture) => fixture.teamId],
    ['project', (fixture: PrivateTaskFixture) => fixture.projectId],
    ['program', (fixture: PrivateTaskFixture) => fixture.programId],
    ['organization', (fixture: PrivateTaskFixture) => fixture.orgId],
  ] as const)(
    'rejects a non-cascading %s grant on a private descendant',
    async (kind, resourceId) => {
      const fixture = await seedPrivateTask();
      await grantView(fixture, kind, resourceId(fixture), false);

      const canView = await buildTaskViewFilter(fixture.orgId, fixture.actorId);

      expect(canView(fixture.task)).toBe(false);
    },
  );

  it.each([
    ['organization', (fixture: PrivateTaskFixture) => fixture.orgId],
    ['project', (fixture: PrivateTaskFixture) => fixture.projectId],
  ] as const)(
    'lets a registered agent see a private task through a cascading %s grant',
    async (kind, resourceId) => {
      const fixture = await seedPrivateTask();
      await makeAgent(fixture);
      await grantView(fixture, kind, resourceId(fixture), true);

      const canView = await buildTaskViewFilter(fixture.orgId, fixture.actorId);

      expect(canView(fixture.task)).toBe(true);
    },
  );

  it('keeps a private task from a registered agent without a grant', async () => {
    const fixture = await seedPrivateTask();
    await makeAgent(fixture);

    const canView = await buildTaskViewFilter(fixture.orgId, fixture.actorId);

    expect(canView(fixture.task)).toBe(false);
  });

  it('keeps a public task from a registered agent without a grant', async () => {
    const fixture = await seedPrivateTask();
    const publicTask = await setTaskVisibility(fixture, 'public');
    await makeAgent(fixture);

    const canView = await buildTaskViewFilter(fixture.orgId, fixture.actorId);

    expect(canView(publicTask)).toBe(false);
  });

  it.each([
    ['suspended', { status: 'suspended' as const }],
    ['archived', { archivedAt: new Date('2026-09-01T00:00:00.000Z') }],
  ] as const)('shows nothing to a %s agent, even with a workspace grant', async (_, change) => {
    const fixture = await seedPrivateTask();
    await makeAgent(fixture);
    await grantView(fixture, 'organization', fixture.orgId, true);
    await fixture.schema.db
      .update(fixture.schema.actor)
      .set(change)
      .where(eq(fixture.schema.actor.id, fixture.actorId));

    const canView = await buildTaskViewFilter(fixture.orgId, fixture.actorId);

    expect(canView(fixture.task)).toBe(false);
  });
});

describe('buildTaskViewCondition for a registered agent', () => {
  /** Return the fixture task ids the agent's SQL predicate admits. */
  async function visibleIds(fixture: PrivateTaskFixture): Promise<string[]> {
    const condition = await buildTaskViewCondition(fixture.orgId, fixture.actorId);
    const rows = await fixture.schema.db
      .select({ id: fixture.schema.task.id })
      .from(fixture.schema.task)
      .where(and(eq(fixture.schema.task.id, fixture.task.id), condition));
    return rows.map((row) => row.id);
  }

  it('admits a private task under the agent project grant', async () => {
    const fixture = await seedPrivateTask();
    await makeAgent(fixture);
    await grantView(fixture, 'project', fixture.projectId, true);

    expect(await visibleIds(fixture)).toEqual([fixture.task.id]);
  });

  it('admits no public task without a grant', async () => {
    const fixture = await seedPrivateTask();
    await setTaskVisibility(fixture, 'public');
    await makeAgent(fixture);

    expect(await visibleIds(fixture)).toEqual([]);
  });
});

describe('toOut', () => {
  it('returns the stored summary, so a written one can be read back', async () => {
    const schema = await getDb();
    const { db } = schema;
    const base = await seedBaseOrg(db, schema);
    const row = one(
      await db
        .insert(schema.task)
        .values({
          organizationId: base.orgId,
          title: 'Renew the studio insurance policy',
          summary: 'Broker needs the signed schedule before the 1st.',
          teamId: base.teamId,
          state: 'todo',
          statusId: base.statusId('task', 'todo'),
        })
        .returning(),
    );

    // `TaskOut.summary` is optional, so omitting it here parsed cleanly and the field simply never
    // reached any client — a write-only column with a contract that advertised reads.
    expect(toOut(row, []).summary).toBe('Broker needs the signed schedule before the 1st.');
  });

  it('returns the point estimate, so a list can size its work without opening each task', async () => {
    const schema = await getDb();
    const { db } = schema;
    const base = await seedBaseOrg(db, schema);
    const row = one(
      await db
        .insert(schema.task)
        .values({
          organizationId: base.orgId,
          title: 'Draft the renewal letter',
          estimate: 5,
          teamId: base.teamId,
          state: 'todo',
          statusId: base.statusId('task', 'todo'),
        })
        .returning(),
    );

    expect(toOut(row, []).estimate).toBe(5);
    expect(toOut({ ...row, estimate: null }, []).estimate).toBeNull();
  });
});
