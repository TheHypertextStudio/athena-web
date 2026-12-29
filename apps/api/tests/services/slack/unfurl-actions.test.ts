/**
 * `@docket/api` — Slack unfurl inline signed action verification and mutation tests.
 */
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';

import type * as UnfurlModule from '../../../src/services/slack/unfurl';
import {
  getDb,
  one,
  seedTask,
  seedTaskAccessOrg,
  seedUserWithHub,
} from '../../support/routes-harness';

vi.hoisted(() => {
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-test-secret-test-secret-0123456789';
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

const NOW_MS = Date.parse('2026-12-28T18:00:00.000Z');

type StatusLookup = Parameters<typeof seedTask>[2];

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let unfurl!: typeof UnfurlModule;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  unfurl = await import('../../../src/services/slack/unfurl');
});

interface SeededActionWorkspace {
  readonly orgId: string;
  readonly teamId: string;
  readonly statusId: StatusLookup;
  readonly doneStatusId: string;
  readonly humanActorId: string;
  readonly slackUserId: string;
  readonly slackTeamId: string;
}

async function seedActionWorkspace(): Promise<SeededActionWorkspace> {
  const base = await seedTaskAccessOrg(db, schema);
  const userId = await seedUserWithHub(db, schema, 'Action User');
  const slackTeamId = `T-${base.orgId.slice(-6)}`;
  const slackUserId = `U-${base.orgId.slice(-6)}`;

  await db.update(schema.actor).set({ userId }).where(eq(schema.actor.id, base.humanActorId));
  await db.insert(schema.account).values({
    accountId: slackUserId,
    providerId: 'slack',
    userId,
    accessToken: 'sealed-test-token',
    scope: 'users.profile:write',
  });
  const doneStatus = one(
    await db
      .select({ id: schema.workStatus.id })
      .from(schema.workStatus)
      .where(
        and(
          eq(schema.workStatus.organizationId, base.orgId),
          eq(schema.workStatus.entityType, 'task'),
          eq(schema.workStatus.key, 'done'),
        ),
      )
      .limit(1),
  );

  return {
    orgId: base.orgId,
    teamId: base.teamId,
    statusId: base.statusId,
    doneStatusId: doneStatus.id,
    humanActorId: base.humanActorId,
    slackUserId,
    slackTeamId,
  };
}

describe('handleUnfurlAction', () => {
  it('rejects tampered, expired, mismatched-channel, and unlinked-user tokens', async () => {
    const ws = await seedActionWorkspace();
    const taskRow = await seedTask(db, schema, ws.statusId, {
      organizationId: ws.orgId,
      teamId: ws.teamId,
      title: 'Action target',
      state: 'todo',
      visibility: 'public',
    });
    const token = unfurl.signUnfurlActionToken(
      {
        kind: 'assign_to_me',
        organizationId: ws.orgId,
        recordKind: 'task',
        recordId: taskRow.id,
        slackTeamId: ws.slackTeamId,
        channelId: 'C-1',
        messageTs: '1766944800.000500',
      },
      NOW_MS,
    );

    expect(
      await unfurl.handleUnfurlAction({
        token: `${token}tamper`,
        slackTeamId: ws.slackTeamId,
        slackUserId: ws.slackUserId,
        channelId: 'C-1',
        database: db,
        nowMs: NOW_MS,
      }),
    ).toMatchObject({ ok: false, error: 'invalid_token' });

    expect(
      await unfurl.handleUnfurlAction({
        token,
        slackTeamId: ws.slackTeamId,
        slackUserId: ws.slackUserId,
        channelId: 'C-1',
        database: db,
        nowMs: NOW_MS + 8 * 24 * 60 * 60_000,
      }),
    ).toMatchObject({ ok: false, error: 'invalid_token' });

    expect(
      await unfurl.handleUnfurlAction({
        token,
        slackTeamId: ws.slackTeamId,
        slackUserId: ws.slackUserId,
        channelId: 'C-OTHER',
        database: db,
        nowMs: NOW_MS,
      }),
    ).toMatchObject({ ok: false, error: 'invalid_token' });

    expect(
      await unfurl.handleUnfurlAction({
        token,
        slackTeamId: ws.slackTeamId,
        slackUserId: 'U-UNLINKED',
        channelId: 'C-1',
        database: db,
        nowMs: NOW_MS,
      }),
    ).toMatchObject({ ok: false, error: 'unlinked_user' });
  });

  it('enforces current Docket permissions before mutating', async () => {
    const ws = await seedActionWorkspace();
    const taskRow = await seedTask(db, schema, ws.statusId, {
      organizationId: ws.orgId,
      teamId: ws.teamId,
      title: 'Protected task',
      state: 'todo',
      visibility: 'public',
    });
    const token = unfurl.signUnfurlActionToken(
      {
        kind: 'assign_to_me',
        organizationId: ws.orgId,
        recordKind: 'task',
        recordId: taskRow.id,
        slackTeamId: ws.slackTeamId,
        channelId: 'C-1',
        messageTs: '1766944800.000600',
      },
      NOW_MS,
    );

    const denied = await unfurl.handleUnfurlAction({
      token,
      slackTeamId: ws.slackTeamId,
      slackUserId: ws.slackUserId,
      channelId: 'C-1',
      database: db,
      nowMs: NOW_MS,
    });
    expect(denied).toMatchObject({ ok: false, error: 'forbidden' });

    const [unchanged] = await db
      .select({ assigneeId: schema.task.assigneeId })
      .from(schema.task)
      .where(eq(schema.task.id, taskRow.id));
    expect(unchanged?.assigneeId).toBeNull();
  });

  it('executes assign_to_me, change_status, add_to_today, and start_timer when authorized', async () => {
    const ws = await seedActionWorkspace();
    await db
      .update(schema.grant)
      .set({ capabilities: ['view', 'contribute', 'assign'] })
      .where(
        and(
          eq(schema.grant.organizationId, ws.orgId),
          eq(schema.grant.subjectKind, 'actor'),
          eq(schema.grant.subjectId, ws.humanActorId),
          eq(schema.grant.resourceKind, 'organization'),
          eq(schema.grant.resourceId, ws.orgId),
        ),
      );
    const taskRow = await seedTask(db, schema, ws.statusId, {
      organizationId: ws.orgId,
      teamId: ws.teamId,
      title: 'Execute me',
      state: 'todo',
      visibility: 'public',
    });
    const sign = (kind: UnfurlModule.UnfurlActionKind): string =>
      unfurl.signUnfurlActionToken(
        {
          kind,
          organizationId: ws.orgId,
          recordKind: 'task',
          recordId: taskRow.id,
          slackTeamId: ws.slackTeamId,
          channelId: 'C-WORK',
          messageTs: '1766944800.000700',
        },
        NOW_MS,
      );

    expect(
      await unfurl.handleUnfurlAction({
        token: sign('assign_to_me'),
        slackTeamId: ws.slackTeamId,
        slackUserId: ws.slackUserId,
        channelId: 'C-WORK',
        database: db,
        nowMs: NOW_MS,
      }),
    ).toMatchObject({ ok: true, action: 'assign_to_me' });

    expect(
      await unfurl.handleUnfurlAction({
        token: sign('change_status'),
        slackTeamId: ws.slackTeamId,
        slackUserId: ws.slackUserId,
        channelId: 'C-WORK',
        selectedStatusKey: 'done',
        database: db,
        nowMs: NOW_MS,
      }),
    ).toMatchObject({ ok: true, action: 'change_status' });

    expect(
      await unfurl.handleUnfurlAction({
        token: sign('add_to_today'),
        slackTeamId: ws.slackTeamId,
        slackUserId: ws.slackUserId,
        channelId: 'C-WORK',
        database: db,
        nowMs: NOW_MS,
      }),
    ).toMatchObject({ ok: true, action: 'add_to_today' });

    const [afterTask] = await db.select().from(schema.task).where(eq(schema.task.id, taskRow.id));
    expect(afterTask?.assigneeId).toBe(ws.humanActorId);
    expect(afterTask?.state).toBe('done');
    expect(afterTask?.statusId).toBe(ws.doneStatusId);
    expect(afterTask?.completedAt).not.toBeNull();

    const planItems = await db
      .select()
      .from(schema.dailyPlanItem)
      .where(eq(schema.dailyPlanItem.refTaskId, taskRow.id));
    expect(planItems).toHaveLength(1);
    expect(planItems[0]?.date).toBe('2026-12-28');

    expect(
      await unfurl.handleUnfurlAction({
        token: sign('start_timer'),
        slackTeamId: ws.slackTeamId,
        slackUserId: ws.slackUserId,
        channelId: 'C-WORK',
        database: db,
        nowMs: NOW_MS,
      }),
    ).toMatchObject({ ok: true, action: 'start_timer' });

    const timers = await db
      .select()
      .from(schema.timeRecord)
      .where(eq(schema.timeRecord.taskId, taskRow.id));
    expect(timers).toHaveLength(1);
  });
});
