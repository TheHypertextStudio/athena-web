/**
 * `@docket/api` — Live Anchor Card flush fallback, debounce clamping, and completion tests.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient, SlackApiError, type SlackClient } from '@docket/integrations';

import {
  COMPLETION_REACTION_NAME,
  completeAnchorCard,
  flushPendingAnchorCardUpdates,
  loadAnchorCardSnapshot,
  postInitialAnchorCard,
  scheduleAnchorCardUpdate,
  type AnchorCardSnapshot,
} from '../../../src/services/slack/anchor-cards';
import {
  getDb,
  one,
  seedTask,
  seedTaskAccessOrg,
  seedUserWithHub,
} from '../../support/routes-harness';

function makeSnapshot(overrides: Partial<AnchorCardSnapshot> = {}): AnchorCardSnapshot {
  return {
    taskId: 'task_1',
    taskKey: 'DKT-142',
    title: 'Finalize booth shipping manifest',
    stateLabel: 'In progress',
    stateCategory: 'started',
    assigneeName: 'Priya',
    targetDateLabel: 'Due Jan 8',
    openUrl: 'https://docket.test/orgs/org_1/tasks/task_1',
    ...overrides,
  };
}

interface SeededCardContext {
  readonly orgId: string;
  readonly taskId: string;
  readonly integrationId: string;
  readonly slackTeamId: string;
  readonly channelId: string;
}

describe('Live Anchor Cards flush and completion', () => {
  let schema!: typeof DbModule;
  let db!: typeof DbModule.db;

  beforeAll(async () => {
    schema = await getDb();
    db = schema.db;
  });

  async function seedContext(
    title = 'Finalize booth shipping manifest',
  ): Promise<SeededCardContext> {
    const { orgId, teamId, humanActorId, statusId } = await seedTaskAccessOrg(db, schema, 'manage');
    const ownerUserId = await seedUserWithHub(db, schema, 'Priya');
    await db
      .update(schema.actor)
      .set({ userId: ownerUserId })
      .where(eq(schema.actor.id, humanActorId));
    const createdTask = await seedTask(db, schema, statusId, {
      organizationId: orgId,
      teamId,
      title,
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
      slackTeamId: 'T-EVENTS',
      channelId: 'C-EVENTS',
    };
  }

  describe('debounce clamping and default loader', () => {
    it('uses default snapshot loader, handles missing snapshots, client failures, and clamps debounce', async () => {
      const ctx = await seedContext();
      const mock = new MockSlackClient();
      const t0 = Date.parse('2026-12-29T12:20:00.000Z');
      const card = await postInitialAnchorCard(
        {
          organizationId: ctx.orgId,
          integrationId: ctx.integrationId,
          teamId: ctx.slackTeamId,
          channelId: ctx.channelId,
          sourceMessageTs: '1700000045.000100',
          broadcast: false,
          snapshot: makeSnapshot({ taskId: ctx.taskId, title: 'Old title' }),
          nowMs: t0,
        },
        { slackClient: mock, database: db },
      );

      // Clamp below MIN_DEBOUNCE_MS (15s).
      await scheduleAnchorCardUpdate(
        { organizationId: ctx.orgId, taskId: ctx.taskId, nowMs: t0, debounceMs: 1_000 },
        db,
      );
      expect(
        await flushPendingAnchorCardUpdates({
          nowMs: t0 + 14_999,
          resolveSlackClient: async () => mock,
          database: db,
        }),
      ).toEqual({ inspected: 0, updated: 0, skipped: 0, failed: 0 });

      // Default loadSnapshot resolves the live task and updates the card.
      const defaultFlush = await flushPendingAnchorCardUpdates({
        organizationId: ctx.orgId,
        nowMs: t0 + 15_000,
        resolveSlackClient: async () => mock,
        database: db,
      });
      expect(defaultFlush).toEqual({ inspected: 1, updated: 1, skipped: 0, failed: 0 });

      // Missing snapshot clears pendingSyncAt and counts as skipped.
      await scheduleAnchorCardUpdate(
        { organizationId: ctx.orgId, taskId: ctx.taskId, nowMs: t0 + 20_000, debounceMs: 999_000 },
        db,
      );
      const skippedFlush = await flushPendingAnchorCardUpdates({
        organizationId: ctx.orgId,
        nowMs: t0 + 50_000,
        resolveSlackClient: async () => mock,
        loadSnapshot: async () => null,
        database: db,
      });
      expect(skippedFlush).toEqual({ inspected: 1, updated: 0, skipped: 1, failed: 0 });

      // Client resolution error is caught and reported as failed.
      await scheduleAnchorCardUpdate(
        { organizationId: ctx.orgId, taskId: ctx.taskId, nowMs: t0 + 60_000 },
        db,
      );
      const failedFlush = await flushPendingAnchorCardUpdates({
        organizationId: ctx.orgId,
        nowMs: t0 + 90_000,
        resolveSlackClient: async () => {
          throw new Error('token revoked');
        },
        loadSnapshot: async () => makeSnapshot({ taskId: ctx.taskId, title: 'Updated again' }),
        database: db,
      });
      expect(failedFlush).toEqual({ inspected: 1, updated: 0, skipped: 0, failed: 1 });

      // Missing task returns null from loadAnchorCardSnapshot.
      expect(
        await loadAnchorCardSnapshot({ organizationId: ctx.orgId, taskId: 'task_missing' }, db),
      ).toBeNull();
      expect(
        (await loadAnchorCardSnapshot({ organizationId: ctx.orgId, taskId: ctx.taskId }, db))
          ?.taskId,
      ).toBe(card.taskId);
    });
  });

  describe('completeAnchorCard', () => {
    it('adds white_check_mark reaction and updates card to Done with a receipt', async () => {
      const ctx = await seedContext();
      const mock = new MockSlackClient();
      const card = await postInitialAnchorCard(
        {
          organizationId: ctx.orgId,
          integrationId: ctx.integrationId,
          teamId: ctx.slackTeamId,
          channelId: ctx.channelId,
          sourceMessageTs: '1700000050.000100',
          broadcast: false,
          snapshot: makeSnapshot({ taskId: ctx.taskId }),
        },
        { slackClient: mock, database: db },
      );

      const result = await completeAnchorCard(
        {
          card,
          snapshot: makeSnapshot({
            taskId: ctx.taskId,
            stateLabel: 'Done',
            stateCategory: 'completed',
          }),
          completionReceipt: 'Completed by Priya with manifest attached.',
        },
        { slackClient: mock, database: db },
      );

      expect(result.reacted).toBe(true);
      expect(result.updated).toBe(true);

      const reactionCall = mock.calls.find((call) => call.method === 'reactions.add');
      expect(reactionCall?.payload).toEqual({
        channel: ctx.channelId,
        timestamp: '1700000050.000100',
        name: COMPLETION_REACTION_NAME,
      });

      const updateCall = mock.calls.find((call) => call.method === 'chat.update');
      const blocks = (updateCall?.payload as { blocks: { block_id?: string }[] }).blocks;
      expect(blocks.some((block) => block.block_id === 'docket_anchor_card_receipt')).toBe(true);
    });

    it('treats already_reacted idempotently', async () => {
      const ctx = await seedContext();
      const mock = new MockSlackClient();
      const card = await postInitialAnchorCard(
        {
          organizationId: ctx.orgId,
          integrationId: ctx.integrationId,
          teamId: ctx.slackTeamId,
          channelId: ctx.channelId,
          sourceMessageTs: '1700000060.000100',
          broadcast: false,
          snapshot: makeSnapshot({ taskId: ctx.taskId }),
        },
        { slackClient: mock, database: db },
      );

      const alreadyReactedClient: SlackClient = {
        chatPostMessage: mock.chatPostMessage.bind(mock),
        chatUpdate: mock.chatUpdate.bind(mock),
        chatPostEphemeral: mock.chatPostEphemeral.bind(mock),
        chatGetPermalink: async () => ({ ok: true, permalink: '' }),
        reactionsAdd: async () => {
          throw new SlackApiError('reactions.add', 'already_reacted', 200);
        },
        viewsOpen: mock.viewsOpen.bind(mock),
        viewsPublish: mock.viewsPublish.bind(mock),
        chatUnfurl: mock.chatUnfurl.bind(mock),
        usersProfileSet: mock.usersProfileSet.bind(mock),
        dndSetSnooze: mock.dndSetSnooze.bind(mock),
        dndEndSnooze: mock.dndEndSnooze.bind(mock),
        conversationsReplies: mock.conversationsReplies.bind(mock),
        canvasesCreate: mock.canvasesCreate.bind(mock),
        canvasesEdit: mock.canvasesEdit.bind(mock),
        appsEventAuthorizationsList: mock.appsEventAuthorizationsList.bind(mock),
        agentsSessionsSetStatus: mock.agentsSessionsSetStatus.bind(mock),
        assistantThreadsSetSuggestedPrompts: mock.assistantThreadsSetSuggestedPrompts.bind(mock),
        agentsSessionsRename: mock.agentsSessionsRename.bind(mock),
        functionsCompleteSuccess: mock.functionsCompleteSuccess.bind(mock),
        functionsCompleteError: mock.functionsCompleteError.bind(mock),
        chatStartStream: mock.chatStartStream.bind(mock),
        chatAppendStream: mock.chatAppendStream.bind(mock),
        chatStopStream: mock.chatStopStream.bind(mock),
      };
      const result = await completeAnchorCard(
        {
          card,
          snapshot: makeSnapshot({
            taskId: ctx.taskId,
            stateLabel: 'Done',
            stateCategory: 'completed',
          }),
        },
        { slackClient: alreadyReactedClient, database: db },
      );

      expect(result.reacted).toBe(false);
      expect(result.updated).toBe(true);

      // Re-running completeAnchorCard with the identical completed snapshot skips chat.update.
      const refreshed = one(
        await db
          .select()
          .from(schema.slackAnchorCard)
          .where(eq(schema.slackAnchorCard.id, card.id)),
      );
      const noop = await completeAnchorCard(
        {
          card: refreshed,
          snapshot: makeSnapshot({
            taskId: ctx.taskId,
            stateLabel: 'Done',
            stateCategory: 'completed',
          }),
        },
        { slackClient: alreadyReactedClient, database: db },
      );
      expect(noop.updated).toBe(false);

      // Non-already_reacted reaction errors propagate.
      const failingClient: SlackClient = {
        ...alreadyReactedClient,
        chatGetPermalink: async () => ({ ok: true, permalink: '' }),
        reactionsAdd: async () => {
          throw new SlackApiError('reactions.add', 'channel_not_found', 200);
        },
      };
      await expect(
        completeAnchorCard(
          {
            card: refreshed,
            snapshot: makeSnapshot({
              taskId: ctx.taskId,
              stateLabel: 'Done',
              stateCategory: 'completed',
            }),
          },
          { slackClient: failingClient, database: db },
        ),
      ).rejects.toBeInstanceOf(SlackApiError);
    });
  });
});
