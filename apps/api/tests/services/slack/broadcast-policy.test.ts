/**
 * `@docket/api` — unit and DB tests for the deterministic 6-step Anchor Card broadcast policy.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import {
  BURST_WINDOW_MS,
  STALENESS_MS,
  countRecentBroadcasts,
  evaluateAnchorCardBroadcast,
  resolveUserBroadcastChoice,
  type AnchorCardBroadcastInput,
} from '../../../src/services/slack/broadcast-policy';
import { getDb, one, seedBaseOrg, seedTask } from '../../support/routes-harness';

const NOW_MS = Date.parse('2026-12-29T12:00:00.000Z');

function baseInput(overrides: Partial<AnchorCardBroadcastInput> = {}): AnchorCardBroadcastInput {
  return {
    isPersonalWorkspace: false,
    visibility: 'public',
    destinationOrganizationId: 'org_1',
    channelLinkedOrganizationId: 'org_1',
    channelBroadcastMode: 'contextual',
    channelIsBoundToDestination: false,
    isThreadReply: false,
    messageTimestampMs: NOW_MS - 5 * 60 * 1000,
    nowMs: NOW_MS,
    newerChannelMessageCount: 0,
    recentBroadcastCount: 0,
    capturerActorId: 'actor_alice',
    assigneeActorId: 'actor_alice',
    priority: 'medium',
    ...overrides,
  };
}

describe('evaluateAnchorCardBroadcast', () => {
  describe('Rule 1: privacy block', () => {
    it('blocks and locks broadcast for a personal workspace', () => {
      const decision = evaluateAnchorCardBroadcast(
        baseInput({
          isPersonalWorkspace: true,
          channelBroadcastMode: 'always_broadcast',
          channelIsBoundToDestination: true,
          priority: 'urgent',
        }),
      );
      expect(decision).toEqual({
        broadcast: false,
        disabled: true,
        mode: 'ephemeral_or_private_thread',
        rule: 'privacy_block',
        reason: 'Unchecked: personal workspace',
      });
      expect(resolveUserBroadcastChoice(decision, true)).toBe(false);
    });

    it('blocks and locks broadcast for a private-visibility record', () => {
      const decision = evaluateAnchorCardBroadcast(
        baseInput({
          visibility: 'private',
          channelBroadcastMode: 'always_broadcast',
          priority: 'high',
        }),
      );
      expect(decision).toEqual({
        broadcast: false,
        disabled: true,
        mode: 'ephemeral_or_private_thread',
        rule: 'privacy_block',
        reason: 'Unchecked: private record',
      });
      expect(resolveUserBroadcastChoice(decision, true)).toBe(false);
    });

    it('blocks and locks broadcast when org mismatches the channel linked org', () => {
      const decision = evaluateAnchorCardBroadcast(
        baseInput({
          destinationOrganizationId: 'org_secret',
          channelLinkedOrganizationId: 'org_public',
          channelBroadcastMode: 'always_broadcast',
        }),
      );
      expect(decision).toEqual({
        broadcast: false,
        disabled: true,
        mode: 'ephemeral_or_private_thread',
        rule: 'privacy_block',
        reason: 'Unchecked: workspace does not match this channel',
      });
      expect(resolveUserBroadcastChoice(decision, true)).toBe(false);
    });

    it('blocks and locks broadcast when channel has no linked org', () => {
      const decision = evaluateAnchorCardBroadcast(
        baseInput({
          channelLinkedOrganizationId: null,
          channelBroadcastMode: 'always_broadcast',
        }),
      );
      expect(decision.rule).toBe('privacy_block');
      expect(decision.disabled).toBe(true);
      expect(decision.broadcast).toBe(false);
      expect(decision.mode).toBe('ephemeral_or_private_thread');
      expect(resolveUserBroadcastChoice(decision, true)).toBe(false);
    });
  });

  describe('Rule 2: channel admin override', () => {
    it('forces thread reply when channel is set to always_thread', () => {
      const decision = evaluateAnchorCardBroadcast(
        baseInput({
          channelBroadcastMode: 'always_thread',
          channelIsBoundToDestination: true,
          priority: 'urgent',
          assigneeActorId: 'actor_bob',
        }),
      );
      expect(decision).toEqual({
        broadcast: false,
        disabled: false,
        mode: 'thread_reply',
        rule: 'channel_override',
        reason: 'Unchecked: channel is set to always thread',
      });
      expect(resolveUserBroadcastChoice(decision, true)).toBe(true);
    });

    it('forces broadcast when channel is set to always_broadcast on a shared public org', () => {
      const decision = evaluateAnchorCardBroadcast(
        baseInput({
          channelBroadcastMode: 'always_broadcast',
          isThreadReply: true,
          messageTimestampMs: NOW_MS - STALENESS_MS - 60_000,
          newerChannelMessageCount: 12,
          recentBroadcastCount: 5,
        }),
      );
      expect(decision).toEqual({
        broadcast: true,
        disabled: false,
        mode: 'reply_broadcast',
        rule: 'channel_override',
        reason: 'Checked: channel is set to always broadcast',
      });
      expect(resolveUserBroadcastChoice(decision, false)).toBe(false);
    });
  });

  describe('Rule 3: thread depth and staleness guard', () => {
    it('keeps captures inside an existing thread in-thread', () => {
      const decision = evaluateAnchorCardBroadcast(
        baseInput({
          isThreadReply: true,
          channelIsBoundToDestination: true,
          priority: 'urgent',
        }),
      );
      expect(decision.broadcast).toBe(false);
      expect(decision.disabled).toBe(false);
      expect(decision.mode).toBe('thread_reply');
      expect(decision.rule).toBe('thread_depth_or_staleness');
      expect(decision.reason).toBe('Unchecked: captured inside a thread');
    });

    it('allows broadcast at exactly the 2-hour boundary and blocks at 2h + 1ms', () => {
      const atBoundary = evaluateAnchorCardBroadcast(
        baseInput({
          messageTimestampMs: NOW_MS - STALENESS_MS,
          channelIsBoundToDestination: true,
        }),
      );
      expect(atBoundary.broadcast).toBe(true);
      expect(atBoundary.rule).toBe('contextual_broadcast');

      const stale = evaluateAnchorCardBroadcast(
        baseInput({
          messageTimestampMs: NOW_MS - STALENESS_MS - 1,
          channelIsBoundToDestination: true,
        }),
      );
      expect(stale.broadcast).toBe(false);
      expect(stale.disabled).toBe(false);
      expect(stale.mode).toBe('thread_reply');
      expect(stale.rule).toBe('thread_depth_or_staleness');
      expect(stale.reason).toBe('Unchecked: source message is older than 2 hours');
    });

    it('allows broadcast with 4 newer messages and blocks with 5 newer messages', () => {
      const fourNewer = evaluateAnchorCardBroadcast(
        baseInput({
          newerChannelMessageCount: 4,
          priority: 'high',
        }),
      );
      expect(fourNewer.broadcast).toBe(true);
      expect(fourNewer.rule).toBe('contextual_broadcast');

      const fiveNewer = evaluateAnchorCardBroadcast(
        baseInput({
          newerChannelMessageCount: 5,
          priority: 'high',
        }),
      );
      expect(fiveNewer.broadcast).toBe(false);
      expect(fiveNewer.disabled).toBe(false);
      expect(fiveNewer.mode).toBe('thread_reply');
      expect(fiveNewer.rule).toBe('thread_depth_or_staleness');
      expect(fiveNewer.reason).toBe('Unchecked: 5 or more newer messages below this capture');
    });
  });

  describe('Rule 4: burst cooldown', () => {
    it('allows broadcast after 1 recent broadcast and demotes at 2 recent broadcasts', () => {
      const oneRecent = evaluateAnchorCardBroadcast(
        baseInput({
          recentBroadcastCount: 1,
          channelIsBoundToDestination: true,
        }),
      );
      expect(oneRecent.broadcast).toBe(true);
      expect(oneRecent.rule).toBe('contextual_broadcast');

      const twoRecent = evaluateAnchorCardBroadcast(
        baseInput({
          recentBroadcastCount: 2,
          channelIsBoundToDestination: true,
          priority: 'urgent',
        }),
      );
      expect(twoRecent).toEqual({
        broadcast: false,
        disabled: false,
        mode: 'thread_reply',
        rule: 'burst_cooldown',
        reason: 'Unchecked: burst cooldown active',
      });
    });
  });

  describe('Rule 5: contextual broadcast', () => {
    it('broadcasts a fresh top-level capture in a bound channel', () => {
      const decision = evaluateAnchorCardBroadcast(
        baseInput({ channelIsBoundToDestination: true }),
      );
      expect(decision).toEqual({
        broadcast: true,
        disabled: false,
        mode: 'reply_broadcast',
        rule: 'contextual_broadcast',
        reason: 'Checked: fresh request in bound channel',
      });
    });

    it('broadcasts when assignee differs from capturer (handoff)', () => {
      const decision = evaluateAnchorCardBroadcast(
        baseInput({
          capturerActorId: 'actor_alice',
          assigneeActorId: 'actor_priya',
        }),
      );
      expect(decision).toEqual({
        broadcast: true,
        disabled: false,
        mode: 'reply_broadcast',
        rule: 'contextual_broadcast',
        reason: 'Checked: assigned to a teammate',
      });
    });

    it('broadcasts for high and urgent priority tasks', () => {
      const high = evaluateAnchorCardBroadcast(baseInput({ priority: 'high' }));
      expect(high.broadcast).toBe(true);
      expect(high.mode).toBe('reply_broadcast');
      expect(high.rule).toBe('contextual_broadcast');

      const urgent = evaluateAnchorCardBroadcast(baseInput({ priority: 'urgent' }));
      expect(urgent.broadcast).toBe(true);
      expect(urgent.mode).toBe('reply_broadcast');
      expect(urgent.rule).toBe('contextual_broadcast');
    });
  });

  describe('Rule 6: default fallback', () => {
    it('defaults to thread reply for self-assigned standard priority in an unbound channel', () => {
      for (const priority of ['medium', 'low', 'none'] as const) {
        const decision = evaluateAnchorCardBroadcast(baseInput({ priority }));
        expect(decision).toEqual({
          broadcast: false,
          disabled: false,
          mode: 'thread_reply',
          rule: 'default_fallback',
          reason: 'Unchecked: unbound channel with standard priority',
        });
      }
    });

    it('defaults to thread reply for unassigned standard priority in an unbound channel', () => {
      const decision = evaluateAnchorCardBroadcast(baseInput({ assigneeActorId: null }));
      expect(decision.broadcast).toBe(false);
      expect(decision.disabled).toBe(false);
      expect(decision.mode).toBe('thread_reply');
      expect(decision.rule).toBe('default_fallback');
    });
  });
});

describe('countRecentBroadcasts', () => {
  let schema!: typeof DbModule;
  let db!: typeof DbModule.db;

  beforeAll(async () => {
    schema = await getDb();
    db = schema.db;
  });

  it('counts only broadcast Anchor Cards in the same channel at or after the 10-minute cutoff', async () => {
    const { orgId, teamId, humanActorId, statusId } = await seedBaseOrg(db, schema);
    const createdTask = await seedTask(db, schema, statusId, {
      organizationId: orgId,
      teamId,
      title: 'Check booth manifest',
      state: 'todo',
    });
    const taskId = createdTask.id;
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

    const teamIdSlack = 'T-BROADCAST';
    const channelId = 'C-EVENTS';
    const now = new Date('2026-12-29T12:00:00.000Z');
    const nowMs = now.getTime();
    const atCutoff = new Date(nowMs - BURST_WINDOW_MS);
    const beforeCutoff = new Date(nowMs - BURST_WINDOW_MS - 1);

    await db.insert(schema.slackAnchorCard).values([
      {
        organizationId: orgId,
        integrationId: intg.id,
        taskId,
        teamId: teamIdSlack,
        channelId,
        sourceMessageTs: '1700000001.000100',
        anchorMessageTs: '1700000001.000200',
        isBroadcast: true,
        createdAt: atCutoff,
      },
      {
        organizationId: orgId,
        integrationId: intg.id,
        taskId,
        teamId: teamIdSlack,
        channelId,
        sourceMessageTs: '1700000002.000100',
        anchorMessageTs: '1700000002.000200',
        isBroadcast: true,
        createdAt: new Date(nowMs - 2 * 60 * 1000),
      },
      {
        organizationId: orgId,
        integrationId: intg.id,
        taskId,
        teamId: teamIdSlack,
        channelId,
        sourceMessageTs: '1700000003.000100',
        anchorMessageTs: '1700000003.000200',
        isBroadcast: true,
        createdAt: beforeCutoff,
      },
      {
        organizationId: orgId,
        integrationId: intg.id,
        taskId,
        teamId: teamIdSlack,
        channelId,
        sourceMessageTs: '1700000004.000100',
        anchorMessageTs: '1700000004.000200',
        isBroadcast: false,
        createdAt: new Date(nowMs - 1 * 60 * 1000),
      },
      {
        organizationId: orgId,
        integrationId: intg.id,
        taskId,
        teamId: teamIdSlack,
        channelId: 'C-OTHER',
        sourceMessageTs: '1700000005.000100',
        anchorMessageTs: '1700000005.000200',
        isBroadcast: true,
        createdAt: new Date(nowMs - 1 * 60 * 1000),
      },
    ]);

    const recent = await countRecentBroadcasts({ teamId: teamIdSlack, channelId, nowMs }, db);
    expect(recent).toBe(2);

    const otherChannel = await countRecentBroadcasts(
      { teamId: teamIdSlack, channelId: 'C-OTHER', nowMs },
      db,
    );
    expect(otherChannel).toBe(1);

    const stored = await db
      .select()
      .from(schema.slackAnchorCard)
      .where(eq(schema.slackAnchorCard.channelId, channelId));
    expect(stored).toHaveLength(4);
  });
});
