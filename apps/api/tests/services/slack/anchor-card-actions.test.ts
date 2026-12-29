/**
 * `@docket/api` — signed control verification and live permission tests for Anchor Card actions.
 */
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient } from '@docket/integrations';

import {
  SLACK_OVERFLOW_VALUE_MAX_LENGTH,
  handleAnchorCardAction,
  postInitialAnchorCard,
  signAnchorCardControl,
  signCompactAnchorCardControl,
  type AnchorCardSnapshot,
  type StartAnchorCardTimerInput,
} from '../../../src/services/slack/anchor-cards';
import {
  getDb,
  one,
  seedTask,
  seedTaskAccessOrg,
  seedUserWithHub,
} from '../../support/routes-harness';

function makeSnapshot(taskId: string): AnchorCardSnapshot {
  return {
    taskId,
    taskKey: 'DKT-142',
    title: 'Finalize booth shipping manifest',
    stateLabel: 'In progress',
    stateCategory: 'started',
    assigneeName: 'Priya',
    targetDateLabel: 'Due Jan 8',
    openUrl: `https://docket.test/orgs/org_1/tasks/${taskId}`,
  };
}

interface SeededActionContext {
  readonly orgId: string;
  readonly taskId: string;
  readonly integrationId: string;
  readonly ownerActorId: string;
  readonly ownerUserId: string;
  readonly slackTeamId: string;
  readonly channelId: string;
}

describe('handleAnchorCardAction', () => {
  let schema!: typeof DbModule;
  let db!: typeof DbModule.db;

  beforeAll(async () => {
    schema = await getDb();
    db = schema.db;
  });

  async function seedContext(): Promise<SeededActionContext> {
    const { orgId, teamId, humanActorId, statusId } = await seedTaskAccessOrg(db, schema, 'manage');
    const ownerUserId = await seedUserWithHub(db, schema, 'Priya');
    await db
      .update(schema.actor)
      .set({ userId: ownerUserId })
      .where(eq(schema.actor.id, humanActorId));
    const createdTask = await seedTask(db, schema, statusId, {
      organizationId: orgId,
      teamId,
      title: 'Finalize booth shipping manifest',
      state: 'todo',
    });
    const intg = one(
      await db
        .insert(schema.integration)
        .values({
          organizationId: orgId,
          provider: 'slack',
          pattern: 'connector',
          roles: ['signal'],
          status: 'connected',
          createdBy: humanActorId,
        })
        .returning({ id: schema.integration.id }),
    );
    return {
      orgId,
      taskId: createdTask.id,
      integrationId: intg.id,
      ownerActorId: humanActorId,
      ownerUserId,
      slackTeamId: 'T-EVENTS',
      channelId: 'C-EVENTS',
    };
  }

  it('rejects invalid token and workspace mismatch before reading tasks', async () => {
    const invalid = await handleAnchorCardAction(
      {
        token: 'forged.token',
        actingUserId: 'user_1',
        slackTeamId: 'T-EVENTS',
      },
      { database: db },
    );
    expect(invalid).toMatchObject({ ok: false, reason: 'invalid_token' });

    const token = signAnchorCardControl({
      kind: 'assign_to_me',
      organizationId: 'org_1',
      taskId: 'task_1',
      teamId: 'T-ONE',
      channelId: 'C-ONE',
      sourceMessageTs: '1700000070.000100',
    });
    const mismatch = await handleAnchorCardAction(
      {
        token,
        actingUserId: 'user_1',
        slackTeamId: 'T-OTHER',
        slackChannelId: 'C-ONE',
      },
      { database: db },
    );
    expect(mismatch).toMatchObject({ ok: false, reason: 'workspace_mismatch' });
  });

  it('rejects users without workspace membership or required capability', async () => {
    const ctx = await seedContext();
    const outsiderUserId = await seedUserWithHub(db, schema, 'Outsider');
    const assignToken = signAnchorCardControl({
      kind: 'assign_to_me',
      organizationId: ctx.orgId,
      taskId: ctx.taskId,
      teamId: ctx.slackTeamId,
      channelId: ctx.channelId,
      sourceMessageTs: '1700000080.000100',
    });

    const outsiderResult = await handleAnchorCardAction(
      {
        token: assignToken,
        actingUserId: outsiderUserId,
        slackTeamId: ctx.slackTeamId,
        slackChannelId: ctx.channelId,
      },
      { database: db },
    );
    expect(outsiderResult).toMatchObject({ ok: false, reason: 'forbidden' });

    const viewerUserId = await seedUserWithHub(db, schema, 'Viewer');
    await db.insert(schema.actor).values({
      organizationId: ctx.orgId,
      kind: 'human',
      displayName: 'Viewer',
      status: 'active',
      userId: viewerUserId,
    });
    const viewerResult = await handleAnchorCardAction(
      {
        token: assignToken,
        actingUserId: viewerUserId,
        slackTeamId: ctx.slackTeamId,
        slackChannelId: ctx.channelId,
      },
      { database: db },
    );
    expect(viewerResult).toMatchObject({ ok: false, reason: 'forbidden' });
  });

  it('executes Assign to me, Change status, Add to Today, and Start timer for authorized actors', async () => {
    const ctx = await seedContext();
    const mock = new MockSlackClient();
    await postInitialAnchorCard(
      {
        organizationId: ctx.orgId,
        integrationId: ctx.integrationId,
        teamId: ctx.slackTeamId,
        channelId: ctx.channelId,
        sourceMessageTs: '1700000090.000100',
        broadcast: false,
        snapshot: makeSnapshot(ctx.taskId),
      },
      { slackClient: mock, database: db },
    );

    const common = {
      organizationId: ctx.orgId,
      taskId: ctx.taskId,
      teamId: ctx.slackTeamId,
      channelId: ctx.channelId,
      sourceMessageTs: '1700000090.000100',
    };

    const assignRes = await handleAnchorCardAction(
      {
        token: signAnchorCardControl({ ...common, kind: 'assign_to_me' }),
        actingUserId: ctx.ownerUserId,
        slackTeamId: ctx.slackTeamId,
        slackChannelId: ctx.channelId,
      },
      { database: db },
    );
    expect(assignRes).toMatchObject({ ok: true, action: 'assign_to_me' });

    const updatedTask = one(
      await db.select().from(schema.task).where(eq(schema.task.id, ctx.taskId)),
    );
    expect(updatedTask.assigneeId).toBe(ctx.ownerActorId);

    const needsStatus = await handleAnchorCardAction(
      {
        token: signAnchorCardControl({ ...common, kind: 'change_status' }),
        actingUserId: ctx.ownerUserId,
        slackTeamId: ctx.slackTeamId,
        slackChannelId: ctx.channelId,
      },
      { database: db },
    );
    expect(needsStatus).toMatchObject({ ok: false, reason: 'needs_status_selection' });

    const statusSet = await db
      .select({ key: schema.workStatus.key })
      .from(schema.workStatus)
      .where(
        and(
          eq(schema.workStatus.organizationId, ctx.orgId),
          eq(schema.workStatus.entityType, 'task'),
          eq(schema.workStatus.category, 'started'),
        ),
      )
      .limit(1);
    const targetState = statusSet[0]?.key ?? 'in_progress';

    const statusRes = await handleAnchorCardAction(
      {
        token: signAnchorCardControl({ ...common, kind: 'change_status', targetState }),
        actingUserId: ctx.ownerUserId,
        slackTeamId: ctx.slackTeamId,
        slackChannelId: ctx.channelId,
      },
      { database: db },
    );
    expect(statusRes).toMatchObject({ ok: true, action: 'change_status' });

    const todayRes = await handleAnchorCardAction(
      {
        token: signAnchorCardControl({ ...common, kind: 'add_to_today' }),
        actingUserId: ctx.ownerUserId,
        slackTeamId: ctx.slackTeamId,
        slackChannelId: ctx.channelId,
        todayDate: '2026-12-29',
      },
      { database: db },
    );
    expect(todayRes).toMatchObject({ ok: true, action: 'add_to_today' });

    const repeatToday = await handleAnchorCardAction(
      {
        token: signAnchorCardControl({ ...common, kind: 'add_to_today' }),
        actingUserId: ctx.ownerUserId,
        slackTeamId: ctx.slackTeamId,
        slackChannelId: ctx.channelId,
        todayDate: '2026-12-29',
      },
      { database: db },
    );
    expect(repeatToday).toMatchObject({ ok: true, message: 'Task is already in Today.' });

    const started: StartAnchorCardTimerInput[] = [];
    const timerRes = await handleAnchorCardAction(
      {
        token: signAnchorCardControl({ ...common, kind: 'start_timer' }),
        actingUserId: ctx.ownerUserId,
        slackTeamId: ctx.slackTeamId,
        slackChannelId: ctx.channelId,
      },
      {
        database: db,
        startTimer: async (payload) => {
          started.push(payload);
        },
      },
    );
    expect(timerRes).toMatchObject({ ok: true, action: 'start_timer' });
    expect(started).toEqual([
      {
        userId: ctx.ownerUserId,
        organizationId: ctx.orgId,
        taskId: ctx.taskId,
        title: 'Finalize booth shipping manifest',
      },
    ]);

    const planRows = await db
      .select()
      .from(schema.dailyPlanItem)
      .where(
        and(
          eq(schema.dailyPlanItem.refOrganizationId, ctx.orgId),
          eq(schema.dailyPlanItem.refTaskId, ctx.taskId),
        ),
      );
    expect(planRows).toHaveLength(1);
  });

  it('executes compact overflow tokens bound to the persisted Anchor Card message', async () => {
    const ctx = await seedContext();
    const compactChannelId = 'C-COMPACT';
    const mock = new MockSlackClient();
    const card = await postInitialAnchorCard(
      {
        organizationId: ctx.orgId,
        integrationId: ctx.integrationId,
        teamId: ctx.slackTeamId,
        channelId: compactChannelId,
        sourceMessageTs: '1700000120.000100',
        broadcast: false,
        snapshot: makeSnapshot(ctx.taskId),
      },
      { slackClient: mock, database: db },
    );

    const compactToken = signCompactAnchorCardControl({
      kind: 'assign_to_me',
      organizationId: ctx.orgId,
      taskId: ctx.taskId,
      teamId: ctx.slackTeamId,
      channelId: compactChannelId,
      sourceMessageTs: card.sourceMessageTs,
    });
    expect(compactToken.length).toBeLessThanOrEqual(SLACK_OVERFLOW_VALUE_MAX_LENGTH);

    const missingAnchorTs = await handleAnchorCardAction(
      {
        token: compactToken,
        actingUserId: ctx.ownerUserId,
        slackTeamId: ctx.slackTeamId,
        slackChannelId: compactChannelId,
      },
      { database: db },
    );
    expect(missingAnchorTs).toMatchObject({ ok: false, reason: 'invalid_token' });

    const wrongChannel = await handleAnchorCardAction(
      {
        token: compactToken,
        actingUserId: ctx.ownerUserId,
        slackTeamId: ctx.slackTeamId,
        slackChannelId: 'C-OTHER',
        anchorMessageTs: card.anchorMessageTs,
      },
      { database: db },
    );
    expect(wrongChannel).toMatchObject({ ok: false, reason: 'invalid_token' });

    const okResult = await handleAnchorCardAction(
      {
        token: compactToken,
        actingUserId: ctx.ownerUserId,
        slackTeamId: ctx.slackTeamId,
        slackChannelId: compactChannelId,
        anchorMessageTs: card.anchorMessageTs,
      },
      { database: db },
    );
    expect(okResult).toMatchObject({ ok: true, action: 'assign_to_me' });

    // Re-running assign_to_me when already assigned returns an idempotent message.
    const repeatAssign = await handleAnchorCardAction(
      {
        token: compactToken,
        actingUserId: ctx.ownerUserId,
        slackTeamId: ctx.slackTeamId,
        slackChannelId: compactChannelId,
        anchorMessageTs: card.anchorMessageTs,
      },
      { database: db },
    );
    expect(repeatAssign).toMatchObject({
      ok: true,
      action: 'assign_to_me',
      message: 'Task is already assigned to you.',
    });

    // Tampered compact token with matching anchorMessageTs is rejected.
    expect(
      await handleAnchorCardAction(
        {
          token: `${compactToken}x`,
          actingUserId: ctx.ownerUserId,
          slackTeamId: ctx.slackTeamId,
          slackChannelId: compactChannelId,
          anchorMessageTs: card.anchorMessageTs,
        },
        { database: db },
      ),
    ).toMatchObject({ ok: false, reason: 'invalid_token' });
  });

  it('handles missing tasks, invalid status, channel mismatch, and viewer restrictions', async () => {
    const ctx = await seedContext();
    const viewerUserId = await seedUserWithHub(db, schema, 'Viewer2');
    const viewerActor = one(
      await db
        .insert(schema.actor)
        .values({
          organizationId: ctx.orgId,
          kind: 'human',
          displayName: 'Viewer2',
          status: 'active',
          userId: viewerUserId,
        })
        .returning({ id: schema.actor.id }),
    );
    const taskRow = one(
      await db
        .select({ teamId: schema.task.teamId, statusId: schema.task.statusId })
        .from(schema.task)
        .where(eq(schema.task.id, ctx.taskId))
        .limit(1),
    );
    const privateTask = await seedTask(db, schema, () => taskRow.statusId, {
      organizationId: ctx.orgId,
      teamId: taskRow.teamId,
      title: 'Private card task',
      state: 'todo',
      visibility: 'private',
      createdBy: ctx.ownerActorId,
    });
    expect(viewerActor.id).toBeTruthy();

    const common = {
      organizationId: ctx.orgId,
      taskId: ctx.taskId,
      teamId: ctx.slackTeamId,
      channelId: ctx.channelId,
      sourceMessageTs: '1700000130.000100',
    };

    expect(
      await handleAnchorCardAction(
        {
          token: signAnchorCardControl({ ...common, kind: 'assign_to_me' }),
          actingUserId: ctx.ownerUserId,
          slackTeamId: ctx.slackTeamId,
          slackChannelId: 'C-MISMATCH',
        },
        { database: db },
      ),
    ).toMatchObject({ ok: false, reason: 'workspace_mismatch' });

    expect(
      await handleAnchorCardAction(
        {
          token: signAnchorCardControl({ ...common, taskId: 'task_missing', kind: 'assign_to_me' }),
          actingUserId: ctx.ownerUserId,
          slackTeamId: ctx.slackTeamId,
          slackChannelId: ctx.channelId,
        },
        { database: db },
      ),
    ).toMatchObject({ ok: false, reason: 'not_found' });

    expect(
      await handleAnchorCardAction(
        {
          token: signAnchorCardControl({ ...common, kind: 'change_status' }),
          actingUserId: viewerUserId,
          slackTeamId: ctx.slackTeamId,
          slackChannelId: ctx.channelId,
          selectedState: 'done',
        },
        { database: db },
      ),
    ).toMatchObject({ ok: false, reason: 'forbidden' });

    expect(
      await handleAnchorCardAction(
        {
          token: signAnchorCardControl({ ...common, taskId: privateTask.id, kind: 'add_to_today' }),
          actingUserId: viewerUserId,
          slackTeamId: ctx.slackTeamId,
          slackChannelId: ctx.channelId,
        },
        { database: db },
      ),
    ).toMatchObject({ ok: false, reason: 'not_found' });

    expect(
      await handleAnchorCardAction(
        {
          token: signAnchorCardControl({ ...common, kind: 'change_status' }),
          actingUserId: ctx.ownerUserId,
          slackTeamId: ctx.slackTeamId,
          slackChannelId: ctx.channelId,
          selectedState: 'nonexistent_status_key',
        },
        { database: db },
      ),
    ).toMatchObject({ ok: false, reason: 'invalid_state' });
  });
});
