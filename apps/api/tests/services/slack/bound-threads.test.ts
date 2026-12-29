/**
 * `@docket/api` — integration tests for opt-in bidirectional Slack bound threads.
 */
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient, type SlackPostMessageInput } from '@docket/integrations';

import { ProductRequiredError } from '../../../src/error';
import { SlackFeatureDeferredError } from '../../../src/lib/slack-entitlements';
import {
  buildBoundThreadMessageKey,
  disableBoundThread,
  enableBoundThread,
  getBoundThreadByChannelThread,
  getBoundThreadForTask,
  ingestBoundThreadReply,
  publishTaskUpdateToBoundThread,
  type BoundThreadMode,
} from '../../../src/services/slack/bound-threads';
import {
  clearDocketPro,
  getDb,
  grantDocketPro,
  one,
  seedTask,
  seedTaskAccessOrg,
} from '../../support/routes-harness';

interface SeededBoundContext {
  readonly orgId: string;
  readonly teamId: string;
  readonly taskId: string;
  readonly actorId: string;
  readonly integrationId: string;
  readonly slackTeamId: string;
  readonly channelId: string;
  readonly threadTs: string;
}

describe('Slack bound threads', () => {
  let schema!: typeof DbModule;
  let db!: typeof DbModule.db;

  beforeAll(async () => {
    schema = await getDb();
    db = schema.db;
  });

  async function seedContext(paid = true): Promise<SeededBoundContext> {
    const { orgId, teamId, humanActorId, statusId } = await seedTaskAccessOrg(db, schema, 'manage');
    if (paid) await grantDocketPro(db, schema, orgId);
    else await clearDocketPro(db, schema, orgId);
    const taskRow = await seedTask(db, schema, statusId, {
      organizationId: orgId,
      teamId,
      title: 'Launch readiness incident',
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
      teamId,
      taskId: taskRow.id,
      actorId: humanActorId,
      integrationId: intg.id,
      slackTeamId: `T-${orgId.slice(-6)}`,
      channelId: 'C-INCIDENTS',
      threadTs: '1766944800.000100',
    };
  }

  async function bind(ctx: SeededBoundContext, mode?: BoundThreadMode, isSlackConnect?: boolean) {
    return enableBoundThread(
      {
        organizationId: ctx.orgId,
        integrationId: ctx.integrationId,
        taskId: ctx.taskId,
        teamId: ctx.slackTeamId,
        channelId: ctx.channelId,
        threadTs: ctx.threadTs,
        enabledBy: ctx.actorId,
        ...(mode ? { mode } : {}),
        ...(isSlackConnect !== undefined ? { isSlackConnect } : {}),
      },
      db,
    );
  }

  async function taskComments(ctx: SeededBoundContext) {
    return db
      .select()
      .from(schema.comment)
      .where(
        and(
          eq(schema.comment.organizationId, ctx.orgId),
          eq(schema.comment.subjectType, 'task'),
          eq(schema.comment.subjectId, ctx.taskId),
        ),
      );
  }

  describe('entitlements and opt-in lifecycle', () => {
    it('rejects enabling bound threads for a Free org and allows Paid orgs', async () => {
      const free = await seedContext(false);
      await expect(bind(free)).rejects.toBeInstanceOf(ProductRequiredError);

      const paid = await seedContext(true);
      const binding = await bind(paid);
      expect(binding.mode).toBe('explicit_only');
      expect(binding.isSlackConnect).toBe(false);
      expect(await getBoundThreadForTask(paid.orgId, paid.taskId, db)).toMatchObject({
        id: binding.id,
        mode: 'explicit_only',
      });
      expect(
        await getBoundThreadByChannelThread(paid.slackTeamId, paid.channelId, paid.threadTs, db),
      ).toMatchObject({ id: binding.id });

      const updated = await bind(paid, 'mirror_all_replies', true);
      expect(updated.id).toBe(binding.id);
      expect(updated.mode).toBe('mirror_all_replies');
      expect(updated.isSlackConnect).toBe(true);
    });

    it('rejects outbound and inbound sync when an existing bound thread org drops to Free', async () => {
      const ctx = await seedContext(true);
      await bind(ctx, 'mirror_all_replies');
      await clearDocketPro(db, schema, ctx.orgId);

      const slack = new MockSlackClient();
      await expect(
        publishTaskUpdateToBoundThread(
          {
            kind: 'status_transition',
            organizationId: ctx.orgId,
            taskId: ctx.taskId,
            toStatus: 'In progress',
          },
          { slackClient: slack, database: db },
        ),
      ).rejects.toBeInstanceOf(ProductRequiredError);
      expect(slack.calls).toHaveLength(0);

      await expect(
        ingestBoundThreadReply(
          {
            teamId: ctx.slackTeamId,
            channelId: ctx.channelId,
            threadTs: ctx.threadTs,
            messageTs: '1766944810.000200',
            text: 'Downgraded reply',
            authorSlackUserId: 'U-EXT-DOWN',
            trigger: 'plain_reply',
          },
          { database: db },
        ),
      ).rejects.toBeInstanceOf(ProductRequiredError);

      // Disabling remains available even without an active paid plan.
      expect(
        await disableBoundThread({ organizationId: ctx.orgId, taskId: ctx.taskId }, db),
      ).toEqual({ disabled: true, removedCount: 1 });
      expect(await getBoundThreadForTask(ctx.orgId, ctx.taskId, db)).toBeNull();
    });

    it('keeps bound threads disabled by default on ordinary tasks', async () => {
      const ctx = await seedContext(false);
      const slack = new MockSlackClient();
      expect(await getBoundThreadForTask(ctx.orgId, ctx.taskId, db)).toBeNull();
      expect(
        await getBoundThreadByChannelThread(ctx.slackTeamId, ctx.channelId, ctx.threadTs, db),
      ).toBeNull();

      expect(
        await publishTaskUpdateToBoundThread(
          {
            kind: 'status_transition',
            organizationId: ctx.orgId,
            taskId: ctx.taskId,
            toStatus: 'Done',
          },
          { slackClient: slack, database: db },
        ),
      ).toEqual({ published: false, reason: 'not_bound' });
      expect(slack.calls).toHaveLength(0);

      expect(
        await ingestBoundThreadReply(
          {
            teamId: ctx.slackTeamId,
            channelId: ctx.channelId,
            threadTs: ctx.threadTs,
            messageTs: '1766944801.000200',
            text: 'Ordinary reply',
            authorSlackUserId: 'U-ORDINARY',
            trigger: 'reaction',
          },
          { database: db },
        ),
      ).toEqual({ synced: false, reason: 'not_bound' });
    });
  });

  describe('outbound filtering and Slack Connect guard', () => {
    it('blocks unmarked internal comments and posts shared comments, status, deliverable, and milestone updates', async () => {
      const ctx = await seedContext(true);
      await bind(ctx);
      const slack = new MockSlackClient();

      expect(
        await publishTaskUpdateToBoundThread(
          {
            kind: 'comment',
            organizationId: ctx.orgId,
            taskId: ctx.taskId,
            body: 'Private internal note',
          },
          { slackClient: slack, database: db },
        ),
      ).toEqual({ published: false, reason: 'internal_comment' });
      expect(
        await publishTaskUpdateToBoundThread(
          {
            kind: 'comment',
            organizationId: ctx.orgId,
            taskId: ctx.taskId,
            body: 'Explicitly private note',
            shareToSlack: false,
          },
          { slackClient: slack, database: db },
        ),
      ).toEqual({ published: false, reason: 'internal_comment' });
      expect(slack.calls).toHaveLength(0);

      const statusRes = await publishTaskUpdateToBoundThread(
        {
          kind: 'status_transition',
          organizationId: ctx.orgId,
          taskId: ctx.taskId,
          taskKey: 'DKT-142',
          taskTitle: 'Launch readiness incident',
          fromStatus: 'Todo',
          toStatus: 'In progress',
          actorName: 'Priya',
          openUrl: `https://docket.test/orgs/${ctx.orgId}/tasks/${ctx.taskId}`,
        },
        { slackClient: slack, database: db },
      );
      const deliverableRes = await publishTaskUpdateToBoundThread(
        {
          kind: 'deliverable_attached',
          organizationId: ctx.orgId,
          taskId: ctx.taskId,
          taskKey: 'DKT-142',
          deliverableTitle: 'Postmortem PDF',
          deliverableUrl: 'https://docket.test/deliverables/1',
          actorName: 'Priya',
        },
        { slackClient: slack, database: db },
      );
      const milestoneRes = await publishTaskUpdateToBoundThread(
        {
          kind: 'milestone_changed',
          organizationId: ctx.orgId,
          taskId: ctx.taskId,
          taskKey: 'DKT-142',
          previousMilestoneName: 'Beta',
          milestoneName: 'GA',
          actorName: 'Priya',
        },
        { slackClient: slack, database: db },
      );
      const sharedCommentRes = await publishTaskUpdateToBoundThread(
        {
          kind: 'comment',
          organizationId: ctx.orgId,
          taskId: ctx.taskId,
          taskKey: 'DKT-142',
          body: 'Shipped fix <!channel> for review',
          shareToSlack: true,
          actorName: 'Priya',
        },
        { slackClient: slack, database: db },
      );

      expect([
        statusRes.published,
        deliverableRes.published,
        milestoneRes.published,
        sharedCommentRes.published,
      ]).toEqual([true, true, true, true]);
      expect(slack.calls).toHaveLength(4);
      const postedTexts = slack.calls.map((call) => (call.payload as SlackPostMessageInput).text);
      expect(postedTexts[0]).toContain('Todo');
      expect(postedTexts[0]).toContain('In progress');
      expect(postedTexts[1]).toContain('Postmortem PDF');
      expect(postedTexts[2]).toContain('Beta');
      expect(postedTexts[2]).toContain('GA');
      expect(postedTexts[3]).toContain('[channel]');
      expect(postedTexts[3]).not.toContain('<!channel>');
    });

    it('hard-blocks outbound updates on Slack Connect bindings', async () => {
      const ctx = await seedContext(true);
      await bind(ctx, 'explicit_only', true);
      const slack = new MockSlackClient();
      await expect(
        publishTaskUpdateToBoundThread(
          {
            kind: 'comment',
            organizationId: ctx.orgId,
            taskId: ctx.taskId,
            body: 'External customer update',
            shareToSlack: true,
          },
          { slackClient: slack, database: db },
        ),
      ).rejects.toBeInstanceOf(SlackFeatureDeferredError);
      expect(slack.calls).toHaveLength(0);
    });
  });

  describe('inbound filtering, provenance, attribution, and idempotency', () => {
    it('ignores plain replies in explicit_only mode and syncs reaction and shortcut triggers', async () => {
      const ctx = await seedContext(true);
      await bind(ctx, 'explicit_only');

      const plain = await ingestBoundThreadReply(
        {
          teamId: ctx.slackTeamId,
          channelId: ctx.channelId,
          threadTs: ctx.threadTs,
          messageTs: '1766944900.000100',
          text: 'Ambient chatter',
          authorSlackUserId: 'U-SPEAKER-1',
          authorDisplayName: 'Alex External',
          trigger: 'plain_reply',
        },
        { database: db },
      );
      expect(plain).toEqual({ synced: false, reason: 'explicit_only_ignored' });

      const viaReaction = await ingestBoundThreadReply(
        {
          teamId: ctx.slackTeamId,
          channelId: ctx.channelId,
          threadTs: ctx.threadTs,
          messageTs: '1766944901.000100',
          text: 'Captured via reaction <!channel> <https://evil.example|click>',
          authorSlackUserId: 'U-SPEAKER-1',
          authorDisplayName: 'Alex External',
          channelName: 'incidents',
          permalink: 'https://slack.example/archives/C-INCIDENTS/p1766944901000100',
          trigger: 'reaction',
        },
        { database: db },
      );
      expect(viaReaction.synced).toBe(true);
      if (!viaReaction.synced) return;
      expect(viaReaction.deduplicated).toBe(false);
      expect(viaReaction.authorActorId).toBeNull();
      expect(viaReaction.sourcePersonReferenceId).toBeTruthy();
      expect(viaReaction.wrappedText).toContain('<docket:external');
      expect(viaReaction.wrappedText).toContain('</docket:external>');
      expect(viaReaction.wrappedText).toContain('[channel]');
      expect(viaReaction.wrappedText).not.toContain('<!channel>');
      expect(viaReaction.wrappedText).toContain('&lt;https://evil.example|click&gt;');

      const viaShortcut = await ingestBoundThreadReply(
        {
          teamId: ctx.slackTeamId,
          channelId: ctx.channelId,
          threadTs: ctx.threadTs,
          messageTs: '1766944902.000100',
          text: 'Captured via shortcut',
          authorSlackUserId: 'U-SPEAKER-2',
          authorDisplayName: 'Jordan Guest',
          trigger: 'shortcut',
        },
        { database: db },
      );
      expect(viaShortcut.synced).toBe(true);
      if (!viaShortcut.synced) return;
      expect(viaShortcut.deduplicated).toBe(false);
      expect(await taskComments(ctx)).toHaveLength(2);
    });

    it('syncs plain replies in mirror_all_replies mode, preserves unlinked source-person attribution, and deduplicates retries', async () => {
      const ctx = await seedContext(true);
      await bind(ctx, 'mirror_all_replies');
      const actorsBefore = await db
        .select({ id: schema.actor.id })
        .from(schema.actor)
        .where(eq(schema.actor.organizationId, ctx.orgId));

      const payload = {
        teamId: ctx.slackTeamId,
        channelId: ctx.channelId,
        threadTs: ctx.threadTs,
        messageTs: '1766945000.000100',
        text: 'Investigating latency spike on eu-west',
        authorSlackUserId: 'U-UNLINKED-9',
        authorDisplayName: 'Taylor Vendor',
        channelName: 'incidents',
        trigger: 'plain_reply' as const,
      };
      const first = await ingestBoundThreadReply(payload, { database: db });
      const retry = await ingestBoundThreadReply(payload, { database: db });

      expect(first.synced && retry.synced).toBe(true);
      if (!first.synced || !retry.synced) return;
      expect(first.deduplicated).toBe(false);
      expect(retry.deduplicated).toBe(true);
      expect(retry.commentId).toBe(first.commentId);
      expect(retry.messageKey).toBe(
        buildBoundThreadMessageKey(ctx.slackTeamId, ctx.channelId, payload.messageTs),
      );
      expect(first.authorActorId).toBeNull();
      expect(first.sourcePersonReferenceId).toBeTruthy();

      expect(
        await db
          .select({ id: schema.actor.id })
          .from(schema.actor)
          .where(eq(schema.actor.organizationId, ctx.orgId)),
      ).toHaveLength(actorsBefore.length);
      expect(
        await db
          .select({ id: schema.invitation.id })
          .from(schema.invitation)
          .where(eq(schema.invitation.organizationId, ctx.orgId)),
      ).toHaveLength(0);

      const [sourceRef] = await db
        .select()
        .from(schema.sourcePersonReference)
        .where(eq(schema.sourcePersonReference.id, first.sourcePersonReferenceId ?? ''));
      expect(sourceRef).toMatchObject({
        organizationId: ctx.orgId,
        subjectType: 'comment',
        subjectId: first.commentId,
        field: 'author',
        actorId: null,
        sourceDisplayName: 'Taylor Vendor',
      });

      const comments = await taskComments(ctx);
      expect(comments).toHaveLength(1);
      expect(comments[0]?.authorId).toBeNull();
      expect(comments[0]?.body).toBe(first.wrappedText);
    });

    it('suppresses bot_id, bot_message subtype, and self-bot echoes', async () => {
      const ctx = await seedContext(true);
      await bind(ctx, 'mirror_all_replies');
      const base = { teamId: ctx.slackTeamId, channelId: ctx.channelId, threadTs: ctx.threadTs };

      expect(
        await ingestBoundThreadReply(
          {
            ...base,
            messageTs: '1766945100.000100',
            text: 'Bot id',
            authorSlackUserId: 'U-BOT',
            botId: 'B-123',
            trigger: 'plain_reply',
          },
          { database: db },
        ),
      ).toEqual({ synced: false, reason: 'bot_echo' });
      expect(
        await ingestBoundThreadReply(
          {
            ...base,
            messageTs: '1766945101.000100',
            text: 'Subtype',
            authorSlackUserId: 'U-BOT-2',
            subtype: 'bot_message',
            trigger: 'reaction',
          },
          { database: db },
        ),
      ).toEqual({ synced: false, reason: 'bot_echo' });
      expect(
        await ingestBoundThreadReply(
          {
            ...base,
            messageTs: '1766945102.000100',
            text: 'Self echo',
            authorSlackUserId: 'U-DOCKET-BOT',
            trigger: 'plain_reply',
          },
          { ownBotUserId: 'U-DOCKET-BOT', database: db },
        ),
      ).toEqual({ synced: false, reason: 'bot_echo' });
      expect(
        await ingestBoundThreadReply(
          {
            ...base,
            messageTs: '1766945103.000100',
            text: 'Envelope',
            authorSlackUserId: 'U-HUMAN',
            rawEvent: { event: { bot_id: 'B-ENV', text: 'Envelope' } },
            trigger: 'plain_reply',
          },
          { database: db },
        ),
      ).toEqual({ synced: false, reason: 'bot_echo' });
      expect(await taskComments(ctx)).toHaveLength(0);
    });
  });
});
