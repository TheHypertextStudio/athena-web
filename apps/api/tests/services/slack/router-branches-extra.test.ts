/**
 * `@docket/api` — DB-backed tests for default `router`, `router-events`, and `router-workflow`
 * handler fallbacks.
 */
import { MockSlackClient } from '@docket/integrations';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { env } from '../../../src/env';
import { projectSlackMention } from '../../../src/lib/automation/event';
import { resetSlackCommandHandler, resetSlackInteractionHandler } from '../../../src/lib/slack-app';
import { APP_HOME_ACTION_IDS, APP_HOME_MODAL_IDS } from '../../../src/services/slack/app-home';
import {
  QUICK_CAPTURE_CALLBACK_ID,
  QUICK_CAPTURE_SHORTCUT_CALLBACK_ID,
  type SubmitQuickCaptureModalResult,
} from '../../../src/services/slack/capture';
import {
  ANCHOR_CARD_OVERFLOW_ACTION_ID,
  dispatchSlackAutomationEvent,
  registerSlackHandlers,
  routeSlackInboundEvent,
  routeSlackInteraction,
} from '../../../src/services/slack/router';
import { handleBoundThreadMessageEvent } from '../../../src/services/slack/router-events';
import { UNFURL_ACTION_IDS } from '../../../src/services/slack/unfurl';
import { getDb, seedTask } from '../../support/routes-harness';
import {
  makeQuickCaptureView,
  makeSubmissionForTask,
  seedSlackWorkspace,
  type MutableEnv,
} from './router-branches-fixtures';

const mutableEnv = env as unknown as MutableEnv;

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let originalKey: string | undefined;
let originalAppMode: string;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

beforeEach(() => {
  originalKey = mutableEnv.CREDENTIALS_ENCRYPTION_KEY;
  originalAppMode = mutableEnv.APP_MODE;
  mutableEnv.CREDENTIALS_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
});

afterEach(() => {
  mutableEnv.CREDENTIALS_ENCRYPTION_KEY = originalKey;
  mutableEnv.APP_MODE = originalAppMode;
  resetSlackCommandHandler();
  resetSlackInteractionHandler();
});

describe('router default handler fallbacks', () => {
  it('dispatches automation events through dispatchSlackAutomationEvent', async () => {
    const ws = await seedSlackWorkspace(db, schema);
    expect(await dispatchSlackAutomationEvent(null)).toBe(false);
    const event = projectSlackMention({
      organizationId: ws.orgId,
      teamId: ws.slackTeamId,
      channelId: 'C1',
      threadTs: '1700000000.000100',
      messageTs: '1700000000.000100',
      text: '<@U_BOT> check this',
      occurredAt: new Date(),
    });
    expect(await dispatchSlackAutomationEvent(event)).toBe(true);
  });

  it('exercises default interaction handlers with no overrides', async () => {
    const ws = await seedSlackWorkspace(db, schema, {
      bindChannelId: 'C_BIND',
      config: { slackOrgSettings: { defaultCaptureEmoji: 'pushpin' } },
    });
    const now = new Date();
    const freshTs = `${Math.floor(now.getTime() / 1000) - 30}.000100`;

    registerSlackHandlers();

    const homeAct = await routeSlackInteraction({
      payload: {
        type: 'block_actions',
        team: { id: ws.slackTeamId },
        user: { id: ws.slackUserId },
        actions: [{ action_id: APP_HOME_ACTION_IDS.timerPause, value: 'bad' }],
      },
      rawBody: '{}',
      receivedAt: now,
    });
    expect(homeAct.status).toBe(200);

    const overflow = await routeSlackInteraction({
      payload: {
        type: 'block_actions',
        team: { id: ws.slackTeamId },
        user: { id: ws.slackUserId },
        channel: { id: 'C_BIND' },
        actions: [{ action_id: ANCHOR_CARD_OVERFLOW_ACTION_ID, value: 'bad_tok' }],
      },
      rawBody: '{}',
      receivedAt: now,
    });
    expect(overflow.body).toMatchObject({ ok: false });

    const unfurlRes = await routeSlackInteraction({
      payload: {
        type: 'block_actions',
        team: { id: ws.slackTeamId },
        user: { id: ws.slackUserId },
        channel: { id: 'C_BIND' },
        actions: [{ action_id: UNFURL_ACTION_IDS.assign_to_me, value: 'bad_tok' }],
      },
      rawBody: '{}',
      receivedAt: now,
    });
    expect(unfurlRes.body).toMatchObject({ ok: false });

    const shortcut = await routeSlackInteraction({
      payload: {
        type: 'message_action',
        callback_id: QUICK_CAPTURE_SHORTCUT_CALLBACK_ID,
        team: { id: ws.slackTeamId },
        user: { id: ws.slackUserId },
        channel: { id: 'C_BIND', name: 'bound-chan' },
        trigger_id: 'TRG_DEF',
        message: { ts: freshTs, text: 'Capture me', user: ws.slackUserId },
      },
      rawBody: '{}',
      receivedAt: now,
    });
    expect(shortcut.body).toEqual({ ok: true, handled: true });

    const homeModal = await routeSlackInteraction({
      payload: {
        type: 'view_submission',
        team: { id: ws.slackTeamId },
        user: { id: ws.slackUserId },
        view: {
          callback_id: APP_HOME_MODAL_IDS.question,
          private_metadata: 'bad',
          state: { values: {} },
        },
      },
      rawBody: '{}',
      receivedAt: now,
    });
    expect(homeModal.status).toBe(200);

    const qcSubmit = await routeSlackInteraction({
      payload: {
        type: 'view_submission',
        team: { id: ws.slackTeamId },
        user: { id: ws.slackUserId },
        view: makeQuickCaptureView(ws),
      },
      rawBody: '{}',
      receivedAt: now,
    });
    expect(qcSubmit.body).toEqual({});
  });

  it('exercises default anchor card loading and posting inside postQuickCaptureAnchorCard', async () => {
    const ws = await seedSlackWorkspace(db, schema, { bindChannelId: 'C_ANCHOR' });
    const seededTask = await seedTask(db, schema, ws.statusId, {
      organizationId: ws.orgId,
      teamId: ws.teamId,
      title: 'Anchor card default test',
      state: 'todo',
    });
    const submission = makeSubmissionForTask(ws);
    const submitResult: SubmitQuickCaptureModalResult = {
      deduplicated: false,
      task: {
        id: seededTask.id,
        organizationId: ws.orgId,
        assigneeId: null,
      } as SubmitQuickCaptureModalResult['task'],
      attachment: { id: 'att_1' } as SubmitQuickCaptureModalResult['attachment'],
      addedToToday: false,
      sourcePersonId: null,
      captureMetadata: {
        integrationId: ws.integrationId,
        organizationId: ws.orgId,
        teamId: ws.slackTeamId,
        channelId: 'C_ANCHOR',
        channelName: 'anchor',
        sourceMessageTs: submission.metadata.sourceMessageTs,
        threadTs: submission.metadata.threadTs,
        permalink: null,
        authorSlackUserId: null,
        authorDisplayName: null,
        shouldBroadcast: true,
        broadcastDisabled: false,
        broadcastReason: 'Checked',
        idempotencyKey: submission.metadata.idempotencyKey,
      },
    };
    const res = await routeSlackInteraction(
      {
        payload: {
          type: 'view_submission',
          team: { id: ws.slackTeamId },
          user: { id: ws.slackUserId },
          view: { callback_id: QUICK_CAPTURE_CALLBACK_ID },
        },
        rawBody: '{}',
        receivedAt: new Date(),
      },
      {
        resolveCaller: async () => ws.caller,
        resolveBotClient: async () => new MockSlackClient(),
        parseQuickCapture: () => submission,
        submitQuickCapture: async () => submitResult,
      },
    );
    expect(res.body).toEqual({});
  });

  it('exercises default inbound event and workflow step fallbacks', async () => {
    const ws = await seedSlackWorkspace(db, schema, {
      bindChannelId: 'C_EV',
      config: { slackOrgSettings: { defaultCaptureEmoji: 'pushpin' } },
    });
    const nowMs = Date.now();
    const ts = `${Math.floor(nowMs / 1000) - 10}.000100`;

    const homeOpened = await routeSlackInboundEvent({
      teamId: ws.slackTeamId,
      event: { type: 'app_home_opened', user: ws.slackUserId },
    });
    expect(homeOpened).toEqual({ handled: true, action: 'app_home_opened' });

    const linkShared = await routeSlackInboundEvent({
      teamId: ws.slackTeamId,
      event: {
        type: 'link_shared',
        channel: 'C_EV',
        message_ts: ts,
        user: ws.slackUserId,
        links: [{ url: 'https://example.com/unrelated' }],
      },
    });
    expect(linkShared).toEqual({ handled: true, action: 'link_shared' });

    const mention = await routeSlackInboundEvent({
      teamId: ws.slackTeamId,
      event: { type: 'app_mention', channel: 'C_EV', ts, user: ws.slackUserId, text: 'hi' },
    });
    expect(mention).toEqual({ handled: true, action: 'mention', matched: true });

    const huddle = await routeSlackInboundEvent({
      teamId: ws.slackTeamId,
      event: { type: 'huddle_ended', channel: 'C_EV', ts, user: ws.slackUserId },
    });
    expect(huddle).toEqual({ handled: true, action: 'huddle_ended', matched: true });

    const reaction = await routeSlackInboundEvent({
      teamId: ws.slackTeamId,
      triggerId: 'TRG_REACT_DEF',
      event: {
        type: 'reaction_added',
        user: ws.slackUserId,
        reaction: 'pushpin',
        item: { channel: 'C_EV', ts },
      },
    });
    expect(reaction).toEqual({ handled: true, action: 'reaction_capture', matched: true });

    const threadUnbound = await routeSlackInboundEvent({
      teamId: ws.slackTeamId,
      event: {
        type: 'message',
        channel: 'C_EV',
        ts: `${Math.floor(nowMs / 1000)}.000200`,
        thread_ts: ts,
        user: ws.slackUserId,
        text: 'unbound reply',
      },
    });
    expect(threadUnbound.handled).toBe(false);

    const threadSynced = await handleBoundThreadMessageEvent(
      {
        teamId: ws.slackTeamId,
        event: {
          type: 'message',
          channel: 'C_EV',
          ts: `${Math.floor(nowMs / 1000)}.000300`,
          thread_ts: ts,
          user: ws.slackUserId,
          text: 'bound reply',
        },
      },
      {
        ingestBoundThreadReply: async () => ({
          synced: true,
          bindingId: 'bind_1',
          organizationId: ws.orgId,
          taskId: 'task_1',
          commentId: 'cmt_1',
          deduplicated: false,
          messageKey: 'slack:T1:C_EV:1:2',
          wrappedText: 'bound reply',
          authorActorId: null,
          externalActorId: 'ext_1',
          sourcePersonReferenceId: null,
          activityEventId: null,
        }),
      },
    );
    expect(threadSynced).toEqual({ handled: true, action: 'bound_thread_reply', matched: true });

    for (const callbackId of [
      'create_work_item',
      'start_process',
      'request_needs_you_decision',
    ] as const) {
      const wfRes = await routeSlackInteraction({
        payload: {
          type: 'workflow_step_execute',
          callback_id: callbackId,
          team: { id: ws.slackTeamId },
          user: { id: ws.slackUserId },
          workflow_step: { inputs: {} },
        },
        rawBody: '{}',
        receivedAt: new Date(nowMs),
      });
      expect(wfRes.body).toMatchObject({ ok: false });
    }
  });
});
