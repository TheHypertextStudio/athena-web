/**
 * What happens to work whose device is asleep or gone: it waits a few minutes for a sleeping one and
 * then stops with a reason, automatic routing holds the rest back, and its owner can send it to
 * another device.
 */
import { eq, inArray } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env['DATABASE_URL'] = 'pglite://memory://';
  process.env['APP_MODE'] = 'test';
  process.env['NODE_ENV'] = 'test';
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-test-secret-test-secret-0123456789';
  process.env['CRON_SECRET'] = 'test-cron-secret';
  process.env['SKIP_ENV_VALIDATION'] = '1';
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
  process.env['LATTICE_CLIENT_ID'] = 'client_docket_test';
  process.env['LATTICE_ACCOUNTS_ISSUER'] = 'https://auth.uselovelace.com';
  process.env['LATTICE_GATEWAY_URL'] = 'https://lattice.uselovelace.com';
});

const mocks = vi.hoisted(() => ({
  listLatticeDevices: vi.fn(),
  relay: { current: null as LatticeDelegationDependencies | null },
}));

vi.mock('@docket/integrations', async (importOriginal) => ({
  ...(await importOriginal<typeof IntegrationsModule>()),
  listLatticeDevices: mocks.listLatticeDevices,
}));

// The network boundary only: each test decides which devices the relay reports.
vi.mock('../../src/agent/lattice-delegation-runtime', () => ({
  latticeDelegationDependencies: new Proxy({} as LatticeDelegationDependencies, {
    get: (_target, key) => Reflect.get(mocks.relay.current ?? {}, key) as unknown,
  }),
}));

import type * as DbModule from '@docket/db';
import type { AthenaSessionDetailOut } from '@docket/athena/agent-contract';
import type * as IntegrationsModule from '@docket/integrations';
import { LATTICE_SCOPES } from '@docket/integrations';

import type { LatticeDelegationDependencies } from '../../src/agent/lattice-delegations';
import type meAthenaRouter from '../../src/routes/me-athena';
import { dependencies, seed, type LatticeFixture } from '../support/lattice-delegation-fixtures';
import { latticeDevice } from '../support/lattice-device';
import { appWithSession, fakeSession, getDb, one } from '../support/routes-harness';

type Runtime = Awaited<ReturnType<LatticeDelegationDependencies['listRuntimes']>>[number];

const LAPTOP = 'lat_laptop';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let meAthena!: typeof meAthenaRouter;
let relay!: ReturnType<typeof dependencies>;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  meAthena = (await import('../../src/routes/me-athena')).default;
});

beforeEach(() => {
  relay = dependencies();
  mocks.relay.current = relay;
  mocks.listLatticeDevices.mockReset();
  mocks.listLatticeDevices.mockResolvedValue([
    latticeDevice({
      id: 'lat_mac_studio',
      accountId: 'acct_owner',
      name: 'Mac Studio',
      status: 'offline',
      ready: false,
    }),
    latticeDevice({ id: LAPTOP, accountId: 'acct_owner', name: 'MacBook Air' }),
  ]);
});

/** Make the relay report the saved device as given, beside a laptop that is awake. */
async function relayReports(fixture: LatticeFixture, saved: Partial<Runtime> | 'gone') {
  const studio = one(await dependencies().listRuntimes(fixture.connection));
  const laptop = { ...studio, latticeId: LAPTOP, displayName: 'MacBook Air' };
  vi.mocked(relay.listRuntimes).mockResolvedValue(
    saved === 'gone' ? [laptop] : [{ ...studio, ...saved }, laptop],
  );
}

/** Seed an owner with an approved grant, so device reads get as far as the gateway. */
async function seedOwner(): Promise<LatticeFixture> {
  const fixture = await seed();
  const { storeLatticeCredential } = await import('../../src/routes/lattice-connection');
  await storeLatticeCredential(fixture.connection.id, fixture.owner.id, {
    kind: 'lattice_oauth',
    accessToken: 'at_test',
    refreshToken: 'rt_test',
    expiresInSeconds: null,
    scope: LATTICE_SCOPES.join(' '),
    obtainedAt: new Date().toISOString(),
  });
  return fixture;
}

/** Hand the fixture's task to the saved device. */
async function startWork(fixture: LatticeFixture): Promise<string> {
  const { startAssignmentRun } = await import('../../src/agent/assignments');
  return startAssignmentRun(
    fixture.assignment,
    fixture.ownerActor.id,
    'Draft the release note.',
    `athena-assignment:${fixture.assignment.id}:initial`,
  );
}

function appFor(fixture: LatticeFixture) {
  return appWithSession(meAthena, fakeSession(fixture.owner.id));
}

async function detailOf(fixture: LatticeFixture, sessionId: string) {
  const response = await appFor(fixture).request(`/sessions/${sessionId}`);
  expect(response.status).toBe(200);
  return (await response.json()) as AthenaSessionDetailOut;
}

function resend(fixture: LatticeFixture, sessionId: string, deviceId: string) {
  return appFor(fixture).request(`/sessions/${sessionId}/resends`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ deviceId }),
  });
}

async function delegationFor(sessionId: string) {
  return one(
    await db
      .select()
      .from(schema.agentDelegation)
      .where(eq(schema.agentDelegation.sessionId, sessionId)),
  );
}

/** Run the scheduler as if this many minutes had passed since the work was given. */
async function sweepAfter(sessionId: string, minutes: number) {
  const { sweepLatticeDelegations } = await import('../../src/agent/lattice-delegations');
  const { createdAt } = await delegationFor(sessionId);
  return sweepLatticeDelegations(new Date(createdAt.getTime() + minutes * 60_000), relay, {
    pollingEnabled: true,
    submissionsEnabled: true,
  });
}

describe('work whose device cannot do it', () => {
  it.each([
    ['missing', 'gone', 'runtime_not_found'],
    ['unavailable', { workKeys: [] }, 'runtime_key_expired'],
  ] as const)('stops at once and says the device is %s', async (reason, saved, code) => {
    const fixture = await seedOwner();
    await relayReports(fixture, saved);

    const sessionId = await startWork(fixture);

    expect(relay.submitWork).not.toHaveBeenCalled();
    expect(await delegationFor(sessionId)).toMatchObject({ status: 'failed', failureCode: code });
    expect((await detailOf(fixture, sessionId)).deviceFailure).toEqual({
      reason,
      deviceName: 'Mac Studio',
      waiting: false,
      canResend: true,
    });
  });

  it('says nothing about the device when the work itself failed on it', async () => {
    const fixture = await seedOwner();
    await relayReports(fixture, {});
    const sessionId = await startWork(fixture);
    expect((await detailOf(fixture, sessionId)).deviceFailure).toBeUndefined();

    await db
      .update(schema.agentDelegation)
      .set({
        status: 'failed',
        failureCode: 'execution_failed',
        replyKeyCiphertext: null,
        settledAt: new Date(),
      })
      .where(eq(schema.agentDelegation.sessionId, sessionId));
    await db
      .update(schema.agentSession)
      .set({ status: 'failed' })
      .where(eq(schema.agentSession.id, sessionId));

    expect((await detailOf(fixture, sessionId)).deviceFailure).toBeUndefined();
    expect((await resend(fixture, sessionId, LAPTOP)).status).toBe(409);
  });
});

describe('work whose device is asleep', () => {
  // A device that has slept long enough has also let its key lapse; sleeping is the cause.
  const ASLEEP = { reachability: 'unreachable', workKeys: [] } as const;

  it('waits, names the device, and starts by itself when the device is back', async () => {
    const fixture = await seedOwner();
    await relayReports(fixture, ASLEEP);
    const sessionId = await startWork(fixture);

    const waiting = await detailOf(fixture, sessionId);
    expect(waiting.status).toBe('pending');
    expect(waiting.deviceFailure).toEqual({
      reason: 'offline',
      deviceName: 'Mac Studio',
      waiting: true,
      canResend: true,
    });
    await sweepAfter(sessionId, 4);
    expect(await delegationFor(sessionId)).toMatchObject({ status: 'prepared' });

    await relayReports(fixture, {});
    await sweepAfter(sessionId, 5);

    expect(await delegationFor(sessionId)).toMatchObject({ status: 'submitted' });
    expect((await detailOf(fixture, sessionId)).deviceFailure).toBeUndefined();
    expect(relay.submitted).toHaveLength(1);
  });

  it('stops once five minutes have passed', async () => {
    const fixture = await seedOwner();
    await relayReports(fixture, ASLEEP);
    const sessionId = await startWork(fixture);

    await sweepAfter(sessionId, 5);

    expect(await delegationFor(sessionId)).toMatchObject({
      status: 'failed',
      failureCode: 'device_offline',
    });
    expect((await detailOf(fixture, sessionId)).deviceFailure).toEqual({
      reason: 'offline',
      deviceName: 'Mac Studio',
      waiting: false,
      canResend: true,
    });
    expect(relay.submitted).toHaveLength(0);
  });

  it('moves to another device while waiting and never also starts on the first one', async () => {
    const fixture = await seedOwner();
    await relayReports(fixture, ASLEEP);
    const first = await startWork(fixture);

    const response = await resend(fixture, first, LAPTOP);

    expect(response.status).toBe(201);
    const sent = (await response.json()) as AthenaSessionDetailOut;
    expect(await delegationFor(sent.id)).toMatchObject({ status: 'submitted', runtimeId: LAPTOP });
    expect(await delegationFor(first)).toMatchObject({ status: 'canceled' });
    await relayReports(fixture, {});
    await sweepAfter(first, 4);
    expect(relay.submitted).toHaveLength(1);
    expect((await resend(fixture, first, LAPTOP)).status).toBe(409);
  });
});

describe('sending stopped work to another device', () => {
  it('saves the chosen device and gives it the original instruction', async () => {
    const fixture = await seedOwner();
    await relayReports(fixture, 'gone');
    const stopped = await startWork(fixture);

    const response = await resend(fixture, stopped, LAPTOP);

    expect(response.status).toBe(201);
    const sent = (await response.json()) as AthenaSessionDetailOut;
    expect(response.headers.get('location')?.endsWith(`/v1/me/athena/sessions/${sent.id}`)).toBe(
      true,
    );
    expect(sent.id).not.toBe(stopped);
    expect(sent.objective).toBe('Draft the release note.');
    expect(await delegationFor(sent.id)).toMatchObject({
      status: 'submitted',
      runtimeId: LAPTOP,
      assignmentId: fixture.assignment.id,
    });
    expect(relay.submitted).toHaveLength(1);
    const connection = one(
      await db
        .select()
        .from(schema.latticeConnection)
        .where(eq(schema.latticeConnection.id, fixture.connection.id)),
    );
    expect(connection).toMatchObject({ deviceId: LAPTOP, deviceName: 'MacBook Air' });
    // The stopped run keeps its reason and can no longer be sent.
    expect((await detailOf(fixture, stopped)).deviceFailure).toEqual({
      reason: 'missing',
      deviceName: 'Mac Studio',
      waiting: false,
      canResend: false,
    });
    expect((await resend(fixture, stopped, LAPTOP)).status).toBe(409);
    expect(relay.submitted).toHaveLength(1);
  });

  it.each([
    ['asleep', 'lat_mac_studio'],
    ['not on the account', 'lat_unknown'],
  ])('refuses a device that is %s and leaves the work ready to send', async (_label, deviceId) => {
    const fixture = await seedOwner();
    await relayReports(fixture, { reachability: 'unreachable' });
    const stopped = await startWork(fixture);

    const response = await resend(fixture, stopped, deviceId);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'lattice_unavailable' });
    expect((await detailOf(fixture, stopped)).deviceFailure?.canResend).toBe(true);
    expect(relay.submitted).toHaveLength(0);
  });

  it('hides another person’s stopped work', async () => {
    const fixture = await seedOwner();
    await relayReports(fixture, 'gone');
    const stopped = await startWork(fixture);
    const stranger = await seedOwner();

    expect((await resend(stranger, stopped, LAPTOP)).status).toBe(404);
  });

  it('refuses once the owner can no longer reach the task', async () => {
    const fixture = await seedOwner();
    await relayReports(fixture, 'gone');
    const stopped = await startWork(fixture);
    await db
      .update(schema.actor)
      .set({ status: 'suspended' })
      .where(eq(schema.actor.id, fixture.ownerActor.id));

    expect((await resend(fixture, stopped, LAPTOP)).status).toBe(404);
    expect(relay.submitted).toHaveLength(0);
  });
});

describe('automatic routing while the device is out', () => {
  /** Add open tasks labeled `lattice` beside the fixture's own. */
  async function addLabeledTasks(fixture: LatticeFixture, titles: readonly string[]) {
    const target = one(
      await db.select().from(schema.task).where(eq(schema.task.id, fixture.targetTask.id)),
    );
    const label = one(
      await db
        .insert(schema.label)
        .values({ organizationId: fixture.organization.id, name: 'lattice', color: '#3366ff' })
        .returning({ id: schema.label.id }),
    );
    const tasks = await db
      .insert(schema.task)
      .values(
        titles.map((title) => ({
          organizationId: target.organizationId,
          teamId: target.teamId,
          projectId: target.projectId,
          title,
          state: 'todo' as const,
          statusId: target.statusId,
          assigneeId: fixture.ownerActor.id,
          createdBy: fixture.ownerActor.id,
        })),
      )
      .returning({ id: schema.task.id });
    await db.insert(schema.taskLabel).values(
      tasks.map((row) => ({
        taskId: row.id,
        labelId: label.id,
        organizationId: fixture.organization.id,
      })),
    );
    return tasks.map((row) => row.id);
  }

  async function routedCount(taskIds: readonly string[]): Promise<number> {
    const rows = await db
      .select({ id: schema.athenaAssignment.id })
      .from(schema.athenaAssignment)
      .where(inArray(schema.athenaAssignment.entityId, [...taskIds]));
    return rows.length;
  }

  it('starts one task to tell the owner, holds the rest, and carries on once a device is back', async () => {
    const fixture = await seedOwner();
    const taskIds = await addLabeledTasks(fixture, ['One', 'Two', 'Three']);
    const { routeLatticeWork } = await import('../../src/agent/lattice-routing');
    await relayReports(fixture, { reachability: 'unreachable' });

    // A second free slot, so that only the device being out can hold the rest back.
    await routeLatticeWork({ concurrency: 2 });
    await routeLatticeWork({ concurrency: 2 });
    expect(await routedCount(taskIds)).toBe(1);

    const [first] = await db
      .select({ sessionId: schema.agentDelegation.sessionId })
      .from(schema.agentDelegation)
      .where(eq(schema.agentDelegation.connectionId, fixture.connection.id));
    await sweepAfter(first?.sessionId ?? '', 5);
    await routeLatticeWork({ concurrency: 2 });
    expect(await routedCount(taskIds)).toBe(1);

    await relayReports(fixture, {});
    await routeLatticeWork({ concurrency: 2 });
    expect(await routedCount(taskIds)).toBe(3);
    expect(relay.submitted).toHaveLength(2);
  });

  it('still sends work when the relay cannot say how the device is', async () => {
    const fixture = await seedOwner();
    const taskIds = await addLabeledTasks(fixture, ['One']);
    const { routeLatticeWork } = await import('../../src/agent/lattice-routing');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(relay.listRuntimes).mockRejectedValue(new Error('relay down'));

    await routeLatticeWork();

    expect(await routedCount(taskIds)).toBe(1);
  });
});
