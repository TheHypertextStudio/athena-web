/**
 * `@docket/api` — Slack Events API inner-event dispatchers (`app_home_opened`, `link_shared`,
 * `reaction_added`).
 */
import { publishAppHome, resolveSlackCaller } from './app-home';
import { matchesCaptureEmoji, openQuickCaptureModal } from './capture';
import {
  asRecord,
  buildBroadcastSlot,
  defaultLoadCaptureOrgContext,
  defaultLoadEmojiConfig,
  defaultResolveBotClient,
  parseSlackTsMs,
  readString,
} from './router-context';
import type { SlackInboundEventInput, SlackInboundEventResult, SlackRouterDeps } from './router';
import { handleSlackLinkShared } from './unfurl';

interface ParsedReactionEvent {
  readonly slackUserId: string;
  readonly reactionName: string;
  readonly channelId: string;
  readonly messageTs: string;
}

function parseReactionEvent(event: Record<string, unknown>): ParsedReactionEvent | null {
  const slackUserId = readString(event, 'user');
  const reactionName = readString(event, 'reaction');
  const item = asRecord(event['item']);
  const channelId = readString(item, 'channel');
  const messageTs = readString(item, 'ts');
  if (!slackUserId || !reactionName || !channelId || !messageTs) return null;
  return { slackUserId, reactionName, channelId, messageTs };
}

function extractSharedUrls(event: Record<string, unknown>): string[] {
  const links = event['links'];
  if (!Array.isArray(links)) return [];
  const urls: string[] = [];
  for (const item of links) {
    const url = readString(asRecord(item), 'url');
    if (url) urls.push(url);
  }
  return urls;
}

/** Publish the user's App Home view when they open the Home tab. */
export async function handleAppHomeOpenedEvent(
  input: SlackInboundEventInput,
  deps: SlackRouterDeps,
): Promise<SlackInboundEventResult> {
  const slackUserId = readString(input.event, 'user');
  if (!slackUserId) return { handled: false, reason: 'missing_user' };
  const caller = await (deps.resolveCaller ?? resolveSlackCaller)(input.teamId, slackUserId);
  const client = await (deps.resolveBotClient ?? defaultResolveBotClient)(input.teamId);
  if (!caller || !client) return { handled: false, reason: 'unlinked_or_disconnected' };
  await (deps.publishAppHome ?? publishAppHome)({
    userId: caller.userId,
    slackUserId,
    slackClient: client,
  });
  return { handled: true, action: 'app_home_opened' };
}

/** Dispatch a `link_shared` event through permission-safe unfurling. */
export async function handleLinkSharedEvent(
  input: SlackInboundEventInput,
  deps: SlackRouterDeps,
): Promise<SlackInboundEventResult> {
  const channelId = readString(input.event, 'channel');
  const messageTs = readString(input.event, 'message_ts');
  const slackUserId = readString(input.event, 'user');
  const urls = extractSharedUrls(input.event);
  if (!channelId || !messageTs || !slackUserId || urls.length === 0) {
    return { handled: false, reason: 'incomplete_link_shared' };
  }
  const client = await (deps.resolveBotClient ?? defaultResolveBotClient)(input.teamId);
  if (!client) return { handled: false, reason: 'no_bot_client' };
  await (deps.handleLinkShared ?? handleSlackLinkShared)({
    teamId: input.teamId,
    channelId,
    messageTs,
    slackUserId,
    urls,
    client,
    ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {}),
  });
  return { handled: true, action: 'link_shared' };
}

/** Match a `reaction_added` event against org/user capture emojis and open Quick Capture when triggered. */
export async function handleReactionCaptureEvent(
  input: SlackInboundEventInput,
  deps: SlackRouterDeps,
): Promise<SlackInboundEventResult> {
  const parsed = parseReactionEvent(input.event);
  if (!parsed) return { handled: false, reason: 'incomplete_reaction' };
  const caller = await (deps.resolveCaller ?? resolveSlackCaller)(input.teamId, parsed.slackUserId);
  if (!caller) return { handled: false, reason: 'unlinked_user' };
  const emojiConfig = await (deps.loadEmojiConfig ?? defaultLoadEmojiConfig)(caller);
  if (!matchesCaptureEmoji(parsed.reactionName, emojiConfig)) {
    return {
      handled: false,
      action: 'reaction_capture',
      matched: false,
      reason: 'emoji_not_configured',
    };
  }
  if (!input.triggerId) return { handled: true, action: 'reaction_capture', matched: true };
  const client = await (deps.resolveBotClient ?? defaultResolveBotClient)(input.teamId);
  if (!client) {
    return { handled: false, action: 'reaction_capture', matched: true, reason: 'no_bot_client' };
  }
  const orgCtx = await (deps.loadCaptureOrgContext ?? defaultLoadCaptureOrgContext)(
    caller,
    parsed.channelId,
  );
  const nowMs = input.nowMs ?? Date.now();
  const { slot } = buildBroadcastSlot(parsed.channelId, orgCtx, {
    isThreadReply: false,
    messageTimestampMs: parseSlackTsMs(parsed.messageTs, nowMs),
    nowMs,
    capturerActorId: caller.actorId,
  });
  await (deps.openQuickCapture ?? openQuickCaptureModal)({
    triggerKind: 'reaction_added',
    triggerId: input.triggerId,
    reactionName: parsed.reactionName,
    emojiConfig,
    source: {
      integrationId: caller.integrationId,
      organizationId: caller.organizationId,
      organizationName: orgCtx.organizationName,
      teamId: input.teamId,
      channelId: parsed.channelId,
      channelName: parsed.channelId,
      sourceMessageTs: parsed.messageTs,
      threadTs: parsed.messageTs,
      messageText: '',
    },
    slackClient: client,
    channelBinding: orgCtx.channelBinding,
    workspaces: [{ id: caller.organizationId, label: orgCtx.organizationName }],
    teams: orgCtx.teams,
    broadcastSlot: slot,
  });
  return { handled: true, action: 'reaction_capture', matched: true };
}
