/**
 * `@docket/api` — edge-case unit tests for Slack block actions, shortcuts, and view submissions.
 */
import { describe, expect, it, vi } from 'vitest';

import {
  APP_HOME_ACTION_IDS,
  APP_HOME_MODAL_IDS,
  type AppHomeModalSubmitResult,
} from '../../../src/services/slack/app-home';
import {
  QUICK_CAPTURE_CALLBACK_ID,
  QUICK_CAPTURE_SHORTCUT_CALLBACK_ID,
} from '../../../src/services/slack/capture';
import {
  ANCHOR_CARD_OVERFLOW_ACTION_ID,
  routeSlackInteraction,
} from '../../../src/services/slack/router';
import { UNFURL_ACTION_IDS } from '../../../src/services/slack/unfurl';
import { makeRouterDeps, ORG_CTX } from './router-fixtures';

describe('Slack router interaction edge cases', () => {
  it('handles malformed and unlinked block actions across home, overflow, and unfurl menus', async () => {
    const { deps, slackClient } = makeRouterDeps();
    const receivedAt = new Date();
    const ephemeralSpy = vi.spyOn(slackClient, 'chatPostEphemeral');

    const badBlock = await routeSlackInteraction(
      { payload: { type: 'block_actions', actions: 'nope' }, rawBody: '{}', receivedAt },
      deps,
    );
    expect(badBlock.body).toEqual({ ok: true, handled: false });

    const homeNoClient = await routeSlackInteraction(
      {
        payload: {
          type: 'block_actions',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          actions: [{ action_id: APP_HOME_ACTION_IDS.timerPause, value: 'tok' }],
        },
        rawBody: '{}',
        receivedAt,
      },
      { ...deps, resolveBotClient: async () => null },
    );
    expect(homeNoClient.body).toEqual({ ok: false, message: 'Slack is not connected.' });

    const overflowUnlinked = await routeSlackInteraction(
      {
        payload: {
          type: 'block_actions',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          channel: { id: 'C-1' },
          actions: [{ action_id: ANCHOR_CARD_OVERFLOW_ACTION_ID, value: 'tok' }],
        },
        rawBody: '{}',
        receivedAt,
      },
      { ...deps, resolveCaller: async () => null },
    );
    expect(overflowUnlinked.body).toMatchObject({ ok: false });
    expect(ephemeralSpy).toHaveBeenCalledTimes(1);

    const overflowNoChannelOrTs = await routeSlackInteraction(
      {
        payload: {
          type: 'block_actions',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          actions: [{ action_id: ANCHOR_CARD_OVERFLOW_ACTION_ID, value: 'tok' }],
        },
        rawBody: '{}',
        receivedAt,
      },
      deps,
    );
    expect(overflowNoChannelOrTs.body).toEqual({ ok: true, message: 'Assigned task to you.' });

    const badStatuses = [
      { action_id: UNFURL_ACTION_IDS.change_status },
      { action_id: UNFURL_ACTION_IDS.change_status, selected_option: { value: '{bad-json' } },
      {
        action_id: UNFURL_ACTION_IDS.change_status,
        selected_option: { value: JSON.stringify({ token: 123 }) },
      },
      { action_id: UNFURL_ACTION_IDS.assign_to_me },
    ];
    for (const action of badStatuses) {
      const res = await routeSlackInteraction(
        {
          payload: {
            type: 'block_actions',
            team: { id: 'T-TEST' },
            user: { id: 'U-TEST' },
            channel: { id: 'C-1' },
            actions: [action],
          },
          rawBody: '{}',
          receivedAt,
        },
        deps,
      );
      expect(res.body).toEqual({ ok: false, message: 'Invalid preview action.' });
    }

    const statusNoKey = await routeSlackInteraction(
      {
        payload: {
          type: 'block_actions',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          channel: { id: 'C-1' },
          actions: [
            {
              action_id: UNFURL_ACTION_IDS.change_status,
              selected_option: { value: JSON.stringify({ token: 'tok_only' }) },
            },
          ],
        },
        rawBody: '{}',
        receivedAt,
      },
      deps,
    );
    expect(statusNoKey.body).toEqual({ ok: true, message: 'Assigned this task to you.' });
  });

  it('handles shortcut, view submission, and unknown interaction edge cases', async () => {
    const { deps, spies } = makeRouterDeps();
    const receivedAt = new Date();
    const nowSec = Math.floor(receivedAt.getTime() / 1000) - 20;

    expect(
      (
        await routeSlackInteraction(
          { payload: { type: 'message_action', callback_id: 'other' }, rawBody: '{}', receivedAt },
          deps,
        )
      ).body,
    ).toEqual({ ok: true, handled: false });

    expect(
      (
        await routeSlackInteraction(
          {
            payload: {
              type: 'message_action',
              callback_id: QUICK_CAPTURE_SHORTCUT_CALLBACK_ID,
              team: { id: 'T-TEST' },
            },
            rawBody: '{}',
            receivedAt,
          },
          deps,
        )
      ).body,
    ).toEqual({ ok: false, handled: false });

    const unlinkedShortcut = await routeSlackInteraction(
      {
        payload: {
          type: 'message_action',
          callback_id: QUICK_CAPTURE_SHORTCUT_CALLBACK_ID,
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          channel: { id: 'C-1' },
          trigger_id: 'TRG',
          message: { ts: `${nowSec}.000100`, thread_ts: `${nowSec - 10}.000100` },
        },
        rawBody: '{}',
        receivedAt,
      },
      { ...deps, resolveCaller: async () => null },
    );
    expect(unlinkedShortcut.body).toMatchObject({ ok: false });

    const homeViewNoClient = await routeSlackInteraction(
      {
        payload: {
          type: 'view_submission',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          view: { callback_id: APP_HOME_MODAL_IDS.question },
        },
        rawBody: '{}',
        receivedAt,
      },
      { ...deps, resolveBotClient: async () => null },
    );
    expect(homeViewNoClient.body).toEqual({ ok: false, message: 'Slack is not connected.' });

    const homeViewErrors = await routeSlackInteraction(
      {
        payload: {
          type: 'view_submission',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          view: { callback_id: APP_HOME_MODAL_IDS.question },
        },
        rawBody: '{}',
        receivedAt,
      },
      {
        ...deps,
        handleAppHomeModalSubmit: async (): Promise<AppHomeModalSubmitResult> => ({
          ok: false,
          message: 'Fix fields',
          responseAction: 'errors',
          errors: { title: 'Required' },
        }),
      },
    );
    expect(homeViewErrors.body).toEqual({
      response_action: 'errors',
      errors: { title: 'Required' },
    });

    const qcUnlinked = await routeSlackInteraction(
      {
        payload: {
          type: 'view_submission',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          view: { callback_id: QUICK_CAPTURE_CALLBACK_ID },
        },
        rawBody: '{}',
        receivedAt,
      },
      { ...deps, resolveCaller: async () => null },
    );
    expect(qcUnlinked.body).toEqual({ ok: false, message: 'Slack account is unlinked.' });

    const qcNoClient = await routeSlackInteraction(
      {
        payload: {
          type: 'view_submission',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          view: { callback_id: QUICK_CAPTURE_CALLBACK_ID },
        },
        rawBody: '{}',
        receivedAt,
      },
      { ...deps, resolveBotClient: async () => null },
    );
    expect(qcNoClient.body).toEqual({});
    expect(spies.postAnchorCard).not.toHaveBeenCalled();

    const baseSubmit = await spies.submitQuickCapture();
    spies.postAnchorCard.mockClear();
    await routeSlackInteraction(
      {
        payload: {
          type: 'view_submission',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          view: { callback_id: QUICK_CAPTURE_CALLBACK_ID },
        },
        rawBody: '{}',
        receivedAt,
      },
      {
        ...deps,
        submitQuickCapture: async () => ({ ...baseSubmit, deduplicated: true }),
      },
    );
    expect(spies.postAnchorCard).not.toHaveBeenCalled();

    await routeSlackInteraction(
      {
        payload: {
          type: 'view_submission',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          view: { callback_id: QUICK_CAPTURE_CALLBACK_ID },
        },
        rawBody: '{}',
        receivedAt,
      },
      {
        ...deps,
        loadCaptureOrgContext: async () => ({
          ...ORG_CTX,
          isPersonalWorkspace: true,
          channelBinding: null,
        }),
        parseQuickCapture: () => {
          const parsed = spies.parseQuickCapture();
          return {
            ...parsed,
            metadata: { ...parsed.metadata, threadTs: '1699999990.000100' },
          };
        },
        loadAnchorSnapshot: async () => null,
      },
    );
    expect(spies.postAnchorCard).not.toHaveBeenCalled();

    expect(
      (
        await routeSlackInteraction(
          { payload: { type: 'view_submission' }, rawBody: '{}', receivedAt },
          deps,
        )
      ).body,
    ).toEqual({ ok: true, handled: false });

    expect(
      (
        await routeSlackInteraction(
          {
            payload: {
              type: 'view_submission',
              team: { id: 'T-TEST' },
              user: { id: 'U-TEST' },
              view: { callback_id: 'unknown_modal' },
            },
            rawBody: '{}',
            receivedAt,
          },
          deps,
        )
      ).body,
    ).toEqual({ ok: true, handled: false });

    expect(
      (
        await routeSlackInteraction(
          { payload: { type: 'mystery_type' }, rawBody: '{}', receivedAt },
          deps,
        )
      ).body,
    ).toEqual({ ok: true, handled: false });
  });
});
