/**
 * `@docket/api` — live `slack_thread` attachment reads, permission-gated replies, and unlinking.
 */
import { resourceChange } from '../../content/resource-activity';
import { account, attachment, db, integration, task, type Database } from '@docket/db';
import {
  isSlackRateLimitError,
  RealSlackClient,
  SlackApiError,
  type SlackClient,
  type SlackThreadMessage,
} from '@docket/integrations';
import type { WorkResourceSubjectType } from '@docket/work/attachment-contract';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { authorizeResourceSubject } from '../../content/resource-subject';
import {
  ApiError,
  CapabilityError,
  NotFoundError,
  RateLimitedError,
  ValidationError,
} from '../../error';
import { unsealCredential } from '../../lib/credentials';
import { assertSlackFeatureAllowed } from '../../lib/slack-entitlements';
import { stripSlackControlTokens, wrapUntrustedSlackContent } from '../../lib/slack-untrusted';
import { recordTaskChanges } from '../../lib/task-audit';
import {
  assertApprovedSlackConnectOutbound,
  proposeSlackConnectOutboundReply,
} from './athena-assistant';
import {
  formatSlackTs,
  SlackThreadAttachmentMetadata,
  type FetchSlackThreadMessagesInput,
  type ReplyToSlackThreadInput,
  type SlackThreadMessageOut,
  type SlackThreadProposalOut,
  type SlackThreadReadOut,
  type SlackThreadReplyOut,
  type SlackThreadUnlinkOut,
  type UnlinkSlackThreadInput,
} from './capture-types';

interface ResolvedClient {
  readonly client: SlackClient;
  readonly hasToken: boolean;
}

interface ReplyEligibility {
  readonly canReply: boolean;
  readonly replyBlockedReason: string | null;
}

function parseThreadMetadata(row: typeof attachment.$inferSelect): SlackThreadAttachmentMetadata {
  const parsed = SlackThreadAttachmentMetadata.safeParse(row.metadata);
  if (!parsed.success) {
    throw new ApiError(500, 'internal', 'This Slack thread attachment is missing metadata.');
  }
  return parsed.data;
}

async function loadSlackThreadAttachment(
  database: Database,
  orgId: string,
  attachmentId: string,
): Promise<typeof attachment.$inferSelect> {
  const [row] = await database
    .select()
    .from(attachment)
    .where(
      and(
        eq(attachment.id, attachmentId),
        eq(attachment.organizationId, orgId),
        eq(attachment.kind, 'slack_thread'),
        isNull(attachment.archivedAt),
      ),
    )
    .limit(1);
  if (!row) throw new NotFoundError('Slack thread attachment not found');
  return row;
}

async function resolveSlackClientForUser(
  database: Database,
  orgId: string,
  userId: string,
  integrationId: string | null,
  teamId: string,
): Promise<ResolvedClient> {
  const candidateAccounts = await database
    .select({ accountId: account.accountId, accessToken: account.accessToken })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, 'slack')))
    .orderBy(asc(account.createdAt));

  const userTokenRow = candidateAccounts.find(
    (entry) => entry.accountId && !entry.accountId.startsWith('bot:') && entry.accessToken,
  );
  if (userTokenRow?.accessToken) {
    return {
      client: new RealSlackClient({ token: unsealCredential(userTokenRow.accessToken) }),
      hasToken: true,
    };
  }
  if (integrationId) {
    const [intg] = await database
      .select({ connection: integration.connection })
      .from(integration)
      .where(and(eq(integration.id, integrationId), eq(integration.organizationId, orgId)))
      .limit(1);
    const botKey = `bot:${teamId}`;
    const botAccount = candidateAccounts.find(
      (entry) => entry.accountId === botKey && entry.accessToken,
    );
    if (intg && botAccount?.accessToken) {
      return {
        client: new RealSlackClient({ token: unsealCredential(botAccount.accessToken) }),
        hasToken: true,
      };
    }
  }
  return { client: new RealSlackClient({ token: '' }), hasToken: false };
}

function mapSlackApiError(error: unknown, fallbackMessage: string): never {
  if (isSlackRateLimitError(error)) {
    throw new RateLimitedError(60);
  }
  if (error instanceof SlackApiError) {
    throw new ApiError(502, 'internal', fallbackMessage);
  }
  throw error;
}

function toThreadMessageOut(
  msg: SlackThreadMessage,
  meta: SlackThreadAttachmentMetadata,
): SlackThreadMessageOut {
  const authorId = msg.user ?? msg.botId ?? null;
  const authorName =
    authorId && authorId === meta.authorSlackUserId && meta.authorDisplayName
      ? meta.authorDisplayName
      : authorId
        ? `Slack user ${authorId}`
        : 'Unknown sender';
  return {
    ts: msg.ts,
    threadTs: msg.threadTs ?? null,
    authorId,
    authorName,
    isBot: Boolean(msg.botId),
    text: stripSlackControlTokens(msg.text),
    wrappedText: wrapUntrustedSlackContent(msg.text, {
      teamId: meta.teamId,
      channelId: meta.channelId,
      channelName: meta.channelName,
      messageTs: msg.ts,
      threadTs: meta.threadTs,
      ...(authorId ? { authorId } : {}),
    }),
    sentAt: formatSlackTs(msg.ts),
  };
}

function resolveReplyEligibility(
  isSlackConnect: boolean,
  hasContribute: boolean,
  hasPostingAuthority: boolean,
): ReplyEligibility {
  if (isSlackConnect) {
    return {
      canReply: false,
      replyBlockedReason: 'Replying to Slack Connect threads is not available yet.',
    };
  }
  if (!hasContribute) {
    return {
      canReply: false,
      replyBlockedReason: 'You do not have permission to reply to this thread.',
    };
  }
  if (!hasPostingAuthority) {
    return {
      canReply: false,
      replyBlockedReason: 'Connect your Slack account with posting access to reply here.',
    };
  }
  return { canReply: true, replyBlockedReason: null };
}

async function canContributeSubject(
  database: Database,
  orgId: string,
  actorId: string,
  row: typeof attachment.$inferSelect,
): Promise<boolean> {
  try {
    await authorizeResourceSubject(
      {
        orgId,
        actorId,
        subjectType: row.subjectType as WorkResourceSubjectType,
        subjectId: row.subjectId,
      },
      'contribute',
      database,
    );
    return true;
  } catch (err) {
    if (err instanceof CapabilityError) return false;
    throw err;
  }
}

/**
 * Fetch live Slack replies on demand for one `slack_thread` attachment.
 * Verifies org isolation and host subject view access before reading Slack.
 */
export async function fetchSlackThreadAttachmentMessages(
  input: FetchSlackThreadMessagesInput,
): Promise<SlackThreadReadOut> {
  const database = input.database ?? db;
  const row = await loadSlackThreadAttachment(database, input.orgId, input.attachmentId);
  await authorizeResourceSubject(
    {
      orgId: input.orgId,
      actorId: input.actorId,
      subjectType: row.subjectType as WorkResourceSubjectType,
      subjectId: row.subjectId,
    },
    'view',
    database,
  );
  const meta = parseThreadMetadata(row);
  const hasContribute = await canContributeSubject(database, input.orgId, input.actorId, row);
  const resolved = input.slackClient
    ? { client: input.slackClient, hasToken: true }
    : await resolveSlackClientForUser(
        database,
        input.orgId,
        input.userId,
        row.sourceIntegrationId,
        meta.teamId,
      );
  const hasPostingAuthority = input.hasPostingAuthority ?? resolved.hasToken;
  const replyState = resolveReplyEligibility(
    meta.isSlackConnect,
    hasContribute,
    hasPostingAuthority,
  );
  if (!resolved.hasToken && !input.slackClient) {
    throw new ApiError(
      403,
      'credential_reauth_required',
      'Connect your Slack account in Settings to view thread replies.',
    );
  }
  try {
    const replies = await resolved.client.conversationsReplies({
      channel: meta.channelId,
      ts: meta.threadTs,
      limit: input.limit ?? 50,
    });
    return {
      attachmentId: row.id,
      title: row.title,
      channelId: meta.channelId,
      channelName: meta.channelName,
      teamId: meta.teamId,
      threadTs: meta.threadTs,
      permalink: meta.permalink,
      authorDisplayName: meta.authorDisplayName,
      replyCount: Math.max(meta.replyCount, Math.max(0, replies.messages.length - 1)),
      snippet: meta.snippet,
      isSlackConnect: meta.isSlackConnect,
      canReply: replyState.canReply,
      replyBlockedReason: replyState.replyBlockedReason,
      messages: replies.messages.map((msg) => toThreadMessageOut(msg, meta)),
      hasMore: replies.hasMore,
    };
  } catch (err) {
    mapSlackApiError(err, 'Slack thread replies could not be loaded right now. Try again shortly.');
  }
}

/**
 * Post a reply to a linked Slack thread from the Docket thread drawer.
 * Rejects Slack Connect channels in Phases 1–3 and callers lacking posting authority.
 */
export async function replyToSlackThreadAttachment(
  input: ReplyToSlackThreadInput,
): Promise<SlackThreadReplyOut> {
  const database = input.database ?? db;
  const row = await loadSlackThreadAttachment(database, input.orgId, input.attachmentId);
  await authorizeResourceSubject(
    {
      orgId: input.orgId,
      actorId: input.actorId,
      subjectType: row.subjectType as WorkResourceSubjectType,
      subjectId: row.subjectId,
    },
    'contribute',
    database,
  );
  const meta = parseThreadMetadata(row);
  const cleanedText = stripSlackControlTokens(input.text).trim();
  if (!cleanedText) {
    throw new ValidationError(
      new z.ZodError([
        { code: 'custom', path: ['text'], message: 'Write a reply before sending.' },
      ]),
    );
  }
  if (input.isSlackConnect === true || meta.isSlackConnect) {
    await assertSlackFeatureAllowed(input.orgId, 'slack_connect_reply', database);
    await assertApprovedSlackConnectOutbound({
      organizationId: input.orgId,
      channelId: meta.channelId,
      threadTs: meta.threadTs,
      text: cleanedText,
      approvedActivityId: input.approvedActivityId,
      database,
    });
  }
  const resolved = input.slackClient
    ? { client: input.slackClient, hasToken: true }
    : await resolveSlackClientForUser(
        database,
        input.orgId,
        input.userId,
        row.sourceIntegrationId,
        meta.teamId,
      );
  const hasPostingAuthority = input.hasPostingAuthority ?? resolved.hasToken;
  if (!hasPostingAuthority || (!input.slackClient && !resolved.hasToken)) {
    throw new CapabilityError('You do not have permission to reply to this Slack thread.');
  }
  try {
    const posted = await resolved.client.chatPostMessage({
      channel: meta.channelId,
      threadTs: meta.threadTs,
      text: cleanedText,
      replyBroadcast: false,
    });
    const updatedMeta: SlackThreadAttachmentMetadata = { ...meta, replyCount: meta.replyCount + 1 };
    await database
      .update(attachment)
      .set({ metadata: updatedMeta, updatedAt: new Date() })
      .where(eq(attachment.id, row.id));
    return {
      ok: true,
      attachmentId: row.id,
      channelId: meta.channelId,
      threadTs: meta.threadTs,
      messageTs: posted.ts,
    };
  } catch (err) {
    mapSlackApiError(err, 'Your reply could not be posted to Slack. Try again shortly.');
  }
}

/**
 * Create an immutable approval-gated outbound proposal for a linked Slack Connect thread.
 */
export async function proposeSlackConnectThreadReply(
  input: ReplyToSlackThreadInput,
): Promise<SlackThreadProposalOut> {
  const database = input.database ?? db;
  const row = await loadSlackThreadAttachment(database, input.orgId, input.attachmentId);
  await authorizeResourceSubject(
    {
      orgId: input.orgId,
      actorId: input.actorId,
      subjectType: row.subjectType as WorkResourceSubjectType,
      subjectId: row.subjectId,
    },
    'contribute',
    database,
  );
  const meta = parseThreadMetadata(row);
  const cleanedText = stripSlackControlTokens(input.text).trim();
  if (!cleanedText) {
    throw new ValidationError(
      new z.ZodError([
        { code: 'custom', path: ['text'], message: 'Write a reply before sending.' },
      ]),
    );
  }
  const proposal = await proposeSlackConnectOutboundReply({
    organizationId: input.orgId,
    actorId: input.actorId,
    channelId: meta.channelId,
    threadTs: meta.threadTs,
    text: cleanedText,
    taskId: row.subjectType === 'task' ? row.subjectId : null,
    database,
  });
  return {
    proposalId: proposal.proposalId,
    sessionId: proposal.sessionId,
    snapshotHash: proposal.snapshotHash ?? '',
    status: proposal.status,
  };
}

/**
 * Non-destructively unlink a `slack_thread` attachment from its host Docket record.
 * Soft-archives the attachment while leaving the host Task and Slack messages intact.
 */
export async function unlinkSlackThreadAttachment(
  input: UnlinkSlackThreadInput,
): Promise<SlackThreadUnlinkOut> {
  const database = input.database ?? db;
  const row = await loadSlackThreadAttachment(database, input.orgId, input.attachmentId);
  await authorizeResourceSubject(
    {
      orgId: input.orgId,
      actorId: input.actorId,
      subjectType: row.subjectType as WorkResourceSubjectType,
      subjectId: row.subjectId,
    },
    'contribute',
    database,
  );
  const archivedAt = new Date();
  await database
    .update(attachment)
    .set({ archivedAt, updatedAt: archivedAt })
    .where(and(eq(attachment.id, row.id), eq(attachment.organizationId, input.orgId)));
  if (row.subjectType === 'task') {
    const [taskRow] = await database
      .select({ title: task.title })
      .from(task)
      .where(and(eq(task.id, row.subjectId), eq(task.organizationId, input.orgId)))
      .limit(1);
    if (taskRow) {
      await recordTaskChanges({
        organizationId: input.orgId,
        taskId: row.subjectId,
        title: taskRow.title,
        actorId: input.actorId,
        changes: [resourceChange(row.kind, row.title, null)],
      });
    }
  }
  return { id: row.id, unlinked: true, archivedAt: archivedAt.toISOString() };
}
