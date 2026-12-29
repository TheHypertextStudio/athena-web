import { and, eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { ActorId } from '@docket/identity-access/ids';
import { MockSlackClient } from '@docket/integrations';

import {
  APP_HOME_ACTION_IDS,
  APP_HOME_MODAL_IDS,
  buildAppHomeView,
  handleAppHomeAction,
  handleAppHomeModalSubmit,
  loadAppHomeSnapshot,
  publishAppHome,
  signAppHomeToken,
} from '../../../src/services/slack/app-home';
import { buildHubNeedsYou } from '../../../src/routes/hub-needs-you';
import { buildHubWorking } from '../../../src/routes/hub-working';
import { buildHubSince } from '../../../src/services/hub-since';
import { getDb, one } from '../../support/routes-harness';
import { seedAllFiveNeedsYouKinds, seedSlackTask, seedSlackWorkspace } from './app-home-fixtures';

vi.hoisted(() => {
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-for-app-home-tokens-0123456789';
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

describe('Slack App Home', () => {
  it('mirrors all 4 sections with canonical server counts and all 5 Needs you kinds in urgency order', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'hm1');
    const now = new Date('2026-12-29T16:00:00.000Z');
    await seedAllFiveNeedsYouKinds(db, schema, ws, now);

    const claimedTaskId = await seedSlackTask(db, schema, ws, 'Live External Claim Task');
    await db.insert(schema.workClaim).values({
      organizationId: ws.orgId,
      taskId: claimedTaskId,
      claimantActorId: ws.ownerActorId,
      clientName: 'External CLI',
      claimedAt: new Date(now.getTime() - 5 * 60_000),
      lastActivityAt: new Date(),
    });

    const storyTaskId = await seedSlackTask(db, schema, ws, 'Milestone Story Task');
    const ev = one(
      await db
        .insert(schema.event)
        .values({
          organizationId: ws.orgId,
          sourceSystem: 'docket',
          kind: 'comment',
          occurredAt: new Date(now.getTime() - 10 * 60_000),
          entityKind: 'work_item',
          entityAssociation: 'matched',
          docketEntityId: storyTaskId,
          entity: {
            kind: 'work_item',
            source: 'docket',
            externalId: storyTaskId,
            title: 'Milestone Story Task',
            url: null,
            docketEntityId: storyTaskId,
          },
          actor: {
            source: 'docket',
            docketActorId: ActorId.parse(ws.teammateActorId),
            externalId: ws.teammateActorId,
            displayName: 'Teammate hm1',
            avatarUrl: null,
          },
          title: 'Comment on Milestone Story Task',
          summary: 'Launch notes are ready for final pass.',
          detail: { schema: 'docket.state_change', fromState: null, toState: 'added' },
          dedupeKey: `hm1-story-${storyTaskId}`,
        })
        .returning({ id: schema.event.id }),
    );
    await db.insert(schema.eventRecipient).values({
      eventId: ev.id,
      userId: ws.ownerUserId,
      organizationId: ws.orgId,
      reason: 'mention',
      occurredAt: new Date(now.getTime() - 10 * 60_000),
    });

    const [canonicalNeedsYou, canonicalWorking, canonicalSince] = await Promise.all([
      buildHubNeedsYou(ws.ownerUserId, 10),
      buildHubWorking(ws.ownerUserId, 10),
      buildHubSince(ws.ownerUserId, 5, now),
    ]);

    const snapshot = await loadAppHomeSnapshot(ws.ownerUserId, { now });
    expect(snapshot.needsYou.total).toBe(canonicalNeedsYou.total);
    expect(snapshot.needsYou.items.map((item) => item.kind)).toEqual(
      canonicalNeedsYou.items.map((item) => item.kind),
    );
    expect(snapshot.needsYou.items[0]?.kind).toBe('question');
    expect(new Set(snapshot.needsYou.items.map((item) => item.kind))).toEqual(
      new Set(['question', 'decision', 'review', 'blocked', 'context_request']),
    );
    expect(snapshot.working.total).toBe(canonicalWorking.total);
    expect(snapshot.working.claims?.length).toBe(canonicalWorking.claims?.length);
    expect(snapshot.working.latticeQueued).toBe(canonicalWorking.latticeQueued);
    expect(snapshot.since.total).toBe(canonicalSince.total);

    const view = buildAppHomeView(snapshot, {
      webOrigin: 'https://app.docket.test',
      nowMs: now.getTime(),
    });
    const blocks = view['blocks'] as Record<string, unknown>[];
    expect(blocks.filter((b) => b['type'] === 'header').map((b) => b['block_id'])).toEqual([
      'today_focus_strip',
      'needs_you_header',
      'working_strip',
      'since_stories',
    ]);

    const serialized = JSON.stringify(view);
    expect(serialized).toContain('Open Daily Planner');
    expect(serialized).toContain(`Needs you (${canonicalNeedsYou.total})`);
    expect(serialized).toContain('External CLI');
    expect(serialized).toContain('latticeQueued');
    expect(serialized).toContain('Mark caught up');
    expect(serialized).toContain('does not transfer decision authority');

    const slack = new MockSlackClient();
    await publishAppHome({
      userId: ws.ownerUserId,
      slackUserId: ws.ownerSlackId,
      slackClient: slack,
      options: { now },
      webOrigin: 'https://app.docket.test',
    });
    expect(slack.calls.some((call) => call.method === 'views.publish')).toBe(true);
  });

  it('writes blocked modal reply straight back to task claim so next_work agent resumes', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'hm2');
    const now = new Date('2026-12-29T16:00:00.000Z');
    const seeded = await seedAllFiveNeedsYouKinds(db, schema, ws, now);
    const slack = new MockSlackClient();

    const openToken = signAppHomeToken(
      {
        kind: 'work_reply',
        userId: ws.ownerUserId,
        claimId: seeded.blockedClaimId,
        itemKind: 'blocked',
        title: 'Blocked Task',
      },
      now.getTime(),
    );
    const opened = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.blockedOpen,
      value: openToken,
      triggerId: 'trg-blocked',
      slackClient: slack,
      now,
    });
    expect(opened.ok).toBe(true);
    expect(opened.openedModal).toBe(APP_HOME_MODAL_IDS.workReply);

    const openCall = slack.calls.find((call) => call.method === 'views.open');
    const modalView = (openCall?.payload as { view: { private_metadata: string } }).view;
    const submitted = await handleAppHomeModalSubmit({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      callbackId: APP_HOME_MODAL_IDS.workReply,
      privateMetadata: modalView.private_metadata,
      stateValues: { reply_block: { reply_input: { value: 'Target us-west-2 first.' } } },
      slackClient: slack,
      now,
    });
    expect(submitted).toMatchObject({ ok: true });

    const [updatedClaim] = await db
      .select()
      .from(schema.workClaim)
      .where(eq(schema.workClaim.id, seeded.blockedClaimId));
    expect(updatedClaim?.blockerAnswer).toBe('Target us-west-2 first.');
    expect(updatedClaim?.blockerAnsweredAt).not.toBeNull();

    const comments = await db
      .select()
      .from(schema.comment)
      .where(eq(schema.comment.subjectId, seeded.blockedTaskId));
    expect(comments.some((c) => c.body.includes('Target us-west-2 first.'))).toBe(true);
  });

  it('opens a private deferral reason modal on the 3rd deferral (409 defer_reason_required)', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'hm3');
    const now = new Date('2026-12-29T16:00:00.000Z');
    const seeded = await seedAllFiveNeedsYouKinds(db, schema, ws, now);
    const slack = new MockSlackClient();

    await db.insert(schema.needsYouHold).values({
      ownerUserId: ws.ownerUserId,
      itemKey: `review:${seeded.reviewClaimId}`,
      deferCount: 2,
      lastDeferredAt: new Date(now.getTime() - 2 * 60 * 60_000),
    });

    const deferToken = signAppHomeToken(
      {
        kind: 'defer',
        userId: ws.ownerUserId,
        itemRefJson: JSON.stringify({ kind: 'review', claimId: seeded.reviewClaimId }),
        title: 'Review Task',
        expiresAt: null,
      },
      now.getTime(),
    );
    const actionRes = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.defer,
      value: deferToken,
      triggerId: 'trg-defer',
      slackClient: slack,
      now,
    });
    expect(actionRes.ok).toBe(true);
    expect(actionRes.openedModal).toBe(APP_HOME_MODAL_IDS.deferReason);

    const [beforeSubmit] = await db
      .select()
      .from(schema.needsYouHold)
      .where(
        and(
          eq(schema.needsYouHold.ownerUserId, ws.ownerUserId),
          eq(schema.needsYouHold.itemKey, `review:${seeded.reviewClaimId}`),
        ),
      );
    expect(beforeSubmit?.deferredUntil).toBeNull();
    expect(beforeSubmit?.deferCount).toBe(2);

    const openCall = slack.calls.find((call) => call.method === 'views.open');
    const modalView = (openCall?.payload as { view: { private_metadata: string } }).view;
    const submitRes = await handleAppHomeModalSubmit({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      callbackId: APP_HOME_MODAL_IDS.deferReason,
      privateMetadata: modalView.private_metadata,
      stateValues: {
        reason_kind_block: { reason_kind_input: { selected_option: { value: 'needs_info' } } },
        reason_note_block: { reason_note_input: { value: 'Waiting on updated figures' } },
      },
      slackClient: slack,
      now,
    });
    expect(submitRes.ok).toBe(true);

    const [afterSubmit] = await db
      .select()
      .from(schema.needsYouHold)
      .where(
        and(
          eq(schema.needsYouHold.ownerUserId, ws.ownerUserId),
          eq(schema.needsYouHold.itemKey, `review:${seeded.reviewClaimId}`),
        ),
      );
    expect(afterSubmit?.deferCount).toBe(3);
    expect(afterSubmit?.deferredUntil).not.toBeNull();
    expect(afterSubmit?.lastDeferReason).toContain('Waiting on updated figures');
  });

  it('delegates context to a teammate via DM without transferring approval authority', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'hm4');
    const now = new Date('2026-12-29T16:00:00.000Z');
    const seeded = await seedAllFiveNeedsYouKinds(db, schema, ws, now);
    const slack = new MockSlackClient();

    const delegateToken = signAppHomeToken(
      {
        kind: 'delegate',
        userId: ws.ownerUserId,
        itemRefJson: JSON.stringify({ kind: 'review', claimId: seeded.reviewClaimId }),
        organizationId: ws.orgId,
        title: 'Review Task',
      },
      now.getTime(),
    );
    const opened = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.delegateOpen,
      value: delegateToken,
      triggerId: 'trg-delegate',
      slackClient: slack,
      now,
    });
    expect(opened.openedModal).toBe(APP_HOME_MODAL_IDS.delegate);

    const submitRes = await handleAppHomeModalSubmit({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      callbackId: APP_HOME_MODAL_IDS.delegate,
      privateMetadata: delegateToken,
      stateValues: {
        teammate_block: { teammate_input: { selected_user: ws.teammateSlackId } },
        note_block: { note_input: { value: 'Did finance sign off on slide 4?' } },
      },
      slackClient: slack,
      now,
    });
    expect(submitRes.ok).toBe(true);

    const dmCall = slack.calls.find((call) => call.method === 'chat.postMessage');
    expect(dmCall?.payload).toMatchObject({ channel: ws.teammateSlackId });
    expect(JSON.stringify(dmCall?.payload)).toContain('does not transfer approval authority');

    const teammateQueue = await buildHubNeedsYou(ws.teammateUserId, 10);
    expect(teammateQueue.items.some((item) => item.kind === 'context_request')).toBe(true);
    expect(
      teammateQueue.items.some(
        (item) => item.kind === 'review' && item.claimId === seeded.reviewClaimId,
      ),
    ).toBe(false);
  });

  it('advances hub.since_seen_through when clicking Mark caught up', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'hm5');
    const now = new Date('2026-12-29T16:00:00.000Z');
    const newest = '2026-12-29T15:55:00.000Z';
    const slack = new MockSlackClient();

    const token = signAppHomeToken(
      { kind: 'since_seen', userId: ws.ownerUserId, through: newest },
      now.getTime(),
    );
    const res = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.sinceMarkCaughtUp,
      value: token,
      slackClient: slack,
      now,
    });
    expect(res.ok).toBe(true);

    const [hubRow] = await db
      .select({ seenThrough: schema.hub.sinceSeenThrough })
      .from(schema.hub)
      .where(eq(schema.hub.userId, ws.ownerUserId));
    expect(hubRow?.seenThrough?.toISOString()).toBe(newest);
  });
});
