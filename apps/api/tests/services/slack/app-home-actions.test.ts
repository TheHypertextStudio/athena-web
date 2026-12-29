import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient } from '@docket/integrations';

import { appProvenance, runWithProvenance } from '../../../src/lib/provenance/context';
import {
  APP_HOME_ACTION_IDS,
  APP_HOME_MODAL_IDS,
  handleAppHomeAction,
  signAppHomeToken,
} from '../../../src/services/slack/app-home';
import { createTimeRecord } from '../../../src/time/commands/create';
import { getDb } from '../../support/routes-harness';
import { seedAthenaSession, seedRegisteredSession } from './app-home-actions-helpers';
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

describe('handleAppHomeAction timers, reviews, sessions, and deferrals', () => {
  it('pauses and stops an active focus timer and publishes App Home', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'act4');
    const slack = new MockSlackClient();
    const now = new Date();

    const first = await runWithProvenance(appProvenance('home'), () =>
      createTimeRecord(ws.ownerUserId, {
        startNow: true,
        context: { organizationId: ws.orgId, label: 'Deep focus', contextualRefs: [] },
      }),
    );
    const pauseRes = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.timerPause,
      value: signAppHomeToken(
        { kind: 'timer_pause', userId: ws.ownerUserId, timeRecordId: first.id },
        now.getTime(),
      ),
      slackClient: slack,
      now,
      webOrigin: 'https://app.docket.test',
    });
    expect(pauseRes).toEqual({ ok: true, message: 'Focus timer paused.', viewPublished: true });

    const second = await runWithProvenance(appProvenance('home'), () =>
      createTimeRecord(ws.ownerUserId, {
        startNow: true,
        context: { organizationId: ws.orgId, label: 'Wrap up', contextualRefs: [] },
      }),
    );
    const doneRes = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.timerDone,
      value: signAppHomeToken(
        { kind: 'timer_done', userId: ws.ownerUserId, timeRecordId: second.id },
        now.getTime(),
      ),
      slackClient: slack,
      now,
    });
    expect(doneRes).toEqual({ ok: true, message: 'Focus timer stopped.', viewPublished: true });
    expect(slack.calls.filter((c) => c.method === 'views.publish')).toHaveLength(2);
  });

  it('accepts a review item and opens question and context reply modals', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'act5');
    const now = new Date();
    const seeded = await seedAllFiveNeedsYouKinds(db, schema, ws, now);
    const slack = new MockSlackClient();

    const acceptRes = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.reviewAccept,
      value: signAppHomeToken(
        { kind: 'review_accept', userId: ws.ownerUserId, claimId: seeded.reviewClaimId },
        now.getTime(),
      ),
      slackClient: slack,
      now,
    });
    expect(acceptRes).toEqual({
      ok: true,
      message: 'Review accepted and task completed.',
      viewPublished: true,
    });

    const qRes = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.questionOpen,
      value: signAppHomeToken(
        {
          kind: 'question',
          userId: ws.ownerUserId,
          elicitationId: seeded.elicitationId,
          questionText: 'Canary env?',
          specKind: 'text',
        },
        now.getTime(),
      ),
      triggerId: 'trg-q',
      slackClient: slack,
      now,
    });
    expect(qRes).toMatchObject({ ok: true, openedModal: APP_HOME_MODAL_IDS.question });

    const ctxRes = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.contextOpen,
      value: signAppHomeToken(
        {
          kind: 'context_reply',
          userId: ws.ownerUserId,
          requestId: seeded.contextRequestId,
          title: 'Context Source Task',
        },
        now.getTime(),
      ),
      triggerId: 'trg-ctx',
      slackClient: slack,
      now,
    });
    expect(ctxRes).toMatchObject({ ok: true, openedModal: APP_HOME_MODAL_IDS.contextReply });
  });

  it('defers items across all default deadline clamping branches', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'act6');
    const now = new Date();
    const seeded = await seedAllFiveNeedsYouKinds(db, schema, ws, now);
    const slack = new MockSlackClient();
    const reviewRef = JSON.stringify({ kind: 'review', claimId: seeded.reviewClaimId });

    const farDeadline = new Date(now.getTime() + 10 * 60 * 60_000).toISOString();
    const farRes = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.defer,
      value: signAppHomeToken(
        {
          kind: 'defer',
          userId: ws.ownerUserId,
          itemRefJson: reviewRef,
          title: 'Review Task',
          expiresAt: farDeadline,
        },
        now.getTime(),
      ),
      slackClient: slack,
      now,
    });
    expect(farRes).toEqual({ ok: true, message: 'Deferred until later.', viewPublished: true });

    await db
      .update(schema.needsYouHold)
      .set({ deferredUntil: null, deferCount: 0 })
      .where(eq(schema.needsYouHold.ownerUserId, ws.ownerUserId));

    const nearDeadline = new Date(now.getTime() + 90_000).toISOString();
    const nearRes = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.defer,
      value: signAppHomeToken(
        {
          kind: 'defer',
          userId: ws.ownerUserId,
          itemRefJson: reviewRef,
          title: 'Review Task',
          expiresAt: nearDeadline,
        },
        now.getTime(),
      ),
      slackClient: slack,
      now,
    });
    expect(nearRes).toEqual({ ok: true, message: 'Deferred until later.', viewPublished: true });
    const [hold] = await db
      .select()
      .from(schema.needsYouHold)
      .where(eq(schema.needsYouHold.ownerUserId, ws.ownerUserId));
    expect(hold?.deferredUntil?.getTime()).toBe(now.getTime() + 60_000);
  });

  it('stops athena and registered_agent sessions and rejects missing or stopped sessions', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'act7');
    const now = new Date();
    const slack = new MockSlackClient();

    const athenaSess = await seedAthenaSession(db, schema, ws, 'running');
    const stopAthena = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.sessionStop,
      value: signAppHomeToken(
        {
          kind: 'session_stop',
          userId: ws.ownerUserId,
          executorKind: 'athena',
          organizationId: ws.orgId,
          sessionId: athenaSess,
        },
        now.getTime(),
      ),
      slackClient: slack,
      now,
    });
    expect(stopAthena).toEqual({ ok: true, message: 'Session stopped.', viewPublished: true });

    const missingAthena = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.sessionStop,
      value: signAppHomeToken(
        {
          kind: 'session_stop',
          userId: ws.ownerUserId,
          executorKind: 'athena',
          organizationId: ws.orgId,
          sessionId: 'non-existent-session',
        },
        now.getTime(),
      ),
      slackClient: slack,
      now,
    });
    expect(missingAthena).toEqual({ ok: false, message: 'Session is no longer running.' });

    const regSess = await seedRegisteredSession(db, schema, ws, 'running');
    const stopReg = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.sessionStop,
      value: signAppHomeToken(
        {
          kind: 'session_stop',
          userId: ws.ownerUserId,
          executorKind: 'registered_agent',
          organizationId: ws.orgId,
          sessionId: regSess.sessionId,
        },
        now.getTime(),
      ),
      slackClient: slack,
      now,
    });
    expect(stopReg).toEqual({ ok: true, message: 'Session stopped.', viewPublished: true });
  });
});
