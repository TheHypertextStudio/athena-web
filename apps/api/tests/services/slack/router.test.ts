/**
 * `@docket/api` — unit tests for the unified Slack interaction, command, and event router.
 */
import { MockSlackClient } from '@docket/integrations';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  dispatchSlackCommand,
  dispatchSlackInteraction,
  resetSlackCommandHandler,
  resetSlackInteractionHandler,
} from '../../../src/lib/slack-app';
import {
  ANCHOR_CARD_OVERFLOW_ACTION_ID,
  registerSlackHandlers,
  routeSlackInboundEvent,
  routeSlackInteraction,
  type QuickCaptureOrgContext,
  type SlackRouterDeps,
} from '../../../src/services/slack/router';
import {
  APP_HOME_ACTION_IDS,
  APP_HOME_MODAL_IDS,
  type SlackCaller,
} from '../../../src/services/slack/app-home';
import {
  QUICK_CAPTURE_CALLBACK_ID,
  QUICK_CAPTURE_SHORTCUT_CALLBACK_ID,
  type QuickCaptureSubmission,
  type SubmitQuickCaptureModalResult,
} from '../../../src/services/slack/capture';
import { UNFURL_ACTION_IDS } from '../../../src/services/slack/unfurl';
import type { AnchorCardSnapshot } from '../../../src/services/slack/anchor-cards';

const CALLER: SlackCaller = {
  userId: 'user_1',
  organizationId: 'org_1',
  actorId: 'actor_1',
  integrationId: 'intg_1',
  teamId: 'T-TEST',
  slackUserId: 'U-TEST',
};

const ORG_CTX: QuickCaptureOrgContext = {
  organizationName: 'Acme',
  isPersonalWorkspace: false,
  teams: [{ id: 'team_1', label: 'Core' }],
  channelBinding: {
    targetKind: 'project',
    targetId: 'proj_1',
    channelName: 'launch',
    broadcastMode: 'contextual',
  },
  recentBroadcastCount: 0,
};

const SAMPLE_SNAPSHOT: AnchorCardSnapshot = {
  taskId: 'task_1',
  taskKey: 'COR-000001',
  title: 'Ship launch checklist',
  stateLabel: 'Todo',
  stateCategory: 'unstarted',
  assigneeName: null,
  targetDateLabel: null,
  openUrl: 'https://docket.test/orgs/org_1/tasks/task_1',
};

function makeDeps() {
  const slackClient = new MockSlackClient();
  const spies = {
    handleAppHomeAction: vi.fn(async () => ({ ok: true, message: 'home action ok' })),
    handleAppHomeModalSubmit: vi.fn(async () => ({ ok: true, message: 'home modal ok' })),
    openQuickCapture: vi.fn(async () => ({ opened: true, viewId: 'V1' })),
    submitQuickCapture: vi.fn(async (): Promise<SubmitQuickCaptureModalResult> => ({
      deduplicated: false,
      task: {
        id: 'task_1',
        organizationId: 'org_1',
        assigneeId: null,
      } as SubmitQuickCaptureModalResult['task'],
      attachment: { id: 'att_1' } as SubmitQuickCaptureModalResult['attachment'],
      addedToToday: false,
      sourcePersonId: null,
      captureMetadata: {
        integrationId: 'intg_1',
        organizationId: 'org_1',
        teamId: 'T-TEST',
        channelId: 'C-LAUNCH',
        channelName: 'launch',
        sourceMessageTs: '1700000000.000100',
        threadTs: '1700000000.000100',
        permalink: null,
        authorSlackUserId: null,
        authorDisplayName: null,
        shouldBroadcast: true,
        broadcastDisabled: false,
        broadcastReason: 'Checked: fresh request in bound channel',
        idempotencyKey: 'k1',
      },
    })),
    parseQuickCapture: vi.fn((): QuickCaptureSubmission => ({
      title: 'Ship launch checklist',
      workspaceId: 'org_1',
      priority: 'high',
      addToToday: false,
      broadcastCard: true,
      metadata: {
        integrationId: 'intg_1',
        organizationId: 'org_1',
        teamId: 'T-TEST',
        channelId: 'C-LAUNCH',
        channelName: 'launch',
        sourceMessageTs: '1700000000.000100',
        threadTs: '1700000000.000100',
        permalink: null,
        authorSlackUserId: null,
        authorDisplayName: null,
        sourceMessageText: 'Ship launch checklist',
        replyCount: 0,
        isSlackConnect: false,
        broadcastDisabled: false,
        broadcastReason: 'Checked',
        idempotencyKey: 'k1',
      },
    })),
    postAnchorCard: vi.fn(async () => ({ id: 'card_1' })),
    loadAnchorSnapshot: vi.fn(async () => SAMPLE_SNAPSHOT),
    handleAnchorCardAction: vi.fn(async () => ({
      ok: true as const,
      action: 'assign_to_me' as const,
      taskId: 'task_1',
      organizationId: 'org_1',
      message: 'Assigned task to you.',
    })),
    handleUnfurlAction: vi.fn(async () => ({
      ok: true,
      action: 'assign_to_me' as const,
      message: 'Assigned this task to you.',
    })),
    publishAppHome: vi.fn(async () => ({ ok: true })),
    handleLinkShared: vi.fn(async () => ({
      publicUrls: ['https://docket.test/orgs/org_1/tasks/t1'],
      privateUrls: [],
      ignoredUrls: [],
    })),
    handleCommand: vi.fn(async () => ({ responseType: 'ephemeral' as const, text: 'cmd ok' })),
  };
  const deps: SlackRouterDeps = {
    resolveCaller: async () => CALLER,
    resolveBotClient: async () => slackClient,
    loadCaptureOrgContext: async () => ORG_CTX,
    loadEmojiConfig: async () => ({ orgEmojis: ['docket_task'] }),
    ...spies,
  };
  return { deps, spies, slackClient };
}

describe('Slack unified router', () => {
  afterEach(() => {
    resetSlackCommandHandler();
    resetSlackInteractionHandler();
  });

  it('registers and dispatches /docket slash commands and App Home actions cleanly', async () => {
    const { deps, spies } = makeDeps();
    registerSlackHandlers(deps);

    const cmdResult = await dispatchSlackCommand({
      command: '/docket',
      text: 'now',
      teamId: 'T-TEST',
      channelId: 'C-1',
      userId: 'U-TEST',
      triggerId: 'TRG',
      responseUrl: 'https://hooks.slack.test/r',
    });
    expect(cmdResult.text).toBe('cmd ok');
    expect(spies.handleCommand).toHaveBeenCalledTimes(1);

    const homeRes = await dispatchSlackInteraction({
      payload: {
        type: 'block_actions',
        team: { id: 'T-TEST' },
        user: { id: 'U-TEST' },
        trigger_id: 'TRG-1',
        actions: [{ action_id: APP_HOME_ACTION_IDS.timerPause, value: 'tok_home' }],
      },
      rawBody: '{}',
      receivedAt: new Date('2026-12-29T12:00:00.000Z'),
    });
    expect(homeRes.body).toEqual({ ok: true, message: 'home action ok' });
    expect(spies.handleAppHomeAction).toHaveBeenCalledTimes(1);
    expect(spies.handleAnchorCardAction).not.toHaveBeenCalled();
    expect(spies.handleUnfurlAction).not.toHaveBeenCalled();
  });

  it('dispatches App Home modal submissions without triggering Quick Capture', async () => {
    const { deps, spies } = makeDeps();
    const res = await routeSlackInteraction(
      {
        payload: {
          type: 'view_submission',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          view: {
            callback_id: APP_HOME_MODAL_IDS.question,
            private_metadata: 'tok_meta',
            state: { values: {} },
          },
        },
        rawBody: '{}',
        receivedAt: new Date('2026-12-29T12:00:00.000Z'),
      },
      deps,
    );
    expect(res.body).toEqual({});
    expect(spies.handleAppHomeModalSubmit).toHaveBeenCalledTimes(1);
    expect(spies.submitQuickCapture).not.toHaveBeenCalled();
  });

  it('dispatches Quick Capture shortcut and modal submit with broadcast policy and anchor card posting', async () => {
    const { deps, spies } = makeDeps();
    const nowMs = Date.parse('2026-12-29T12:00:00.000Z');
    const freshTs = `${Math.floor((nowMs - 60_000) / 1000)}.000100`;

    const shortcutRes = await routeSlackInteraction(
      {
        payload: {
          type: 'message_action',
          callback_id: QUICK_CAPTURE_SHORTCUT_CALLBACK_ID,
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          channel: { id: 'C-LAUNCH', name: 'launch' },
          trigger_id: 'TRG-QC',
          message: { ts: freshTs, text: 'Ship launch checklist', user: 'U-AUTHOR' },
        },
        rawBody: '{}',
        receivedAt: new Date(nowMs),
      },
      deps,
    );
    expect(shortcutRes.body).toEqual({ ok: true, handled: true });
    expect(spies.openQuickCapture).toHaveBeenCalledWith(
      expect.objectContaining({
        triggerKind: 'message_shortcut',
        broadcastSlot: expect.objectContaining({ preselected: true, disabled: false }),
      }),
    );

    const submitRes = await routeSlackInteraction(
      {
        payload: {
          type: 'view_submission',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          view: {
            callback_id: QUICK_CAPTURE_CALLBACK_ID,
            private_metadata: '{}',
            state: { values: {} },
          },
        },
        rawBody: '{}',
        receivedAt: new Date(nowMs),
      },
      deps,
    );
    expect(submitRes.body).toEqual({});
    expect(spies.submitQuickCapture).toHaveBeenCalledTimes(1);
    expect(spies.postAnchorCard).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org_1',
        teamId: 'T-TEST',
        channelId: 'C-LAUNCH',
        broadcast: true,
      }),
      expect.any(Object),
    );
    expect(spies.handleAppHomeModalSubmit).not.toHaveBeenCalled();
  });

  it('dispatches Anchor Card overflow menu with anchorMessageTs and no cross-handler calls', async () => {
    const { deps, spies } = makeDeps();
    const res = await routeSlackInteraction(
      {
        payload: {
          type: 'block_actions',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          channel: { id: 'C-LAUNCH' },
          message: { ts: '1700000055.000200' },
          actions: [
            {
              action_id: ANCHOR_CARD_OVERFLOW_ACTION_ID,
              selected_option: { value: 'v1.a.abc123.sig' },
            },
          ],
        },
        rawBody: '{}',
        receivedAt: new Date('2026-12-29T12:00:00.000Z'),
      },
      deps,
    );
    expect(res.body).toEqual({ ok: true, message: 'Assigned task to you.' });
    expect(spies.handleAnchorCardAction).toHaveBeenCalledWith(
      expect.objectContaining({
        token: 'v1.a.abc123.sig',
        actingUserId: 'user_1',
        slackTeamId: 'T-TEST',
        slackChannelId: 'C-LAUNCH',
        anchorMessageTs: '1700000055.000200',
      }),
    );
    expect(spies.handleAppHomeAction).not.toHaveBeenCalled();
    expect(spies.handleUnfurlAction).not.toHaveBeenCalled();
  });

  it('dispatches unfurl button and static_select actions and ignores link-only open action', async () => {
    const { deps, spies } = makeDeps();
    await routeSlackInteraction(
      {
        payload: {
          type: 'block_actions',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          channel: { id: 'C-1' },
          actions: [{ action_id: UNFURL_ACTION_IDS.assign_to_me, value: 'unfurl_tok' }],
        },
        rawBody: '{}',
        receivedAt: new Date('2026-12-29T12:00:00.000Z'),
      },
      deps,
    );
    await routeSlackInteraction(
      {
        payload: {
          type: 'block_actions',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          channel: { id: 'C-1' },
          actions: [
            {
              action_id: UNFURL_ACTION_IDS.change_status,
              selected_option: {
                value: JSON.stringify({ token: 'status_tok', statusKey: 'in_progress' }),
              },
            },
          ],
        },
        rawBody: '{}',
        receivedAt: new Date('2026-12-29T12:00:00.000Z'),
      },
      deps,
    );
    const openRes = await routeSlackInteraction(
      {
        payload: {
          type: 'block_actions',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          channel: { id: 'C-1' },
          actions: [{ action_id: UNFURL_ACTION_IDS.open }],
        },
        rawBody: '{}',
        receivedAt: new Date('2026-12-29T12:00:00.000Z'),
      },
      deps,
    );
    expect(spies.handleUnfurlAction).toHaveBeenCalledTimes(2);
    expect(spies.handleUnfurlAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ token: 'status_tok', selectedStatusKey: 'in_progress' }),
    );
    expect(openRes.body).toEqual({ ok: true, handled: false });
    expect(spies.handleAppHomeAction).not.toHaveBeenCalled();
    expect(spies.handleAnchorCardAction).not.toHaveBeenCalled();
  });

  it('routes app_home_opened, link_shared, and reaction_added inbound events', async () => {
    const { deps, spies } = makeDeps();

    const home = await routeSlackInboundEvent(
      { teamId: 'T-TEST', event: { type: 'app_home_opened', user: 'U-TEST' } },
      deps,
    );
    expect(home).toEqual({ handled: true, action: 'app_home_opened' });
    expect(spies.publishAppHome).toHaveBeenCalledTimes(1);

    const link = await routeSlackInboundEvent(
      {
        teamId: 'T-TEST',
        event: {
          type: 'link_shared',
          channel: 'C-1',
          message_ts: '1700000001.000100',
          user: 'U-TEST',
          links: [{ url: 'https://docket.test/orgs/org_1/tasks/t1' }],
        },
      },
      deps,
    );
    expect(link).toEqual({ handled: true, action: 'link_shared' });
    expect(spies.handleLinkShared).toHaveBeenCalledTimes(1);

    const unmatched = await routeSlackInboundEvent(
      {
        teamId: 'T-TEST',
        event: {
          type: 'reaction_added',
          user: 'U-TEST',
          reaction: 'thumbsup',
          item: { channel: 'C-1', ts: '1700000002.000100' },
        },
      },
      deps,
    );
    expect(unmatched).toMatchObject({ handled: false, action: 'reaction_capture', matched: false });

    const matched = await routeSlackInboundEvent(
      {
        teamId: 'T-TEST',
        triggerId: 'TRG-REACT',
        event: {
          type: 'reaction_added',
          user: 'U-TEST',
          reaction: 'docket_task',
          item: { channel: 'C-LAUNCH', ts: '1700000002.000100' },
        },
      },
      deps,
    );
    expect(matched).toEqual({ handled: true, action: 'reaction_capture', matched: true });
    expect(spies.openQuickCapture).toHaveBeenCalledWith(
      expect.objectContaining({ triggerKind: 'reaction_added', reactionName: 'docket_task' }),
    );
  });
});
