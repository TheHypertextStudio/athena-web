import { and, eq, inArray } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

import type * as DbModule from '@docket/db';
import { getDb, one } from '../support/routes-harness';
import { dependencies, seed, type LatticeFixture } from '../support/lattice-delegation-fixtures';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

/** Whether a seeded task carries the `lattice` label, and its priority. */
interface AddTaskOptions {
  labeled: boolean;
  priority?: 'urgent' | 'high' | 'medium' | 'low';
}

/** Add a task beside the fixture's target, optionally labeled `lattice`. */
async function addTask(
  fixture: LatticeFixture,
  title: string,
  options: AddTaskOptions,
): Promise<{ id: string }> {
  const target = one(
    await db.select().from(schema.task).where(eq(schema.task.id, fixture.targetTask.id)),
  );
  const created = one(
    await db
      .insert(schema.task)
      .values({
        organizationId: target.organizationId,
        teamId: target.teamId,
        projectId: target.projectId,
        title,
        state: 'todo',
        statusId: target.statusId,
        assigneeId: fixture.ownerActor.id,
        createdBy: fixture.ownerActor.id,
        ...(options.priority ? { priority: options.priority } : {}),
      })
      .returning({ id: schema.task.id }),
  );
  if (options.labeled) await labelLattice(fixture, created.id);
  return created;
}

/** Attach the organization's `lattice` label to a task, creating the label once. */
async function labelLattice(fixture: LatticeFixture, taskId: string): Promise<void> {
  const existing = await db
    .select({ id: schema.label.id })
    .from(schema.label)
    .where(
      and(
        eq(schema.label.organizationId, fixture.organization.id),
        eq(schema.label.name, 'lattice'),
      ),
    );
  const label =
    existing[0] ??
    one(
      await db
        .insert(schema.label)
        .values({ organizationId: fixture.organization.id, name: 'lattice', color: '#3366ff' })
        .returning({ id: schema.label.id }),
    );
  await db
    .insert(schema.taskLabel)
    .values({ taskId, labelId: label.id, organizationId: fixture.organization.id });
}

/** The owner's assignments on the given tasks. */
async function assignmentsOn(fixture: LatticeFixture, taskIds: readonly string[]) {
  return db
    .select()
    .from(schema.athenaAssignment)
    .where(
      and(
        eq(schema.athenaAssignment.ownerUserId, fixture.owner.id),
        inArray(schema.athenaAssignment.entityId, [...taskIds]),
      ),
    );
}

async function route(deps = dependencies()) {
  const { routeLatticeWork } = await import('../../src/agent/lattice-routing');
  return routeLatticeWork({ deps });
}

function machineOf(
  result: Awaited<ReturnType<typeof route>>,
  fixture: LatticeFixture,
): { running: number; queued: number } | undefined {
  return result.machines.find((machine) => machine.connectionId === fixture.connection.id);
}

describe('Lattice routing', () => {
  it('routes the best labeled task to the owner machine and queues the rest', async () => {
    const fixture = await seed();
    const later = await addTask(fixture, 'Tidy the changelog', { labeled: true, priority: 'low' });
    const first = await addTask(fixture, 'Fix the flaky sync test', {
      labeled: true,
      priority: 'urgent',
    });

    const result = await route();

    expect(machineOf(result, fixture)).toMatchObject({ running: 1, queued: 1 });
    const assignments = await assignmentsOn(fixture, [first.id, later.id]);
    expect(assignments.map((row) => row.entityId)).toEqual([first.id]);
    expect(assignments[0]?.objective).toContain('Fix the flaky sync test');
    const delegations = await db
      .select()
      .from(schema.agentDelegation)
      .where(eq(schema.agentDelegation.connectionId, fixture.connection.id));
    expect(delegations).toHaveLength(1);
    expect(['prepared', 'submitted']).toContain(delegations[0]?.status);
  });

  it('shows routed work with its machine and the queue depth in Working now', async () => {
    const fixture = await seed();
    const first = await addTask(fixture, 'Draft the release notes', { labeled: true });
    await addTask(fixture, 'Answer the vendor', { labeled: true });
    await route();

    const { buildHubWorking } = await import('../../src/routes/hub-working');
    const working = await buildHubWorking(fixture.owner.id, 10);

    expect(working.latticeQueued).toBe(1);
    const card = working.items.find((item) => item.task?.id === first.id);
    expect(card?.lattice?.machineName).toBe('Mac Studio');
    expect(['prepared', 'submitted']).toContain(card?.lattice?.state);
  });

  it('waits for a free slot, then routes the next task', async () => {
    const fixture = await seed();
    const first = await addTask(fixture, 'Write the migration', {
      labeled: true,
      priority: 'high',
    });
    const second = await addTask(fixture, 'Review the docs', { labeled: true });
    await route();

    const busy = await route();
    expect(machineOf(busy, fixture)).toMatchObject({ running: 1, queued: 1 });
    expect(await assignmentsOn(fixture, [second.id])).toHaveLength(0);

    await db
      .update(schema.agentDelegation)
      .set({ status: 'canceled', replyKeyCiphertext: null, settledAt: new Date() })
      .where(eq(schema.agentDelegation.connectionId, fixture.connection.id));
    const freed = await route();

    expect(machineOf(freed, fixture)).toMatchObject({ running: 1, queued: 0 });
    const routed = await assignmentsOn(fixture, [first.id, second.id]);
    expect(routed.map((row) => row.entityId).sort()).toEqual([first.id, second.id].sort());
  });

  it('leaves unlabeled, already assigned, claimed and finished tasks alone', async () => {
    const fixture = await seed();
    // The fixture's target already has an assignment: a person decided what happens to it.
    await labelLattice(fixture, fixture.targetTask.id);
    const unlabeled = await addTask(fixture, 'Plain task', { labeled: false });
    const claimed = await addTask(fixture, 'Claimed by an agent', { labeled: true });
    await db.insert(schema.workClaim).values({
      organizationId: fixture.organization.id,
      taskId: claimed.id,
      claimantActorId: fixture.ownerActor.id,
    });
    const finished = await addTask(fixture, 'Already done', { labeled: true });
    await db
      .update(schema.task)
      .set({ completedAt: new Date() })
      .where(eq(schema.task.id, finished.id));

    const result = await route();

    expect(machineOf(result, fixture)).toMatchObject({ running: 0, queued: 0 });
    const assignments = await assignmentsOn(fixture, [
      fixture.targetTask.id,
      unlabeled.id,
      claimed.id,
      finished.id,
    ]);
    expect(assignments.map((row) => row.id)).toEqual([fixture.assignment.id]);
  });
});
