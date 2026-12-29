/**
 * `@docket/api` — inbound sync, provenance, attribution, and idempotency tests for Slack bound threads.
 */
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import {
  buildBoundThreadMessageKey,
  enableBoundThread,
  ingestBoundThreadReply,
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

describe('Slack bound threads inbound sync', () => {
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

  describe('inbound filtering, provenance, attribution, and idempotency', () => {
    it('returns not_bound for ordinary tasks without bindings', async () => {
      const ctx = await seedContext(false);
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

      // Organization mismatch on inbound reply returns not_bound.
      expect(
        await ingestBoundThreadReply(
          {
            ...base,
            organizationId: 'org_other',
            messageTs: '1766945104.000100',
            text: 'Cross-org',
            authorSlackUserId: 'U-CROSS',
            trigger: 'plain_reply',
          },
          { database: db },
        ),
      ).toEqual({ synced: false, reason: 'not_bound' });

      // Bare rawEvent (without envelope wrapper) bot echo is caught.
      expect(
        await ingestBoundThreadReply(
          {
            ...base,
            messageTs: '1766945105.000100',
            text: 'Bare raw bot',
            authorSlackUserId: 'U-HUMAN',
            rawEvent: { bot_id: 'B-BARE' },
            trigger: 'plain_reply',
          },
          { database: db },
        ),
      ).toEqual({ synced: false, reason: 'bot_echo' });

      // Missing authorDisplayName, valid avatarUrl, linked actorId, and recordActivityEvent: false.
      const linkedExt = one(
        await db
          .insert(schema.externalActor)
          .values({
            organizationId: ctx.orgId,
            integrationId: ctx.integrationId,
            externalId: 'U-LINKED-1',
            displayName: 'Linked User',
            actorId: ctx.actorId,
          })
          .returning({ id: schema.externalActor.id }),
      );
      expect(linkedExt.id).toBeTruthy();

      const syncedLinked = await ingestBoundThreadReply(
        {
          ...base,
          messageTs: '1766945106.000100',
          text: 'From linked human',
          authorSlackUserId: 'U-LINKED-1',
          authorAvatarUrl: 'https://avatars.example/u1.png',
          recordActivityEvent: false,
          trigger: 'plain_reply',
        },
        { database: db },
      );
      expect(syncedLinked).toMatchObject({
        synced: true,
        authorActorId: ctx.actorId,
        activityEventId: null,
      });

      const defaultNamed = await ingestBoundThreadReply(
        {
          ...base,
          messageTs: '1766945107.000100',
          text: 'Unnamed speaker',
          authorSlackUserId: 'U-UNNAMED-1',
          trigger: 'plain_reply',
        },
        { database: db },
      );
      expect(defaultNamed.synced).toBe(true);
    });
  });
});
