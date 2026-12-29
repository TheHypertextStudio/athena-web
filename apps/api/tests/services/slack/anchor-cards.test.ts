/**
 * `@docket/api` — tests for Live Anchor Card rendering, initial posting, debounced in-place
 * updates, no-op hash skipping, and completion reaction write-back.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient, SlackApiError, type SlackClient } from '@docket/integrations';

import {
  COMPLETION_REACTION_NAME,
  DEFAULT_DEBOUNCE_MS,
  SLACK_OVERFLOW_VALUE_MAX_LENGTH,
  buildAnchorCardBlocks,
  buildAnchorCardControlTokens,
  completeAnchorCard,
  computeAnchorCardStateHash,
  flushPendingAnchorCardUpdates,
  postInitialAnchorCard,
  scheduleAnchorCardUpdate,
  signAnchorCardControl,
  signCompactAnchorCardControl,
  verifyAnchorCardControl,
  verifyCompactAnchorCardControl,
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

describe('Live Anchor Cards', () => {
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

  describe('buildAnchorCardBlocks & signed tokens', () => {
    it('renders task key, title, state, assignee, due date, Open button, and overflow actions', () => {
      const snapshot = makeSnapshot({ title: 'Ship <!channel> manifest' });
      const tokens = buildAnchorCardControlTokens({
        organizationId: 'org_1',
        taskId: 'task_1',
        teamId: 'T1',
        channelId: 'C1',
        sourceMessageTs: '1700000000.000100',
      });
      const blocks = buildAnchorCardBlocks(snapshot, tokens);
      expect(blocks).toHaveLength(3);

      const header = blocks[0] as { text: { text: string } };
      expect(header.text.text).toContain('DKT-142');
      expect(header.text.text).not.toContain('<!channel>');
      expect(header.text.text).toContain('[channel]');

      const meta = blocks[1] as { elements: { text: string }[] };
      expect(meta.elements[0]?.text).toContain('In progress');
      expect(meta.elements[0]?.text).toContain('Assigned to Priya');
      expect(meta.elements[0]?.text).toContain('Due Jan 8');

      const actions = blocks[2] as {
        elements: (
          | { type: 'button'; url: string; text: { text: string } }
          | { type: 'overflow'; options: { text: { text: string }; value: string }[] }
        )[];
      };
      expect(actions.elements[0]).toMatchObject({
        type: 'button',
        url: snapshot.openUrl,
        text: { text: 'Open in Docket' },
      });
      const overflow = actions.elements[1] as {
        type: 'overflow';
        options: { text: { text: string }; value: string }[];
      };
      expect(overflow.options.map((opt) => opt.text.text)).toEqual([
        'Assign to me',
        'Change status',
        'Add to Today',
        'Start timer',
      ]);
      for (const opt of overflow.options) {
        expect(opt.value.length).toBeLessThanOrEqual(SLACK_OVERFLOW_VALUE_MAX_LENGTH);
      }
      const cardContext = {
        organizationId: 'org_1',
        taskId: 'task_1',
        teamId: 'T1',
        channelId: 'C1',
        sourceMessageTs: '1700000000.000100',
      };
      expect(
        verifyCompactAnchorCardControl(overflow.options[0]?.value ?? '', cardContext)?.kind,
      ).toBe('assign_to_me');
      expect(
        verifyCompactAnchorCardControl(overflow.options[0]?.value ?? '', {
          ...cardContext,
          channelId: 'C-WRONG',
        }),
      ).toBeNull();
    });

    it('rejects oversized overflow values exceeding 75 characters', () => {
      const longToken = 'x'.repeat(SLACK_OVERFLOW_VALUE_MAX_LENGTH + 1);
      expect(() =>
        buildAnchorCardBlocks(makeSnapshot(), {
          assignToMe: longToken,
          changeStatus: longToken,
          addToToday: longToken,
          startTimer: longToken,
        }),
      ).toThrow(RangeError);
    });

    it('rejects tampered and expired compact control tokens', () => {
      const now = 1_750_000_000_000;
      const context = {
        organizationId: 'org_1',
        taskId: 'task_1',
        teamId: 'T1',
        channelId: 'C1',
        sourceMessageTs: '1700000000.000100',
      };
      const compact = signCompactAnchorCardControl({ ...context, kind: 'start_timer' }, now);
      expect(compact.length).toBeLessThanOrEqual(SLACK_OVERFLOW_VALUE_MAX_LENGTH);
      expect(verifyCompactAnchorCardControl(compact, context, now + 1000)?.kind).toBe(
        'start_timer',
      );
      expect(verifyCompactAnchorCardControl(`${compact}x`, context, now + 1000)).toBeNull();
      expect(
        verifyCompactAnchorCardControl(compact, context, now + 8 * 24 * 60 * 60_000),
      ).toBeNull();
      expect(
        verifyCompactAnchorCardControl(compact, { ...context, taskId: 'task_2' }, now),
      ).toBeNull();
    });

    it('rejects tampered and expired control tokens', () => {
      const now = 1_750_000_000_000;
      const token = signAnchorCardControl(
        {
          kind: 'start_timer',
          organizationId: 'org_1',
          taskId: 'task_1',
          teamId: 'T1',
          channelId: 'C1',
          sourceMessageTs: '1700000000.000100',
        },
        now,
      );
      expect(verifyAnchorCardControl(`${token}tamper`, now + 1000)).toBeNull();
      expect(verifyAnchorCardControl(token, now + 8 * 24 * 60 * 60_000)).toBeNull();
      expect(verifyAnchorCardControl('invalid', now)).toBeNull();
    });
  });

  describe('postInitialAnchorCard', () => {
    it('posts a thread reply without reply_broadcast when broadcast is false', async () => {
      const ctx = await seedContext();
      const mock = new MockSlackClient();
      const snapshot = makeSnapshot({ taskId: ctx.taskId });

      const card = await postInitialAnchorCard(
        {
          organizationId: ctx.orgId,
          integrationId: ctx.integrationId,
          teamId: ctx.slackTeamId,
          channelId: ctx.channelId,
          sourceMessageTs: '1700000010.000100',
          broadcast: false,
          snapshot,
        },
        { slackClient: mock, database: db },
      );

      expect(card.isBroadcast).toBe(false);
      expect(card.lastStateHash).toBe(computeAnchorCardStateHash(snapshot));
      expect(mock.calls).toHaveLength(1);
      expect(mock.calls[0]?.method).toBe('chat.postMessage');
      const payload = mock.calls[0]?.payload as Record<string, unknown>;
      expect(payload['threadTs']).toBe('1700000010.000100');
      expect(payload['replyBroadcast']).toBeUndefined();
    });

    it('posts with reply_broadcast when broadcast is true', async () => {
      const ctx = await seedContext();
      const mock = new MockSlackClient();
      const snapshot = makeSnapshot({ taskId: ctx.taskId });

      const card = await postInitialAnchorCard(
        {
          organizationId: ctx.orgId,
          integrationId: ctx.integrationId,
          teamId: ctx.slackTeamId,
          channelId: ctx.channelId,
          sourceMessageTs: '1700000020.000100',
          broadcast: true,
          snapshot,
        },
        { slackClient: mock, database: db },
      );

      expect(card.isBroadcast).toBe(true);
      const payload = mock.calls[0]?.payload as Record<string, unknown>;
      expect(payload['threadTs']).toBe('1700000020.000100');
      expect(payload['replyBroadcast']).toBe(true);
    });
  });

  describe('debounce coalescing and no-op hash skipping', () => {
    it('coalesces rapid edits into one chat.update after the debounce window', async () => {
      const ctx = await seedContext();
      const mock = new MockSlackClient();
      const t0 = Date.parse('2026-12-29T12:00:00.000Z');
      const initial = makeSnapshot({ taskId: ctx.taskId, title: 'v1' });

      const card = await postInitialAnchorCard(
        {
          organizationId: ctx.orgId,
          integrationId: ctx.integrationId,
          teamId: ctx.slackTeamId,
          channelId: ctx.channelId,
          sourceMessageTs: '1700000030.000100',
          broadcast: false,
          snapshot: initial,
          nowMs: t0,
        },
        { slackClient: mock, database: db },
      );

      const first = await scheduleAnchorCardUpdate(
        { organizationId: ctx.orgId, taskId: ctx.taskId, nowMs: t0 + 1_000 },
        db,
      );
      const second = await scheduleAnchorCardUpdate(
        { organizationId: ctx.orgId, taskId: ctx.taskId, nowMs: t0 + 6_000 },
        db,
      );
      const third = await scheduleAnchorCardUpdate(
        { organizationId: ctx.orgId, taskId: ctx.taskId, nowMs: t0 + 12_000 },
        db,
      );
      expect(first).toBe(1);
      expect(second).toBe(0);
      expect(third).toBe(0);

      const beforeFlush = await flushPendingAnchorCardUpdates({
        organizationId: ctx.orgId,
        nowMs: t0 + 1_000 + DEFAULT_DEBOUNCE_MS - 1,
        resolveSlackClient: async () => mock,
        loadSnapshot: async () => makeSnapshot({ taskId: ctx.taskId, title: 'v3' }),
        database: db,
      });
      expect(beforeFlush).toEqual({ inspected: 0, updated: 0, skipped: 0, failed: 0 });

      const flushed = await flushPendingAnchorCardUpdates({
        organizationId: ctx.orgId,
        nowMs: t0 + 1_000 + DEFAULT_DEBOUNCE_MS,
        resolveSlackClient: async () => mock,
        loadSnapshot: async () => makeSnapshot({ taskId: ctx.taskId, title: 'v3' }),
        database: db,
      });
      expect(flushed).toEqual({ inspected: 1, updated: 1, skipped: 0, failed: 0 });

      const postCalls = mock.calls.filter((call) => call.method === 'chat.postMessage');
      const updateCalls = mock.calls.filter((call) => call.method === 'chat.update');
      expect(postCalls).toHaveLength(1);
      expect(updateCalls).toHaveLength(1);
      const updatePayload = updateCalls[0]?.payload as { ts: string; text: string };
      expect(updatePayload.ts).toBe(card.anchorMessageTs);
      expect(updatePayload.text).toContain('v3');
    });

    it('skips chat.update when the rendered state hash is unchanged', async () => {
      const ctx = await seedContext();
      const mock = new MockSlackClient();
      const t0 = Date.parse('2026-12-29T12:10:00.000Z');
      const snapshot = makeSnapshot({ taskId: ctx.taskId });

      const card = await postInitialAnchorCard(
        {
          organizationId: ctx.orgId,
          integrationId: ctx.integrationId,
          teamId: ctx.slackTeamId,
          channelId: ctx.channelId,
          sourceMessageTs: '1700000040.000100',
          broadcast: false,
          snapshot,
          nowMs: t0,
        },
        { slackClient: mock, database: db },
      );

      await scheduleAnchorCardUpdate(
        { organizationId: ctx.orgId, taskId: ctx.taskId, nowMs: t0 },
        db,
      );
      const flushed = await flushPendingAnchorCardUpdates({
        organizationId: ctx.orgId,
        nowMs: t0 + DEFAULT_DEBOUNCE_MS,
        resolveSlackClient: async () => mock,
        loadSnapshot: async () => snapshot,
        database: db,
      });
      expect(flushed).toEqual({ inspected: 1, updated: 0, skipped: 1, failed: 0 });
      expect(mock.calls.filter((call) => call.method === 'chat.update')).toHaveLength(0);

      const refreshed = one(
        await db
          .select()
          .from(schema.slackAnchorCard)
          .where(eq(schema.slackAnchorCard.id, card.id)),
      );
      expect(refreshed.pendingSyncAt).toBeNull();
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
    });
  });
});
