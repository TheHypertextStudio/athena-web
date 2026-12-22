/**
 * `@docket/api` — Tasks held from the work queue in Working now (`GET /v1/hub/working`, `claims`).
 */
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import type { HubWorkingOut } from '../../src/contracts/hub-decisions';
import type hubRouter from '../../src/routes/hub';
import { CLAIM_IDLE_MS } from '../../src/services/work-queue';

import {
  appWithSession,
  fakeSession,
  getDb,
  one,
  seedBaseOrg,
  seedTask,
  seedUserWithHub,
} from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let hub!: typeof hubRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  hub = (await import('../../src/routes/hub')).default;
});

type Org = Awaited<ReturnType<typeof seedBaseOrg>>;

/** One claim for {@link claim}. */
interface ClaimSeed {
  readonly title: string;
  readonly claimantActorId: string;
  readonly idleMs: number;
  readonly clientName?: string;
  readonly released?: boolean;
  readonly visibility?: 'private';
}

const MINUTE_MS = 60_000;

/** A Task with one work-queue claim on it; returns the claim id. */
async function claim(org: Org, seed: ClaimSeed): Promise<string> {
  const task = await seedTask(db, schema, org.statusId, {
    organizationId: org.orgId,
    teamId: org.teamId,
    title: seed.title,
    state: 'in_progress',
    ...(seed.visibility === undefined ? {} : { visibility: seed.visibility }),
  });
  const lastActivityAt = new Date(Date.now() - seed.idleMs);
  const row = one(
    await db
      .insert(schema.workClaim)
      .values({
        organizationId: org.orgId,
        taskId: task.id,
        claimantActorId: seed.claimantActorId,
        clientName: seed.clientName ?? null,
        claimedAt: lastActivityAt,
        lastActivityAt,
        ...(seed.released ? { releasedAt: lastActivityAt, outcome: 'done' as const } : {}),
      })
      .returning({ id: schema.workClaim.id }),
  );
  return row.id;
}

/** An actor in the workspace: the caller's own membership, or an agent. */
async function seedActor(org: Org, displayName: string, userId?: string): Promise<string> {
  const values = { organizationId: org.orgId, displayName };
  if (userId === undefined) {
    const agent = one(
      await db
        .insert(schema.actor)
        .values({ ...values, kind: 'agent' })
        .returning({ id: schema.actor.id }),
    );
    return agent.id;
  }
  const role = one(
    await db
      .insert(schema.role)
      .values({
        organizationId: org.orgId,
        key: 'contributor-test',
        name: 'Contributor',
        capabilities: ['contribute'],
        defaultVisibility: 'public',
      })
      .returning({ id: schema.role.id }),
  );
  const member = one(
    await db
      .insert(schema.actor)
      .values({ ...values, kind: 'human', userId, roleId: role.id })
      .returning({ id: schema.actor.id }),
  );
  return member.id;
}

/** Read Working now as a user. */
async function working(userId: string, query = ''): Promise<HubWorkingOut> {
  const res = await appWithSession(hub, fakeSession(userId)).request(`/working${query}`);
  expect(res.status).toBe(200);
  return (await res.json()) as HubWorkingOut;
}

describe('GET /hub/working claims', () => {
  it('lists the Tasks agents hold in the caller’s workspaces, most recently active first', async () => {
    const userId = await seedUserWithHub(db, schema, 'Claims reader');
    const org = await seedBaseOrg(db, schema);
    const elsewhere = await seedBaseOrg(db, schema);
    await seedActor(org, 'Dee', userId);
    const builder = await seedActor(org, 'Builder');
    const older = await claim(org, {
      title: 'Draft the grant report',
      claimantActorId: builder,
      idleMs: 10 * MINUTE_MS,
    });
    const newer = await claim(org, {
      title: 'Fix the import',
      claimantActorId: builder,
      idleMs: MINUTE_MS,
      clientName: 'Claude Code',
    });
    await claim(org, {
      title: 'Handed back',
      claimantActorId: builder,
      idleMs: MINUTE_MS,
      released: true,
    });
    await claim(org, {
      title: 'Abandoned',
      claimantActorId: builder,
      idleMs: CLAIM_IDLE_MS + MINUTE_MS,
    });
    await claim(org, {
      title: 'Hidden from the caller',
      claimantActorId: builder,
      idleMs: MINUTE_MS,
      visibility: 'private',
    });
    await claim(elsewhere, {
      title: 'Another workspace',
      claimantActorId: await seedActor(elsewhere, 'Outsider'),
      idleMs: MINUTE_MS,
    });

    const out = await working(userId);

    expect(out.claims?.map((item) => item.claimId)).toEqual([newer, older]);
    expect(out.claims?.[0]).toMatchObject({
      organizationId: org.orgId,
      agent: { actorId: builder, name: 'Claude Code' },
      task: { title: 'Fix the import' },
    });
    expect(out.claims?.[1]?.agent.name).toBe('Builder');
    expect(out).toMatchObject({ items: [], total: 0 });
    expect((await working(userId, '?limit=1')).claims).toHaveLength(1);
  });
});
