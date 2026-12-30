/**
 * `@docket/api` — Slack Events API inner-event dispatchers (`app_home_opened`, `link_shared`,
 * `reaction_added`).
 */
import {
  projectSlackBoundThreadReply,
  projectSlackHuddleEnded,
  projectSlackMention,
  projectSlackReactionAdded,
  type AutomationEvent,
} from '../../lib/automation/event';
import { runAutomationsForEvent } from '../../lib/automation/runtime';
import { isSlackBotEcho } from '../../lib/slack-app';
import { publishAppHome, resolveSlackCaller } from './app-home';
import {
  handleAssistantThreadContextChanged,
  handleAssistantThreadStarted,
  synthesizeHuddleFollowUps,
} from './athena-assistant';
import { ingestBoundThreadReply } from './bound-threads';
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

/**
 * Dispatch a projected `source: 'slack'` automation event through the automation runtime.
 *
 * @param event - Projected automation event (or `null` when suppressed as a bot echo).
 * @returns `true` when the event was dispatched, or `false` when suppressed.
 */
export async function dispatchSlackAutomationEvent(
  event: AutomationEvent | null,
): Promise<boolean> {
  if (!event) return false;
  await runAutomationsForEvent(event);
  return true;
}

function readEventMeta(event: Record<string, unknown>): {
  readonly botId?: string;
  readonly subtype?: string;
  readonly slackUserId?: string;
} {
  const botId = readString(event, 'bot_id');
  const subtype = readString(event, 'subtype');
  const slackUserId = readString(event, 'user');
  return {
    ...(botId ? { botId } : {}),
    ...(subtype ? { subtype } : {}),
    ...(slackUserId ? { slackUserId } : {}),
  };
}

interface ParsedThreadReplyEvent {
  readonly channelId: string;
  readonly messageTs: string;
  readonly threadTs: string;
  readonly slackUserId: string;
  readonly text: string;
}

function parseThreadReplyEvent(event: Record<string, unknown>): ParsedThreadReplyEvent | null {
  const channelId = readString(event, 'channel');
  const messageTs = readString(event, 'ts');
  const threadTs = readString(event, 'thread_ts');
  const slackUserId = readString(event, 'user');
  if (!channelId || !messageTs || !threadTs || threadTs === messageTs || !slackUserId) {
    return null;
  }
  return { channelId, messageTs, threadTs, slackUserId, text: readString(event, 'text') ?? '' };
}

/** Route a `message` event inside a thread to opt-in bound-thread ingestion and automations. */
export async function handleBoundThreadMessageEvent(
  input: SlackInboundEventInput,
  deps: SlackRouterDeps,
): Promise<SlackInboundEventResult> {
  if (isSlackBotEcho({ event: input.event }, deps.ownBotUserId)) {
    return { handled: false, reason: 'bot_echo' };
  }
  const parsed = parseThreadReplyEvent(input.event);
  if (!parsed) return { handled: false, reason: 'not_a_thread_reply' };
  const result = await (deps.ingestBoundThreadReply ?? ingestBoundThreadReply)(
    {
      teamId: input.teamId,
      channelId: parsed.channelId,
      threadTs: parsed.threadTs,
      messageTs: parsed.messageTs,
      authorSlackUserId: parsed.slackUserId,
      text: parsed.text,
      trigger: 'plain_reply',
      rawEvent: input.event,
    },
    ...(deps.ownBotUserId ? [{ ownBotUserId: deps.ownBotUserId }] : []),
  );
  if (!result.synced) {
    return { handled: false, action: 'bound_thread_reply', reason: result.reason };
  }
  const automationEvent = projectSlackBoundThreadReply({
    organizationId: result.organizationId,
    taskId: result.taskId,
    teamId: input.teamId,
    channelId: parsed.channelId,
    threadTs: parsed.threadTs,
    messageTs: parsed.messageTs,
    text: parsed.text,
    occurredAt: new Date(input.nowMs ?? Date.now()),
    ...(deps.ownBotUserId ? { ownBotUserId: deps.ownBotUserId } : {}),
    ...readEventMeta(input.event),
  });
  await (deps.dispatchAutomationEvent ?? dispatchSlackAutomationEvent)(automationEvent);
  return { handled: true, action: 'bound_thread_reply', matched: true };
}

interface ParsedAssistantThreadEvent {
  readonly channelId: string;
  readonly threadTs: string;
  readonly slackUserId: string;
  readonly contextChannelName: string | null;
}

function parseAssistantThreadEvent(
  event: Record<string, unknown>,
): ParsedAssistantThreadEvent | null {
  const thread = asRecord(event['assistant_thread']);
  const channelId = readString(thread, 'channel_id') ?? readString(event, 'channel');
  const threadTs = readString(thread, 'thread_ts') ?? readString(event, 'thread_ts');
  const slackUserId = readString(thread, 'user_id') ?? readString(event, 'user');
  if (!channelId || !threadTs || !slackUserId) return null;
  const context = asRecord(thread?.['context']);
  return {
    channelId,
    threadTs,
    slackUserId,
    contextChannelName: readString(context, 'channel_id') ?? null,
  };
}

async function resolveAssistantTarget(input: SlackInboundEventInput, deps: SlackRouterDeps) {
  const parsed = parseAssistantThreadEvent(input.event);
  if (!parsed) return { error: 'incomplete_assistant_thread' as const };
  const caller = await (deps.resolveCaller ?? resolveSlackCaller)(input.teamId, parsed.slackUserId);
  const client = await (deps.resolveBotClient ?? defaultResolveBotClient)(input.teamId);
  if (!caller || !client) return { error: 'unlinked_or_disconnected' as const };
  return {
    organizationId: caller.organizationId,
    channelId: parsed.channelId,
    threadTs: parsed.threadTs,
    contextChannelName: parsed.contextChannelName,
    slackClient: client,
  };
}

interface AthenaMentionPayload {
  readonly organizationId: string;
  readonly teamId: string;
  readonly channelId: string;
  readonly threadTs: string;
  readonly messageTs: string;
  readonly slackUserId: string;
  readonly text: string;
}

interface HuddleSynthesisPayload {
  readonly organizationId: string;
  readonly actorId: string;
  readonly teamId: string;
  readonly channelId: string;
  readonly threadTs: string;
  readonly messageTs: string;
  readonly summary: string | undefined;
  readonly authorSlackUserId: string;
}

async function emitAthenaMention(
  mention: AthenaMentionPayload,
  deps: SlackRouterDeps,
): Promise<void> {
  if (!deps.enqueueAthenaMention) return;
  await deps.enqueueAthenaMention(mention);
}

async function emitHuddleSynthesis(
  payload: HuddleSynthesisPayload,
  deps: SlackRouterDeps,
): Promise<void> {
  const { summary } = payload;
  if (!summary) return;
  const synthesisInput = { ...payload, summary };
  if (deps.synthesizeHuddle) {
    await deps.synthesizeHuddle(synthesisInput);
    return;
  }
  await synthesizeHuddleFollowUps(synthesisInput).catch(() => undefined);
}

/** Route an `app_mention` event into `source: 'slack'` automation rules after bot-echo filtering. */
export async function handleAppMentionEvent(
  input: SlackInboundEventInput,
  deps: SlackRouterDeps,
): Promise<SlackInboundEventResult> {
  if (isSlackBotEcho({ event: input.event }, deps.ownBotUserId)) {
    return { handled: false, reason: 'bot_echo' };
  }
  const channelId = readString(input.event, 'channel');
  const messageTs = readString(input.event, 'ts');
  const slackUserId = readString(input.event, 'user');
  if (!channelId || !messageTs || !slackUserId) {
    return { handled: false, reason: 'incomplete_mention' };
  }
  const caller = await (deps.resolveCaller ?? resolveSlackCaller)(input.teamId, slackUserId);
  if (!caller) return { handled: false, reason: 'unlinked_user' };
  const threadTs = readString(input.event, 'thread_ts') ?? messageTs;
  const text = readString(input.event, 'text') ?? '';
  const automationEvent = projectSlackMention({
    organizationId: caller.organizationId,
    teamId: input.teamId,
    channelId,
    threadTs,
    messageTs,
    text,
    occurredAt: new Date(input.nowMs ?? Date.now()),
    ...(deps.ownBotUserId ? { ownBotUserId: deps.ownBotUserId } : {}),
    ...readEventMeta(input.event),
  });
  await (deps.dispatchAutomationEvent ?? dispatchSlackAutomationEvent)(automationEvent);
  await emitAthenaMention(
    {
      organizationId: caller.organizationId,
      teamId: input.teamId,
      channelId,
      threadTs,
      messageTs,
      slackUserId,
      text,
    },
    deps,
  );
  return { handled: true, action: 'mention', matched: true };
}

/** Handle `assistant_thread_started` by setting title and context-aware suggested prompts. */
export async function handleAssistantThreadStartedEvent(
  input: SlackInboundEventInput,
  deps: SlackRouterDeps,
): Promise<SlackInboundEventResult> {
  const target = await resolveAssistantTarget(input, deps);
  if ('error' in target) return { handled: false, reason: target.error };
  await (deps.handleAssistantStarted ?? handleAssistantThreadStarted)(target);
  return { handled: true, action: 'assistant_thread_started' };
}

/** Handle `assistant_thread_context_changed` by refreshing suggested prompts for the focused channel. */
export async function handleAssistantThreadContextChangedEvent(
  input: SlackInboundEventInput,
  deps: SlackRouterDeps,
): Promise<SlackInboundEventResult> {
  const target = await resolveAssistantTarget(input, deps);
  if ('error' in target) return { handled: false, reason: target.error };
  await (deps.handleAssistantContextChanged ?? handleAssistantThreadContextChanged)(target);
  return { handled: true, action: 'assistant_thread_context_changed' };
}

/** Route a `huddle_ended` event into `source: 'slack'` automation rules and optional synthesis. */
export async function handleHuddleEndedEvent(
  input: SlackInboundEventInput,
  deps: SlackRouterDeps,
): Promise<SlackInboundEventResult> {
  if (isSlackBotEcho({ event: input.event }, deps.ownBotUserId)) {
    return { handled: false, reason: 'bot_echo' };
  }
  const channelId = readString(input.event, 'channel');
  const messageTs = readString(input.event, 'ts');
  const slackUserId = readString(input.event, 'user');
  if (!channelId || !messageTs || !slackUserId) {
    return { handled: false, reason: 'incomplete_huddle_ended' };
  }
  const caller = await (deps.resolveCaller ?? resolveSlackCaller)(input.teamId, slackUserId);
  if (!caller) return { handled: false, reason: 'unlinked_user' };
  const threadTs = readString(input.event, 'thread_ts') ?? messageTs;
  const summary = readString(input.event, 'summary');
  const automationEvent = projectSlackHuddleEnded({
    organizationId: caller.organizationId,
    teamId: input.teamId,
    channelId,
    threadTs,
    messageTs,
    occurredAt: new Date(input.nowMs ?? Date.now()),
    ...(summary ? { summary } : {}),
    ...(deps.ownBotUserId ? { ownBotUserId: deps.ownBotUserId } : {}),
    ...readEventMeta(input.event),
  });
  await (deps.dispatchAutomationEvent ?? dispatchSlackAutomationEvent)(automationEvent);
  await emitHuddleSynthesis(
    {
      organizationId: caller.organizationId,
      actorId: caller.actorId,
      teamId: input.teamId,
      channelId,
      threadTs,
      messageTs,
      summary,
      authorSlackUserId: slackUserId,
    },
    deps,
  );
  return { handled: true, action: 'huddle_ended', matched: true };
}

async function emitReactionAutomation(
  input: SlackInboundEventInput,
  deps: SlackRouterDeps,
  organizationId: string,
  parsed: ParsedReactionEvent,
): Promise<void> {
  if (!deps.dispatchAutomationEvent) return;
  const automationEvent = projectSlackReactionAdded({
    organizationId,
    teamId: input.teamId,
    channelId: parsed.channelId,
    messageTs: parsed.messageTs,
    reaction: parsed.reactionName,
    slackUserId: parsed.slackUserId,
    occurredAt: new Date(input.nowMs ?? Date.now()),
    ...(deps.ownBotUserId ? { ownBotUserId: deps.ownBotUserId } : {}),
  });
  await deps.dispatchAutomationEvent(automationEvent);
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
  await emitReactionAutomation(input, deps, caller.organizationId, parsed);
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
