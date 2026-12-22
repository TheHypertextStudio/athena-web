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
  options: AddTaskOptions = { labeled: false },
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

/** Attach an organization label, `lattice` unless named, to a task, creating the label once. */
async function labelLattice(
  fixture: LatticeFixture,
  taskId: string,
  name = 'lattice',
): Promise<void> {
  const existing = await db
    .select({ id: schema.label.id })
    .from(schema.label)
    .where(
      and(eq(schema.label.organizationId, fixture.organization.id), eq(schema.label.name, name)),
    );
  const label =
    existing[0] ??
    one(
      await db
        .insert(schema.label)
        .values({ organizationId: fixture.organization.id, name, color: '#3366ff' })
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

/** Settle the machine's running work as `status`, the way the relay sweep does. */
async function settleRunning(fixture: LatticeFixture, status: 'failed' | 'canceled', at: Date) {
  const settled = await db
    .update(schema.agentDelegation)
    .set({
      status,
      failureCode: status === 'failed' ? 'execution_failed' : null,
      replyKeyCiphertext: null,
      settledAt: at,
    })
    .where(
      and(
        eq(schema.agentDelegation.connectionId, fixture.connection.id),
        inArray(schema.agentDelegation.status, ['prepared', 'submitted']),
      ),
    )
    .returning({ sessionId: schema.agentDelegation.sessionId });
  await db
    .update(schema.agentSession)
    .set({ status, endedAt: at })
    .where(
      inArray(
        schema.agentSession.id,
        settled.map((row) => row.sessionId),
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

  it('takes work any agent could take once no labeled task is waiting', async () => {
    const fixture = await seed();
    const ready = await addTask(fixture, 'Summarize the survey', {
      labeled: false,
      priority: 'urgent',
    });
    await labelLattice(fixture, ready.id, 'agent-ready');
    const labeled = await addTask(fixture, 'Transcribe the call', { labeled: true });

    await route();
    expect(await assignmentsOn(fixture, [ready.id, labeled.id])).toMatchObject([
      { entityId: labeled.id },
    ]);

    await settleRunning(fixture, 'canceled', new Date());
    const freed = await route();

    expect(machineOf(freed, fixture)).toMatchObject({ running: 1, queued: 0 });
    expect(await assignmentsOn(fixture, [ready.id])).toHaveLength(1);
  });

  it('takes only labeled work when its owner turned the rest off', async () => {
    const fixture = await seed();
    const ready = await addTask(fixture, 'Summarize the survey');
    await labelLattice(fixture, ready.id, 'agent-ready');
    await db
      .update(schema.latticeConnection)
      .set({ readyWork: false })
      .where(eq(schema.latticeConnection.id, fixture.connection.id));

    expect(machineOf(await route(), fixture)).toMatchObject({ running: 0 });
    expect(await assignmentsOn(fixture, [ready.id])).toHaveLength(0);
  });

  it('leaves a task alone while another task blocks it', async () => {
    const fixture = await seed();
    const blocking = await addTask(fixture, 'Get the recording');
    const blocked = await addTask(fixture, 'Transcribe the recording', { labeled: true });
    await db.insert(schema.taskDependency).values({
      organizationId: fixture.organization.id,
      blockingTaskId: blocking.id,
      blockedTaskId: blocked.id,
    });

    expect(machineOf(await route(), fixture)).toMatchObject({ running: 0, queued: 0 });

    await db
      .update(schema.task)
      .set({ completedAt: new Date() })
      .where(eq(schema.task.id, blocking.id));
    expect(machineOf(await route(), fixture)).toMatchObject({ running: 1, queued: 0 });
  });

  it('rests for an hour after three failures in a row and says so in Working', async () => {
    const fixture = await seed();
    for (const title of ['One', 'Two', 'Three', 'Four']) {
      await addTask(fixture, title, { labeled: true });
    }
    const hourAgo = new Date(Date.now() - 61 * 60_000);
    for (const at of [hourAgo, hourAgo, new Date()]) {
      await route();
      await settleRunning(fixture, 'failed', at);
    }

    expect(machineOf(await route(), fixture)).toMatchObject({ running: 0, queued: 1 });
    const { buildHubWorking } = await import('../../src/routes/hub-working');
    const resting = await buildHubWorking(fixture.owner.id, 10);
    expect(resting.latticeRestsUntil).not.toBeNull();

    await db
      .update(schema.agentDelegation)
      .set({ settledAt: hourAgo })
      .where(eq(schema.agentDelegation.connectionId, fixture.connection.id));
    expect(machineOf(await route(), fixture)).toMatchObject({ running: 1, queued: 0 });
    const working = await buildHubWorking(fixture.owner.id, 10);
    expect(working.latticeRestsUntil).toBeNull();
  });

  it('gives nothing to a connection whose owner has to sign in again', async () => {
    const fixture = await seed();
    const waiting = await addTask(fixture, 'Waits for the sign-in', { labeled: true });
    await db
      .update(schema.latticeConnection)
      .set({ status: 'error', lastFailureReason: 'authorization_expired' })
      .where(eq(schema.latticeConnection.id, fixture.connection.id));
    await route();
    expect(await assignmentsOn(fixture, [waiting.id])).toHaveLength(0);

    await db
      .update(schema.latticeConnection)
      .set({ status: 'connected', lastFailureReason: null })
      .where(eq(schema.latticeConnection.id, fixture.connection.id));
    await route();
    expect(await assignmentsOn(fixture, [waiting.id])).toHaveLength(1);
  });

  it('offers a task to other agents again after its run on the machine failed', async () => {
    const fixture = await seed();
    const ready = await addTask(fixture, 'Summarize the survey');
    await labelLattice(fixture, ready.id, 'agent-ready');
    const { nextWork } = await import('../../src/services/work-queue');
    const claimant = {
      organizationId: fixture.organization.id,
      actorId: fixture.ownerActor.id,
      isAgent: false,
      clientId: null,
      clientName: null,
      sessionKey: null,
    };
    await route();
    expect((await nextWork({ claimant })).work).toBeNull();

    await settleRunning(fixture, 'failed', new Date());

    expect(machineOf(await route(), fixture)).toMatchObject({ running: 0 });
    expect((await nextWork({ claimant })).work?.taskId).toBe(ready.id);
  });
});
