/**
 * `@docket/api` — unified Slack interaction, slash-command, and inbound event dispatcher.
 *
 * @remarks
 * Composes every Wave 2 Slack handler behind the registration seams in `lib/slack-app.ts`:
 * - `/docket` slash commands → `handleDocketCommand`
 * - App Home buttons and modals → `handleAppHomeAction` / `handleAppHomeModalSubmit`
 * - Quick Capture shortcut and modal → `openQuickCaptureModal` / `submitQuickCaptureModal`
 *   (wiring `evaluateAnchorCardBroadcast`, `resolveUserBroadcastChoice`, and `postInitialAnchorCard`)
 * - Live Anchor Card overflow menu → `handleAnchorCardAction` (passing `anchorMessageTs`)
 * - Inline unfurl controls → `handleUnfurlAction`
 * - Inbound Events API events → `publishAppHome`, `handleSlackLinkShared`, and reaction capture
 */
import { SlackApiError, type SlackClient } from '@docket/integrations';

import type { AutomationEvent } from '../../lib/automation/event';
import {
  registerSlackCommandHandler,
  registerSlackInteractionHandler,
  type SlackCommandDispatchResult,
  type SlackCommandPayload,
  type SlackInteractionDispatchInput,
  type SlackInteractionDispatchResult,
} from '../../lib/slack-app';
import {
  handleAnchorCardAction,
  loadAnchorCardSnapshot,
  postInitialAnchorCard,
  type HandleAnchorCardActionInput,
  type HandleAnchorCardActionResult,
  type PostInitialAnchorCardDeps,
  type PostInitialAnchorCardInput,
} from './anchor-cards';
import {
  APP_HOME_ACTION_IDS,
  APP_HOME_MODAL_IDS,
  handleAppHomeAction,
  handleAppHomeModalSubmit,
  resolveSlackCaller,
  type AppHomeActionInput,
  type AppHomeActionResult,
  type AppHomeModalSubmitInput,
  type AppHomeModalSubmitResult,
  type PublishAppHomeInput,
  type SlackCaller,
} from './app-home';
import type {
  AssistantThreadContextChangedInput,
  AssistantThreadStartedInput,
  AthenaProposalResult,
  CreateAthenaDraftInput,
  SynthesizeHuddleInput,
} from './athena-assistant';
import { evaluateAnchorCardBroadcast, resolveUserBroadcastChoice } from './broadcast-policy';
import {
  openQuickCaptureModal,
  parseQuickCaptureSubmission,
  QUICK_CAPTURE_ACTION_IDS,
  QUICK_CAPTURE_CALLBACK_ID,
  QUICK_CAPTURE_SHORTCUT_CALLBACK_ID,
  submitQuickCaptureModal,
  type CaptureEmojiConfig,
  type OpenQuickCaptureModalInput,
  type OpenQuickCaptureModalResult,
  type QuickCaptureSubmission,
  type SubmitQuickCaptureModalInput,
  type SubmitQuickCaptureModalResult,
} from './capture';
import { handleDocketCommand } from './commands';
import {
  asRecord,
  buildBroadcastSlot,
  defaultLoadCaptureOrgContext,
  defaultResolveBotClient,
  extractActionValue,
  notifyEphemeral,
  parseShortcutEnvelope,
  parseSlackTsMs,
  readNestedString,
  readString,
  toRecordMap,
  type QuickCaptureOrgContext,
} from './router-context';
import {
  handleAthenaControlBlockAction,
  handleDraftWithAthenaAction,
  handleUnfurlBlockAction,
  type AthenaControlActionInput,
  type AthenaControlActionResult,
} from './router-athena';
import {
  dispatchSlackAutomationEvent,
  handleAppHomeOpenedEvent,
  handleAppMentionEvent,
  handleAssistantThreadContextChangedEvent,
  handleAssistantThreadStartedEvent,
  handleBoundThreadMessageEvent,
  handleHuddleEndedEvent,
  handleLinkSharedEvent,
  handleReactionCaptureEvent,
} from './router-events';
import { handleFunctionExecutedEvent } from './router-workflow';
import type { ingestBoundThreadReply } from './bound-threads';
import type {
  executeCreateWorkItemStep,
  executeRequestDecisionStep,
  executeStartProcessStep,
} from './workflow-steps';
import {
  UNFURL_ACTION_IDS,
  type HandleSlackLinkSharedInput,
  type HandleSlackLinkSharedResult,
  type HandleUnfurlActionInput,
  type HandleUnfurlActionResult,
} from './unfurl';

export type { QuickCaptureOrgContext, QuickCaptureTeamOption } from './router-context';
export { dispatchSlackAutomationEvent };

/** Action ID used on Live Anchor Card overflow menus. */
export const ANCHOR_CARD_OVERFLOW_ACTION_ID = 'docket_anchor_card_overflow';

/** Slack error codes that mean the bot cannot post in the channel a message was captured from. */
const CARD_UNREACHABLE_CODES: ReadonlySet<string> = new Set([
  'channel_not_found',
  'is_archived',
  'not_in_channel',
]);

const APP_HOME_ACTION_ID_SET: ReadonlySet<string> = new Set(Object.values(APP_HOME_ACTION_IDS));
const APP_HOME_MODAL_ID_SET: ReadonlySet<string> = new Set(Object.values(APP_HOME_MODAL_IDS));
const UNFURL_INTERACTIVE_ACTION_ID_SET: ReadonlySet<string> = new Set([
  UNFURL_ACTION_IDS.assign_to_me,
  UNFURL_ACTION_IDS.change_status,
  UNFURL_ACTION_IDS.add_to_today,
  UNFURL_ACTION_IDS.start_timer,
]);

const ATHENA_CONTROL_ACTION_ID_SET: ReadonlySet<string> = new Set([
  'athena_approve',
  'athena_reject',
  'athena_stop',
]);

/** Enqueued Athena mention metadata passed to an external-agent ingest hook. */
export interface AthenaMentionEnvelope {
  readonly organizationId: string;
  readonly teamId: string;
  readonly channelId: string;
  readonly threadTs: string;
  readonly messageTs: string;
  readonly slackUserId: string;
  readonly text: string;
}

/** Injectable dependencies for testing {@link routeSlackInteraction} and {@link routeSlackInboundEvent}. */
export interface SlackRouterDeps {
  readonly resolveCaller?: (teamId: string, slackUserId: string) => Promise<SlackCaller | null>;
  readonly resolveBotClient?: (teamId: string) => Promise<SlackClient | null>;
  readonly loadCaptureOrgContext?: (
    caller: SlackCaller,
    channelId: string,
  ) => Promise<QuickCaptureOrgContext>;
  readonly loadEmojiConfig?: (caller: SlackCaller) => Promise<CaptureEmojiConfig>;
  readonly handleAppHomeAction?: (input: AppHomeActionInput) => Promise<AppHomeActionResult>;
  readonly handleAppHomeModalSubmit?: (
    input: AppHomeModalSubmitInput,
  ) => Promise<AppHomeModalSubmitResult>;
  readonly openQuickCapture?: (
    input: OpenQuickCaptureModalInput,
  ) => Promise<OpenQuickCaptureModalResult>;
  readonly submitQuickCapture?: (
    input: SubmitQuickCaptureModalInput,
  ) => Promise<SubmitQuickCaptureModalResult>;
  readonly parseQuickCapture?: (view: Record<string, unknown>) => QuickCaptureSubmission;
  readonly postAnchorCard?: (
    input: PostInitialAnchorCardInput,
    deps: PostInitialAnchorCardDeps,
  ) => Promise<unknown>;
  readonly loadAnchorSnapshot?: typeof loadAnchorCardSnapshot;
  readonly handleAnchorCardAction?: (
    input: HandleAnchorCardActionInput,
  ) => Promise<HandleAnchorCardActionResult>;
  readonly handleUnfurlAction?: (
    input: HandleUnfurlActionInput,
  ) => Promise<HandleUnfurlActionResult>;
  readonly publishAppHome?: (input: PublishAppHomeInput) => Promise<unknown>;
  readonly handleLinkShared?: (
    input: HandleSlackLinkSharedInput,
  ) => Promise<HandleSlackLinkSharedResult>;
  readonly handleCommand?: (input: SlackCommandPayload) => Promise<SlackCommandDispatchResult>;
  readonly ownBotUserId?: string;
  readonly ingestBoundThreadReply?: typeof ingestBoundThreadReply;
  readonly dispatchAutomationEvent?: (event: AutomationEvent | null) => Promise<boolean>;
  readonly executeCreateWorkItemStep?: typeof executeCreateWorkItemStep;
  readonly executeStartProcessStep?: typeof executeStartProcessStep;
  readonly executeRequestDecisionStep?: typeof executeRequestDecisionStep;
  readonly handleAssistantStarted?: (input: AssistantThreadStartedInput) => Promise<void>;
  readonly handleAssistantContextChanged?: (
    input: AssistantThreadContextChangedInput,
  ) => Promise<void>;
  readonly createAthenaDraft?: (input: CreateAthenaDraftInput) => Promise<AthenaProposalResult>;
  readonly synthesizeHuddle?: (input: SynthesizeHuddleInput) => Promise<AthenaProposalResult>;
  readonly enqueueAthenaMention?: (mention: AthenaMentionEnvelope) => Promise<void>;
  readonly handleAthenaControlAction?: (
    input: AthenaControlActionInput,
  ) => Promise<AthenaControlActionResult>;
}

/** Normalized Slack Events API input passed to {@link routeSlackInboundEvent}. */
export interface SlackInboundEventInput {
  readonly teamId: string;
  readonly event: Record<string, unknown>;
  readonly triggerId?: string;
  readonly nowMs?: number;
}

/** Structured outcome returned by {@link routeSlackInboundEvent}. */
export interface SlackInboundEventResult {
  readonly handled: boolean;
  readonly action?:
    | 'app_home_opened'
    | 'link_shared'
    | 'reaction_capture'
    | 'bound_thread_reply'
    | 'mention'
    | 'huddle_ended'
    | 'assistant_thread_started'
    | 'assistant_thread_context_changed';
  readonly matched?: boolean;
  readonly reason?: string;
}

interface BlockActionContext {
  readonly payload: Record<string, unknown>;
  readonly action: Record<string, unknown>;
  readonly actionId: string;
  readonly teamId: string;
  readonly slackUserId: string;
  readonly channelId: string | undefined;
  readonly receivedAt: Date;
  readonly deps: SlackRouterDeps;
}

interface PostAnchorCardArgs {
  readonly caller: SlackCaller;
  readonly submission: QuickCaptureSubmission;
  readonly submitted: SubmitQuickCaptureModalResult;
  readonly client: SlackClient;
  readonly receivedAt: Date;
  readonly deps: SlackRouterDeps;
}

interface ViewSubmitContext {
  readonly view: Record<string, unknown>;
  readonly teamId: string;
  readonly slackUserId: string;
  readonly callbackId: string;
  readonly receivedAt: Date;
  readonly deps: SlackRouterDeps;
}

const UNHANDLED_INTERACTION: SlackInteractionDispatchResult = {
  status: 200,
  body: { ok: true, handled: false },
};

async function handleHomeBlockAction(
  ctx: BlockActionContext,
): Promise<SlackInteractionDispatchResult> {
  const client = await (ctx.deps.resolveBotClient ?? defaultResolveBotClient)(ctx.teamId);
  if (!client) return { status: 200, body: { ok: false, message: 'Slack is not connected.' } };
  const triggerId = readString(ctx.payload, 'trigger_id');
  const result = await (ctx.deps.handleAppHomeAction ?? handleAppHomeAction)({
    teamId: ctx.teamId,
    slackUserId: ctx.slackUserId,
    actionId: ctx.actionId,
    value: extractActionValue(ctx.action),
    ...(triggerId !== undefined ? { triggerId } : {}),
    slackClient: client,
    now: ctx.receivedAt,
  });
  return { status: 200, body: { ok: result.ok, message: result.message } };
}

async function handleOverflowBlockAction(
  ctx: BlockActionContext,
): Promise<SlackInteractionDispatchResult> {
  const caller = await (ctx.deps.resolveCaller ?? resolveSlackCaller)(ctx.teamId, ctx.slackUserId);
  const client = await (ctx.deps.resolveBotClient ?? defaultResolveBotClient)(ctx.teamId);
  if (!caller) {
    const msg = 'Link your Slack account in Docket Settings before acting.';
    await notifyEphemeral(client, ctx.channelId, ctx.slackUserId, msg);
    return { status: 200, body: { ok: false, message: msg } };
  }
  const anchorMessageTs = readNestedString(ctx.payload, 'message', 'ts');
  const result = await (ctx.deps.handleAnchorCardAction ?? handleAnchorCardAction)({
    token: extractActionValue(ctx.action),
    actingUserId: caller.userId,
    slackTeamId: ctx.teamId,
    ...(ctx.channelId ? { slackChannelId: ctx.channelId } : {}),
    ...(anchorMessageTs ? { anchorMessageTs } : {}),
    nowMs: ctx.receivedAt.getTime(),
  });
  await notifyEphemeral(client, ctx.channelId, ctx.slackUserId, result.message);
  return { status: 200, body: { ok: result.ok, message: result.message } };
}

async function dispatchBlockActions(
  payload: Record<string, unknown>,
  receivedAt: Date,
  deps: SlackRouterDeps,
): Promise<SlackInteractionDispatchResult> {
  const actions = payload['actions'];
  const action = Array.isArray(actions) ? asRecord(actions[0]) : null;
  const actionId = readString(action, 'action_id');
  const teamId = readNestedString(payload, 'team', 'id');
  const slackUserId = readNestedString(payload, 'user', 'id');
  if (!action || !actionId || !teamId || !slackUserId) return UNHANDLED_INTERACTION;

  const ctx: BlockActionContext = {
    payload,
    action,
    actionId,
    teamId,
    slackUserId,
    channelId: readNestedString(payload, 'channel', 'id'),
    receivedAt,
    deps,
  };
  if (APP_HOME_ACTION_ID_SET.has(actionId)) return handleHomeBlockAction(ctx);
  if (actionId === ANCHOR_CARD_OVERFLOW_ACTION_ID) return handleOverflowBlockAction(ctx);
  if (actionId === QUICK_CAPTURE_ACTION_IDS.draftWithAthenaAction) {
    return handleDraftWithAthenaAction(ctx);
  }
  if (ATHENA_CONTROL_ACTION_ID_SET.has(actionId)) {
    return handleAthenaControlBlockAction(ctx);
  }
  if (UNFURL_INTERACTIVE_ACTION_ID_SET.has(actionId) && ctx.channelId) {
    return handleUnfurlBlockAction(ctx);
  }
  return UNHANDLED_INTERACTION;
}

async function dispatchMessageShortcut(
  payload: Record<string, unknown>,
  receivedAt: Date,
  deps: SlackRouterDeps,
): Promise<SlackInteractionDispatchResult> {
  if (readString(payload, 'callback_id') !== QUICK_CAPTURE_SHORTCUT_CALLBACK_ID) {
    return UNHANDLED_INTERACTION;
  }
  const env = parseShortcutEnvelope(payload);
  if (!env) return { status: 200, body: { ok: false, handled: false } };
  const caller = await (deps.resolveCaller ?? resolveSlackCaller)(env.teamId, env.slackUserId);
  const client = await (deps.resolveBotClient ?? defaultResolveBotClient)(env.teamId);
  if (!caller || !client) {
    const msg = 'Link your Slack account in Docket Settings before capturing tasks.';
    await notifyEphemeral(client, env.channelId, env.slackUserId, msg);
    return { status: 200, body: { ok: false, message: msg } };
  }
  const orgCtx = await (deps.loadCaptureOrgContext ?? defaultLoadCaptureOrgContext)(
    caller,
    env.channelId,
  );
  const { slot } = buildBroadcastSlot(env.channelName, orgCtx, {
    isThreadReply: env.threadTs !== env.messageTs,
    messageTimestampMs: parseSlackTsMs(env.messageTs, receivedAt.getTime()),
    nowMs: receivedAt.getTime(),
    capturerActorId: caller.actorId,
  });
  const opened = await (deps.openQuickCapture ?? openQuickCaptureModal)({
    triggerKind: 'message_shortcut',
    triggerId: env.triggerId,
    source: {
      integrationId: caller.integrationId,
      organizationId: caller.organizationId,
      organizationName: orgCtx.organizationName,
      teamId: env.teamId,
      channelId: env.channelId,
      channelName: env.channelName,
      sourceMessageTs: env.messageTs,
      threadTs: env.threadTs,
      messageText: env.messageText,
      authorSlackUserId: env.authorSlackUserId,
    },
    slackClient: client,
    channelBinding: orgCtx.channelBinding,
    workspaces: [{ id: caller.organizationId, label: orgCtx.organizationName }],
    teams: orgCtx.teams,
    broadcastSlot: slot,
  });
  return { status: 200, body: { ok: opened.opened, handled: true } };
}

async function postQuickCaptureAnchorCard(args: PostAnchorCardArgs): Promise<void> {
  const { caller, submission, submitted, client, receivedAt, deps } = args;
  if (submitted.deduplicated) return;
  const orgCtx = await (deps.loadCaptureOrgContext ?? defaultLoadCaptureOrgContext)(
    caller,
    submission.metadata.channelId,
  );
  const decision = evaluateAnchorCardBroadcast({
    isPersonalWorkspace: orgCtx.isPersonalWorkspace,
    visibility: 'public',
    destinationOrganizationId: submitted.task.organizationId,
    channelLinkedOrganizationId: orgCtx.isPersonalWorkspace ? null : caller.organizationId,
    channelBroadcastMode: orgCtx.channelBinding?.broadcastMode ?? 'contextual',
    channelIsBoundToDestination: orgCtx.channelBinding !== null,
    isThreadReply: submission.metadata.threadTs !== submission.metadata.sourceMessageTs,
    messageTimestampMs: parseSlackTsMs(submission.metadata.sourceMessageTs, receivedAt.getTime()),
    nowMs: receivedAt.getTime(),
    newerChannelMessageCount: 0,
    recentBroadcastCount: orgCtx.recentBroadcastCount,
    capturerActorId: caller.actorId,
    assigneeActorId: submitted.task.assigneeId,
    priority: submission.priority,
  });
  const broadcast = resolveUserBroadcastChoice(decision, submission.broadcastCard);
  const snapshot = await (deps.loadAnchorSnapshot ?? loadAnchorCardSnapshot)({
    organizationId: submitted.task.organizationId,
    taskId: submitted.task.id,
  });
  if (!snapshot) return;
  try {
    await (deps.postAnchorCard ?? postInitialAnchorCard)(
      {
        organizationId: submitted.task.organizationId,
        integrationId: submission.metadata.integrationId,
        teamId: submission.metadata.teamId,
        channelId: submission.metadata.channelId,
        sourceMessageTs: submission.metadata.sourceMessageTs,
        broadcast,
        snapshot,
        nowMs: receivedAt.getTime(),
      },
      { slackClient: client },
    );
  } catch (error) {
    // The task is already saved. A channel the bot was never invited to just gets no card.
    if (!(error instanceof SlackApiError && CARD_UNREACHABLE_CODES.has(error.code))) throw error;
  }
}

async function handleAppHomeViewSubmit(
  ctx: ViewSubmitContext,
): Promise<SlackInteractionDispatchResult> {
  const client = await (ctx.deps.resolveBotClient ?? defaultResolveBotClient)(ctx.teamId);
  if (!client) return { status: 200, body: { ok: false, message: 'Slack is not connected.' } };
  const result = await (ctx.deps.handleAppHomeModalSubmit ?? handleAppHomeModalSubmit)({
    teamId: ctx.teamId,
    slackUserId: ctx.slackUserId,
    callbackId: ctx.callbackId,
    privateMetadata: readString(ctx.view, 'private_metadata') ?? '',
    stateValues: toRecordMap(asRecord(ctx.view['state'])?.['values']),
    slackClient: client,
    now: ctx.receivedAt,
  });
  if (result.responseAction === 'errors' && result.errors) {
    return { status: 200, body: { response_action: 'errors', errors: result.errors } };
  }
  return { status: 200, body: {} };
}

async function handleQuickCaptureViewSubmit(
  ctx: ViewSubmitContext,
): Promise<SlackInteractionDispatchResult> {
  const caller = await (ctx.deps.resolveCaller ?? resolveSlackCaller)(ctx.teamId, ctx.slackUserId);
  if (!caller) return { status: 200, body: { ok: false, message: 'Slack account is unlinked.' } };
  const submission = (ctx.deps.parseQuickCapture ?? parseQuickCaptureSubmission)(ctx.view);
  const submitted = await (ctx.deps.submitQuickCapture ?? submitQuickCaptureModal)({
    submission,
    actorId: caller.actorId,
    userId: caller.userId,
  });
  const client = await (ctx.deps.resolveBotClient ?? defaultResolveBotClient)(ctx.teamId);
  if (client) {
    await postQuickCaptureAnchorCard({
      caller,
      submission,
      submitted,
      client,
      receivedAt: ctx.receivedAt,
      deps: ctx.deps,
    });
  }
  return { status: 200, body: {} };
}

async function dispatchViewSubmission(
  payload: Record<string, unknown>,
  receivedAt: Date,
  deps: SlackRouterDeps,
): Promise<SlackInteractionDispatchResult> {
  const view = asRecord(payload['view']);
  const callbackId = readString(view, 'callback_id');
  const teamId = readNestedString(payload, 'team', 'id');
  const slackUserId = readNestedString(payload, 'user', 'id');
  if (!view || !callbackId || !teamId || !slackUserId) return UNHANDLED_INTERACTION;
  const ctx: ViewSubmitContext = { view, teamId, slackUserId, callbackId, receivedAt, deps };
  if (APP_HOME_MODAL_ID_SET.has(callbackId)) return handleAppHomeViewSubmit(ctx);
  if (callbackId === QUICK_CAPTURE_CALLBACK_ID) return handleQuickCaptureViewSubmit(ctx);
  return UNHANDLED_INTERACTION;
}

/**
 * Route a single verified Slack interaction payload to its owning Wave 2 handler.
 *
 * @param input - Verified payload envelope from `POST /internal/integrations/slack/interactions`.
 * @param deps - Optional overrides for unit testing dispatch without live Slack or database calls.
 * @returns HTTP status and JSON response body to return to Slack.
 */
export async function routeSlackInteraction(
  input: SlackInteractionDispatchInput,
  deps: SlackRouterDeps = {},
): Promise<SlackInteractionDispatchResult> {
  const type = readString(input.payload, 'type');
  if (type === 'block_actions') return dispatchBlockActions(input.payload, input.receivedAt, deps);
  if (type === 'message_action') {
    return dispatchMessageShortcut(input.payload, input.receivedAt, deps);
  }
  if (type === 'view_submission') {
    return dispatchViewSubmission(input.payload, input.receivedAt, deps);
  }
  return UNHANDLED_INTERACTION;
}

/**
 * Route an inbound Slack Events API inner event (`app_home_opened`, `link_shared`, `reaction_added`).
 *
 * @param input - Team ID, inner Slack event object, and optional trigger/clock overrides.
 * @param deps - Optional dependency overrides for unit testing.
 * @returns Structured outcome describing whether the event matched and ran.
 */
export async function routeSlackInboundEvent(
  input: SlackInboundEventInput,
  deps: SlackRouterDeps = {},
): Promise<SlackInboundEventResult> {
  const eventType = readString(input.event, 'type');
  if (eventType === 'app_home_opened') return handleAppHomeOpenedEvent(input, deps);
  if (eventType === 'link_shared') return handleLinkSharedEvent(input, deps);
  if (eventType === 'reaction_added') return handleReactionCaptureEvent(input, deps);
  if (eventType === 'message') return handleBoundThreadMessageEvent(input, deps);
  if (eventType === 'app_mention') return handleAppMentionEvent(input, deps);
  if (eventType === 'assistant_thread_started') {
    return handleAssistantThreadStartedEvent(input, deps);
  }
  if (eventType === 'assistant_thread_context_changed') {
    return handleAssistantThreadContextChangedEvent(input, deps);
  }
  if (eventType === 'huddle_ended') return handleHuddleEndedEvent(input, deps);
  if (eventType === 'function_executed') return handleFunctionExecutedEvent(input, deps);
  return { handled: false, reason: 'unhandled_event_type' };
}

/**
 * Register the composed Wave 2 Slack interaction and `/docket` slash-command handlers.
 *
 * @param deps - Optional overrides used by tests; defaults wire all production handlers.
 */
export function registerSlackHandlers(deps: SlackRouterDeps = {}): void {
  registerSlackCommandHandler(deps.handleCommand ?? handleDocketCommand);
  registerSlackInteractionHandler((input) => routeSlackInteraction(input, deps));
}
