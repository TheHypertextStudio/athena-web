import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient } from '@docket/integrations';

import {
  APP_HOME_MODAL_IDS,
  handleAppHomeModalSubmit,
  signAppHomeToken,
} from '../../../src/services/slack/app-home';
import { getDb } from '../../support/routes-harness';
import { seedElicitation } from './app-home-actions-helpers';
import { seedAllFiveNeedsYouKinds, seedSlackWorkspace } from './app-home-fixtures';

vi.hoisted(() => {
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-for-app-home-actions-0123456789';
});

let schema!: typeof DbModule;
let db!: typeof DbModule.db;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('handleAppHomeModalSubmit validation and submission paths', () => {
  it('handles expired metadata, caller mismatch, unknown callback, and token kind mismatches', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'mod1');
    const slack = new MockSlackClient();
    const now = new Date();
    const expired = signAppHomeToken(
      { kind: 'context_reply', userId: ws.ownerUserId, requestId: 'r-1', title: 'Ctx' },
      now.getTime() - 8 * 24 * 60 * 60_000,
    );

    expect(
      await handleAppHomeModalSubmit({
        teamId: ws.teamId,
        slackUserId: ws.ownerSlackId,
        callbackId: APP_HOME_MODAL_IDS.contextReply,
        privateMetadata: expired,
        stateValues: {},
        slackClient: slack,
      }),
    ).toEqual({ ok: false, message: 'This form expired. Reopen Docket Home and try again.' });

    const ctxTok = signAppHomeToken(
      { kind: 'context_reply', userId: ws.ownerUserId, requestId: 'r-1', title: 'Ctx' },
      now.getTime(),
    );
    expect(
      await handleAppHomeModalSubmit({
        teamId: ws.teamId,
        slackUserId: 'U-UNKNOWN',
        callbackId: APP_HOME_MODAL_IDS.contextReply,
        privateMetadata: ctxTok,
        stateValues: {},
        slackClient: slack,
        now,
      }),
    ).toEqual({
      ok: false,
      message: 'Link your Slack account in Docket Settings before submitting.',
    });

    expect(
      await handleAppHomeModalSubmit({
        teamId: ws.teamId,
        slackUserId: ws.ownerSlackId,
        callbackId: 'unknown_callback',
        privateMetadata: ctxTok,
        stateValues: {},
        slackClient: slack,
        now,
      }),
    ).toEqual({ ok: false, message: 'Unknown form submission.' });

    const mismatchedCallbacks = [
      APP_HOME_MODAL_IDS.workReply,
      APP_HOME_MODAL_IDS.question,
      APP_HOME_MODAL_IDS.deferReason,
      APP_HOME_MODAL_IDS.delegate,
    ];
    for (const callbackId of mismatchedCallbacks) {
      const res = await handleAppHomeModalSubmit({
        teamId: ws.teamId,
        slackUserId: ws.ownerSlackId,
        callbackId,
        privateMetadata: ctxTok,
        stateValues: {},
        slackClient: slack,
        now,
      });
      expect(res).toEqual({ ok: false, message: 'Form metadata mismatch.' });
    }

    const workTok = signAppHomeToken(
      {
        kind: 'work_reply',
        userId: ws.ownerUserId,
        claimId: 'c-1',
        itemKind: 'review',
        title: 'Rev',
      },
      now.getTime(),
    );
    expect(
      await handleAppHomeModalSubmit({
        teamId: ws.teamId,
        slackUserId: ws.ownerSlackId,
        callbackId: APP_HOME_MODAL_IDS.contextReply,
        privateMetadata: workTok,
        stateValues: {},
        slackClient: slack,
        now,
      }),
    ).toEqual({ ok: false, message: 'Form metadata mismatch.' });
  });

  it('validates and submits work reply, context reply, and defer reason modals', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'mod2');
    const now = new Date();
    const seeded = await seedAllFiveNeedsYouKinds(db, schema, ws, now);
    const slack = new MockSlackClient();

    const workTok = signAppHomeToken(
      {
        kind: 'work_reply',
        userId: ws.ownerUserId,
        claimId: seeded.reviewClaimId,
        itemKind: 'review',
        title: 'Review Task',
      },
      now.getTime(),
    );
    const emptyWork = await handleAppHomeModalSubmit({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      callbackId: APP_HOME_MODAL_IDS.workReply,
      privateMetadata: workTok,
      stateValues: {},
      slackClient: slack,
      now,
    });
    expect(emptyWork).toMatchObject({ ok: false, responseAction: 'errors' });

    const ctxTok = signAppHomeToken(
      {
        kind: 'context_reply',
        userId: ws.ownerUserId,
        requestId: seeded.contextRequestId,
        title: 'Context Source Task',
      },
      now.getTime(),
    );
    const emptyCtx = await handleAppHomeModalSubmit({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      callbackId: APP_HOME_MODAL_IDS.contextReply,
      privateMetadata: ctxTok,
      stateValues: {},
      slackClient: slack,
      now,
    });
    expect(emptyCtx).toMatchObject({ ok: false, responseAction: 'errors' });

    const sentCtx = await handleAppHomeModalSubmit({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      callbackId: APP_HOME_MODAL_IDS.contextReply,
      privateMetadata: ctxTok,
      stateValues: { context_block: { context_input: { value: 'Matches Q1 policy.' } } },
      slackClient: slack,
      now,
      webOrigin: 'https://app.docket.test',
    });
    expect(sentCtx).toEqual({ ok: true, message: 'Context sent.', viewPublished: true });

    const deferTok = signAppHomeToken(
      {
        kind: 'defer',
        userId: ws.ownerUserId,
        itemRefJson: JSON.stringify({ kind: 'review', claimId: seeded.reviewClaimId }),
        title: 'Review Task',
        expiresAt: null,
      },
      now.getTime(),
    );
    const badDefer = await handleAppHomeModalSubmit({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      callbackId: APP_HOME_MODAL_IDS.deferReason,
      privateMetadata: deferTok,
      stateValues: {
        reason_kind_block: { reason_kind_input: { selected_option: { value: 'other' } } },
      },
      slackClient: slack,
      now,
    });
    expect(badDefer).toMatchObject({ ok: false, responseAction: 'errors' });

    const okDeferOther = await handleAppHomeModalSubmit({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      callbackId: APP_HOME_MODAL_IDS.deferReason,
      privateMetadata: deferTok,
      stateValues: {
        reason_kind_block: { reason_kind_input: { selected_option: { value: 'other' } } },
        reason_note_block: { reason_note_input: { value: 'Waiting on legal review' } },
      },
      slackClient: slack,
      now,
    });
    expect(okDeferOther).toEqual({
      ok: true,
      message: 'Snoozed until later. Your reason is private.',
      viewPublished: true,
    });
  });

  it('validates and coerces text, confirm, and number question modal submissions', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'mod3');
    const now = new Date();
    const slack = new MockSlackClient();

    const textEl = await seedElicitation(db, schema, ws, now, {
      kind: 'text',
      multiline: false,
      minLength: null,
      maxLength: null,
      placeholder: null,
    });
    const textTok = signAppHomeToken(
      {
        kind: 'question',
        userId: ws.ownerUserId,
        elicitationId: textEl,
        questionText: 'Where?',
        specKind: 'text',
      },
      now.getTime(),
    );
    expect(
      await handleAppHomeModalSubmit({
        teamId: ws.teamId,
        slackUserId: ws.ownerSlackId,
        callbackId: APP_HOME_MODAL_IDS.question,
        privateMetadata: textTok,
        stateValues: {},
        slackClient: slack,
        now,
      }),
    ).toMatchObject({ ok: false, responseAction: 'errors' });

    const okText = await handleAppHomeModalSubmit({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      callbackId: APP_HOME_MODAL_IDS.question,
      privateMetadata: textTok,
      stateValues: { answer_block: { answer_input: { value: 'staging' } } },
      slackClient: slack,
      now,
    });
    expect(okText).toEqual({ ok: true, message: 'Question answered.', viewPublished: true });

    const conflictAgain = await handleAppHomeModalSubmit({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      callbackId: APP_HOME_MODAL_IDS.question,
      privateMetadata: textTok,
      stateValues: { answer_block: { answer_input: { value: 'prod' } } },
      slackClient: slack,
      now,
    });
    expect(conflictAgain).toEqual({ ok: false, message: 'This question is already settled.' });

    const confirmEl = await seedElicitation(db, schema, ws, now, {
      kind: 'confirm',
      confirmLabel: 'Yes',
      declineLabel: 'No',
    });
    const okConfirm = await handleAppHomeModalSubmit({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      callbackId: APP_HOME_MODAL_IDS.question,
      privateMetadata: signAppHomeToken(
        {
          kind: 'question',
          userId: ws.ownerUserId,
          elicitationId: confirmEl,
          questionText: 'Proceed?',
          specKind: 'confirm',
        },
        now.getTime(),
      ),
      stateValues: { answer_block: { answer_input: { value: 'YES' } } },
      slackClient: slack,
      now,
    });
    expect(okConfirm).toEqual({ ok: true, message: 'Question answered.', viewPublished: true });

    const numEl = await seedElicitation(db, schema, ws, now, {
      kind: 'number',
      min: 1,
      max: 100,
      step: null,
      unit: null,
    });
    const numTok = signAppHomeToken(
      {
        kind: 'question',
        userId: ws.ownerUserId,
        elicitationId: numEl,
        questionText: 'How many?',
        specKind: 'number',
      },
      now.getTime(),
    );
    expect(
      await handleAppHomeModalSubmit({
        teamId: ws.teamId,
        slackUserId: ws.ownerSlackId,
        callbackId: APP_HOME_MODAL_IDS.question,
        privateMetadata: numTok,
        stateValues: { answer_block: { answer_input: { value: 'not-a-number' } } },
        slackClient: slack,
        now,
      }),
    ).toMatchObject({
      ok: false,
      responseAction: 'errors',
      message: 'Check the answer format and try again.',
    });

    const okNum = await handleAppHomeModalSubmit({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      callbackId: APP_HOME_MODAL_IDS.question,
      privateMetadata: numTok,
      stateValues: { answer_block: { answer_input: { value: '42' } } },
      slackClient: slack,
      now,
    });
    expect(okNum).toEqual({ ok: true, message: 'Question answered.', viewPublished: true });
  });

  it('validates delegate modal inputs and sends context requests without a note', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'mod4');
    const now = new Date();
    const seeded = await seedAllFiveNeedsYouKinds(db, schema, ws, now);
    const slack = new MockSlackClient();

    const delegateTok = signAppHomeToken(
      {
        kind: 'delegate',
        userId: ws.ownerUserId,
        itemRefJson: JSON.stringify({ kind: 'review', claimId: seeded.reviewClaimId }),
        organizationId: ws.orgId,
        title: 'Review Task',
      },
      now.getTime(),
    );
    expect(
      await handleAppHomeModalSubmit({
        teamId: ws.teamId,
        slackUserId: ws.ownerSlackId,
        callbackId: APP_HOME_MODAL_IDS.delegate,
        privateMetadata: delegateTok,
        stateValues: {},
        slackClient: slack,
        now,
      }),
    ).toMatchObject({ ok: false, responseAction: 'errors' });

    expect(
      await handleAppHomeModalSubmit({
        teamId: ws.teamId,
        slackUserId: ws.ownerSlackId,
        callbackId: APP_HOME_MODAL_IDS.delegate,
        privateMetadata: delegateTok,
        stateValues: { teammate_block: { teammate_input: { selected_user: 'U-MISSING' } } },
        slackClient: slack,
        now,
      }),
    ).toMatchObject({ ok: false, responseAction: 'errors' });

    const ctxRefTok = signAppHomeToken(
      {
        kind: 'delegate',
        userId: ws.ownerUserId,
        itemRefJson: JSON.stringify({ kind: 'context_request', requestId: 'ctx-1' }),
        organizationId: ws.orgId,
        title: 'Context Task',
      },
      now.getTime(),
    );
    expect(
      await handleAppHomeModalSubmit({
        teamId: ws.teamId,
        slackUserId: ws.ownerSlackId,
        callbackId: APP_HOME_MODAL_IDS.delegate,
        privateMetadata: ctxRefTok,
        stateValues: { teammate_block: { teammate_input: { selected_user: ws.teammateSlackId } } },
        slackClient: slack,
        now,
      }),
    ).toEqual({ ok: false, message: 'Context requests cannot be delegated again.' });

    const noNoteRes = await handleAppHomeModalSubmit({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      callbackId: APP_HOME_MODAL_IDS.delegate,
      privateMetadata: delegateTok,
      stateValues: { teammate_block: { teammate_input: { selected_user: ws.teammateSlackId } } },
      slackClient: slack,
      now,
    });
    expect(noNoteRes).toEqual({
      ok: true,
      message: 'Context request sent without transferring approval authority.',
      viewPublished: true,
    });
  });
});
