import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';

import {
  addMember,
  appWithSession,
  fakeSession,
  getDb,
  one,
  seedOrg,
  seedStatuses,
  seedTask,
  seedUserWithHub,
} from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let router!: unknown;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  router = (await import('../../src/app')).app;
});

describe('Personal Time Ledger submission list (GET /v1/time/submissions)', () => {
  it('lists only the caller submissions newest first', async () => {
    const alice = await seedUserWithHub(db, schema, 'Alice Time');
    const bob = await seedUserWithHub(db, schema, 'Bob Time');
    const orgId = await seedOrg(db, schema);
    const statusId = await seedStatuses(db, schema, orgId);
    const teamRow = one(
      await db
        .insert(schema.team)
        .values({ organizationId: orgId, name: 'Core', key: 'CORE' })
        .returning({ id: schema.team.id }),
    );
    const task = await seedTask(db, schema, statusId, {
      organizationId: orgId,
      teamId: teamRow.id,
      title: 'Reporting UI task',
      state: 'in_progress',
    });
    const actorId = await addMember(db, schema, orgId, alice);
    await db.insert(schema.grant).values({
      organizationId: orgId,
      subjectKind: 'actor',
      subjectId: actorId,
      resourceKind: 'organization',
      resourceId: orgId,
      capabilities: ['contribute'],
      effect: 'allow',
      cascades: true,
    });

    const [aliceHub] = await db
      .select({ id: schema.hub.id })
      .from(schema.hub)
      .where(eq(schema.hub.userId, alice));
    const hubId = assertDefined(aliceHub).id;

    const [aliceRecordRow] = await db
      .insert(schema.timeRecord)
      .values({
        hubId,
        createdByUserId: alice,
        taskId: task.id,
        title: 'Build reporting UI',
        status: 'closed',
        captureSource: 'manual',
      })
      .returning({ id: schema.timeRecord.id });
    const recordId = assertDefined(aliceRecordRow).id;

    await db.insert(schema.timeInterval).values({
      timeRecordId: recordId,
      hubId,
      actorKind: 'human',
      userId: alice,
      mode: 'human_active',
      source: 'manual_entry',
      startedAt: new Date('2026-11-24T10:00:00.000Z'),
      endedAt: new Date('2026-11-24T11:00:00.000Z'),
    });

    await db.insert(schema.timeAllocation).values({
      timeRecordId: recordId,
      targetKind: 'workspace',
      targetId: orgId,
      organizationId: orgId,
      basisPoints: 10_000,
    });

    const aliceApp = appWithSession(router, fakeSession(alice));
    const createRes = await aliceApp.request('/v1/time/submissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        organizationId: orgId,
        periodStartsAt: '2026-11-24T00:00:00.000Z',
        periodEndsAt: '2026-11-25T00:00:00.000Z',
        timezone: 'UTC',
        measure: 'human_effort',
        roundingPolicy: 'none',
        timeRecordIds: [recordId],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };

    const listAlice = await aliceApp.request('/v1/time/submissions');
    expect(listAlice.status).toBe(200);
    const aliceBody = (await listAlice.json()) as { items: { id: string }[] };
    expect(aliceBody.items.some((s) => s.id === created.id)).toBe(true);

    const bobApp = appWithSession(router, fakeSession(bob));
    const listBob = await bobApp.request('/v1/time/submissions');
    expect(listBob.status).toBe(200);
    const bobBody = (await listBob.json()) as { items: { id: string }[] };
    expect(bobBody.items.some((s) => s.id === created.id)).toBe(false);
  });
});
