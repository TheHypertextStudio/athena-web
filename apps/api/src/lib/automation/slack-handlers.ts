/**
 * `@docket/api` — outbound Slack automation action handlers (`slack.postMessage`, `slack.react`,
 * and `slack.replyThread`).
 *
 * @remarks
 * Every handler enforces three safety invariants:
 * - **Zod parameter validation**: invalid payloads no-op without throwing.
 * - **Org-scoped integration lookup**: an integration id from another organization is refused.
 * - **Bot-echo safety**: events carrying `botId`, `subtype: 'bot_message'`, or the workspace
 *   integration's own bot user id (`connection.appActorId`) never trigger outbound Slack writes.
 *
 * `slack.react` treats Slack's `already_reacted` error as idempotent success.
 */
import { attachment, db, integration, slackAnchorCard, slackBoundThread } from '@docket/db';
import { SlackApiError, type SlackClient } from '@docket/integrations';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import type { ActionContext } from './engine';
import type { AutomationEvent } from './event';
import { eventOf } from './handler-context';
import type { Registry } from './registry';

/** Reference passed to {@link SlackClientResolver} for an org-verified Slack integration. */
export interface SlackIntegrationRef {
  readonly organizationId: string;
  readonly integrationId: string;
  readonly teamId: string;
  readonly createdBy: string | null;
}

/** Resolves an authenticated {@link SlackClient} for one org-scoped Slack integration. */
export type SlackClientResolver = (ref: SlackIntegrationRef) => Promise<SlackClient | null>;

/** Optional Slack dependencies injected into {@link registerSlackAutomationActions}. */
export interface SlackHandlerDeps {
  readonly slackClientResolver?: SlackClientResolver;
}

/** Params for `slack.postMessage`. */
export const SlackPostMessageParams = z.object({
  channel: z.string().trim().min(1).optional(),
  text: z.string().trim().min(1).max(4000),
  threadTs: z.string().trim().min(1).optional(),
  reply_broadcast: z.boolean().optional(),
  integrationId: z.string().trim().min(1).optional(),
  unfurlLinks: z.boolean().optional(),
  unfurlMedia: z.boolean().optional(),
});
/** Validated `slack.postMessage` params. */
export type SlackPostMessageParams = z.infer<typeof SlackPostMessageParams>;

/** Params for `slack.react`. */
export const SlackReactParams = z.object({
  name: z.string().trim().min(1).max(100),
  channel: z.string().trim().min(1).optional(),
  timestamp: z.string().trim().min(1).optional(),
  integrationId: z.string().trim().min(1).optional(),
});
/** Validated `slack.react` params. */
export type SlackReactParams = z.infer<typeof SlackReactParams>;

/** Params for `slack.replyThread`. */
export const SlackReplyThreadParams = z.object({
  text: z.string().trim().min(1).max(4000),
  channel: z.string().trim().min(1).optional(),
  threadTs: z.string().trim().min(1).optional(),
  reply_broadcast: z.boolean().optional(),
  integrationId: z.string().trim().min(1).optional(),
});
/** Validated `slack.replyThread` params. */
export type SlackReplyThreadParams = z.infer<typeof SlackReplyThreadParams>;

interface SlackTarget {
  readonly channelId: string | null;
  readonly threadTs: string | null;
  readonly messageTs: string | null;
  readonly teamId: string | null;
  readonly integrationId: string | null;
}

interface ResolvedSlackContext {
  readonly client: SlackClient;
  readonly target: SlackTarget;
}

function readDetailString(detail: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = detail[key];
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeReactionName(raw: string): string {
  return raw.trim().replace(/^:+/, '').replace(/:+$/, '');
}

function logSkipped(actionType: string, reason: string, organizationId: string): void {
  console.info(
    JSON.stringify({
      level: 'info',
      source: 'automation',
      event: 'slack.action.skipped',
      actionType,
      reason,
      organizationId,
    }),
  );
}

/** Return true when an incoming Slack event represents a bot echo that must not trigger writes. */
export function isSlackEventBotEcho(event: AutomationEvent, ownBotUserId?: string | null): boolean {
  if (event.source !== 'slack') return false;
  const botId = readDetailString(event.detail, 'botId') ?? readDetailString(event.detail, 'bot_id');
  if (botId !== null) return true;
  if (readDetailString(event.detail, 'subtype') === 'bot_message') return true;
  const eventUser =
    readDetailString(event.detail, 'slackUserId') ?? readDetailString(event.detail, 'user');
  const effectiveOwnBot = ownBotUserId ?? readDetailString(event.detail, 'ownBotUserId') ?? null;
  return Boolean(effectiveOwnBot && eventUser === effectiveOwnBot);
}

function targetFromEventDetail(event: AutomationEvent): SlackTarget {
  const channelId =
    readDetailString(event.detail, 'channelId') ?? readDetailString(event.detail, 'channel_id');
  const threadTs =
    readDetailString(event.detail, 'threadTs') ?? readDetailString(event.detail, 'thread_ts');
  const messageTs =
    readDetailString(event.detail, 'messageTs') ??
    readDetailString(event.detail, 'message_ts') ??
    readDetailString(event.detail, 'ts');
  const teamId =
    readDetailString(event.detail, 'teamId') ?? readDetailString(event.detail, 'team_id');
  const integrationId = readDetailString(event.detail, 'integrationId');
  return { channelId, threadTs, messageTs, teamId, integrationId };
}

async function targetFromSlackThreadAttachment(
  organizationId: string,
  taskId: string,
): Promise<SlackTarget | null> {
  const [att] = await db
    .select({
      sourceIntegrationId: attachment.sourceIntegrationId,
      metadata: attachment.metadata,
    })
    .from(attachment)
    .where(
      and(
        eq(attachment.organizationId, organizationId),
        eq(attachment.subjectType, 'task'),
        eq(attachment.subjectId, taskId),
        eq(attachment.kind, 'slack_thread'),
        isNull(attachment.archivedAt),
      ),
    )
    .orderBy(desc(attachment.createdAt))
    .limit(1);
  if (!att) return null;
  const meta =
    typeof att.metadata === 'object' && att.metadata !== null
      ? (att.metadata as Record<string, unknown>)
      : {};
  return {
    channelId: readDetailString(meta, 'channelId'),
    threadTs: readDetailString(meta, 'threadTs'),
    messageTs: readDetailString(meta, 'sourceMessageTs') ?? readDetailString(meta, 'threadTs'),
    teamId: readDetailString(meta, 'teamId'),
    integrationId: att.sourceIntegrationId,
  };
}

async function targetFromTaskRecords(event: AutomationEvent): Promise<SlackTarget | null> {
  if (event.subjectType !== 'task' || !event.subjectId) return null;
  const [card] = await db
    .select({
      channelId: slackAnchorCard.channelId,
      sourceMessageTs: slackAnchorCard.sourceMessageTs,
      teamId: slackAnchorCard.teamId,
      integrationId: slackAnchorCard.integrationId,
    })
    .from(slackAnchorCard)
    .where(
      and(
        eq(slackAnchorCard.organizationId, event.organizationId),
        eq(slackAnchorCard.taskId, event.subjectId),
      ),
    )
    .orderBy(desc(slackAnchorCard.createdAt))
    .limit(1);
  if (card) {
    return {
      channelId: card.channelId,
      threadTs: card.sourceMessageTs,
      messageTs: card.sourceMessageTs,
      teamId: card.teamId,
      integrationId: card.integrationId,
    };
  }
  const [bound] = await db
    .select({
      channelId: slackBoundThread.channelId,
      threadTs: slackBoundThread.threadTs,
      teamId: slackBoundThread.teamId,
      integrationId: slackBoundThread.integrationId,
    })
    .from(slackBoundThread)
    .where(
      and(
        eq(slackBoundThread.organizationId, event.organizationId),
        eq(slackBoundThread.taskId, event.subjectId),
      ),
    )
    .orderBy(desc(slackBoundThread.createdAt))
    .limit(1);
  if (bound) {
    return {
      channelId: bound.channelId,
      threadTs: bound.threadTs,
      messageTs: bound.threadTs,
      teamId: bound.teamId,
      integrationId: bound.integrationId,
    };
  }
  return targetFromSlackThreadAttachment(event.organizationId, event.subjectId);
}

async function resolveTarget(event: AutomationEvent): Promise<SlackTarget> {
  const fromDetail = targetFromEventDetail(event);
  if (fromDetail.channelId && (fromDetail.messageTs || fromDetail.threadTs)) {
    return fromDetail;
  }
  const fromTask = await targetFromTaskRecords(event);
  if (!fromTask) return fromDetail;
  return {
    channelId: fromDetail.channelId ?? fromTask.channelId,
    threadTs: fromDetail.threadTs ?? fromTask.threadTs,
    messageTs: fromDetail.messageTs ?? fromTask.messageTs,
    teamId: fromDetail.teamId ?? fromTask.teamId,
    integrationId: fromDetail.integrationId ?? fromTask.integrationId,
  };
}

async function resolveSlackIntegrationRow(
  organizationId: string,
  requestedIntegrationId: string | null,
  preferredTeamId: string | null,
): Promise<typeof integration.$inferSelect | null> {
  const rows = await db
    .select()
    .from(integration)
    .where(
      and(
        eq(integration.organizationId, organizationId),
        eq(integration.provider, 'slack'),
        eq(integration.status, 'connected'),
        ...(requestedIntegrationId ? [eq(integration.id, requestedIntegrationId)] : []),
      ),
    );
  if (rows.length === 0) return null;
  if (preferredTeamId) {
    const matched = rows.find((row) => row.connection.externalWorkspaceId === preferredTeamId);
    if (matched) return matched;
  }
  return rows[0] ?? null;
}

async function resolveSlackContext(
  event: AutomationEvent,
  actionType: string,
  requestedIntegrationId: string | undefined,
  deps: SlackHandlerDeps,
): Promise<ResolvedSlackContext | null> {
  if (isSlackEventBotEcho(event)) {
    logSkipped(actionType, 'bot_echo', event.organizationId);
    return null;
  }
  if (!deps.slackClientResolver) {
    logSkipped(actionType, 'client_resolver_missing', event.organizationId);
    return null;
  }
  const target = await resolveTarget(event);
  const intg = await resolveSlackIntegrationRow(
    event.organizationId,
    requestedIntegrationId ?? target.integrationId,
    target.teamId,
  );
  if (!intg) {
    logSkipped(actionType, 'integration_not_found', event.organizationId);
    return null;
  }
  if (isSlackEventBotEcho(event, intg.connection.appActorId ?? null)) {
    logSkipped(actionType, 'bot_echo', event.organizationId);
    return null;
  }
  const teamId = target.teamId ?? intg.connection.externalWorkspaceId;
  if (!teamId) {
    logSkipped(actionType, 'team_id_missing', event.organizationId);
    return null;
  }
  const client = await deps.slackClientResolver({
    organizationId: event.organizationId,
    integrationId: intg.id,
    teamId,
    createdBy: intg.createdBy,
  });
  if (!client) {
    logSkipped(actionType, 'client_unavailable', event.organizationId);
    return null;
  }
  return { client, target };
}

async function runPostMessage(
  ctx: ActionContext,
  params: Record<string, unknown>,
  deps: SlackHandlerDeps,
): Promise<void> {
  const event = eventOf(ctx);
  const parsed = SlackPostMessageParams.safeParse(params);
  if (!parsed.success) {
    logSkipped('slack.postMessage', 'invalid_params', event.organizationId);
    return;
  }
  const resolved = await resolveSlackContext(
    event,
    'slack.postMessage',
    parsed.data.integrationId,
    deps,
  );
  if (!resolved) return;
  const channel = parsed.data.channel ?? resolved.target.channelId;
  if (!channel) {
    logSkipped('slack.postMessage', 'channel_missing', event.organizationId);
    return;
  }
  const threadTs = parsed.data.threadTs;
  await resolved.client.chatPostMessage({
    channel,
    text: parsed.data.text,
    ...(threadTs ? { threadTs } : {}),
    ...(parsed.data.reply_broadcast !== undefined
      ? { replyBroadcast: parsed.data.reply_broadcast }
      : {}),
    unfurlLinks: parsed.data.unfurlLinks ?? false,
    unfurlMedia: parsed.data.unfurlMedia ?? false,
  });
}

async function runReact(
  ctx: ActionContext,
  params: Record<string, unknown>,
  deps: SlackHandlerDeps,
): Promise<void> {
  const event = eventOf(ctx);
  const parsed = SlackReactParams.safeParse(params);
  if (!parsed.success) {
    logSkipped('slack.react', 'invalid_params', event.organizationId);
    return;
  }
  const reactionName = normalizeReactionName(parsed.data.name);
  if (!reactionName) {
    logSkipped('slack.react', 'invalid_reaction', event.organizationId);
    return;
  }
  const resolved = await resolveSlackContext(event, 'slack.react', parsed.data.integrationId, deps);
  if (!resolved) return;
  const channel = parsed.data.channel ?? resolved.target.channelId;
  const timestamp = parsed.data.timestamp ?? resolved.target.messageTs ?? resolved.target.threadTs;
  if (!channel || !timestamp) {
    logSkipped('slack.react', 'target_missing', event.organizationId);
    return;
  }
  try {
    await resolved.client.reactionsAdd({ channel, timestamp, name: reactionName });
  } catch (error) {
    if (error instanceof SlackApiError && error.code === 'already_reacted') return;
    throw error;
  }
}

async function runReplyThread(
  ctx: ActionContext,
  params: Record<string, unknown>,
  deps: SlackHandlerDeps,
): Promise<void> {
  const event = eventOf(ctx);
  const parsed = SlackReplyThreadParams.safeParse(params);
  if (!parsed.success) {
    logSkipped('slack.replyThread', 'invalid_params', event.organizationId);
    return;
  }
  const resolved = await resolveSlackContext(
    event,
    'slack.replyThread',
    parsed.data.integrationId,
    deps,
  );
  if (!resolved) return;
  const channel = parsed.data.channel ?? resolved.target.channelId;
  const threadTs = parsed.data.threadTs ?? resolved.target.threadTs ?? resolved.target.messageTs;
  if (!channel || !threadTs) {
    logSkipped('slack.replyThread', 'thread_missing', event.organizationId);
    return;
  }
  await resolved.client.chatPostMessage({
    channel,
    text: parsed.data.text,
    threadTs,
    ...(parsed.data.reply_broadcast !== undefined
      ? { replyBroadcast: parsed.data.reply_broadcast }
      : {}),
    unfurlLinks: false,
    unfurlMedia: false,
  });
}

/** Register `slack.postMessage`, `slack.react`, and `slack.replyThread` on the registry. */
export function registerSlackAutomationActions(registry: Registry, deps: SlackHandlerDeps): void {
  registry.register({
    type: 'slack.postMessage',
    run: (ctx, params) => runPostMessage(ctx, params, deps),
  });
  registry.register({
    type: 'slack.react',
    run: (ctx, params) => runReact(ctx, params, deps),
  });
  registry.register({
    type: 'slack.replyThread',
    run: (ctx, params) => runReplyThread(ctx, params, deps),
  });
}
