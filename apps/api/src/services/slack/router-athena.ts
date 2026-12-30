/**
 * `@docket/api` — Phase 4 Athena block-action handlers extracted from `router.ts`.
 */
import type { SlackInteractionDispatchResult } from '../../lib/slack-app';
import { resolveSlackCaller } from './app-home';
import { createAthenaDraftSuggestionFromCapture } from './athena-assistant';
import type { SlackRouterDeps } from './router';
import {
  asRecord,
  defaultResolveBotClient,
  extractActionValue,
  notifyEphemeral,
  readNestedString,
  readString,
} from './router-context';
import { handleUnfurlAction, UNFURL_ACTION_IDS, type HandleUnfurlActionInput } from './unfurl';

/** Input passed to `SlackRouterDeps.handleAthenaControlAction`. */
export interface AthenaControlActionInput {
  readonly actionId: string;
  readonly value: string;
  readonly teamId: string;
  readonly slackUserId: string;
  readonly channelId?: string;
  readonly messageTs?: string;
}

/** Result returned by `SlackRouterDeps.handleAthenaControlAction`. */
export interface AthenaControlActionResult {
  readonly ok: boolean;
  readonly message: string;
}

/** Context for one Phase 4 Athena block action. */
export interface AthenaBlockActionContext {
  readonly payload: Record<string, unknown>;
  readonly action: Record<string, unknown>;
  readonly actionId: string;
  readonly teamId: string;
  readonly slackUserId: string;
  readonly channelId: string | undefined;
  readonly receivedAt: Date;
  readonly deps: SlackRouterDeps;
}

/** Handle the Quick Capture `Draft with Athena` button click. */
export async function handleDraftWithAthenaAction(
  ctx: AthenaBlockActionContext,
): Promise<SlackInteractionDispatchResult> {
  const caller = await (ctx.deps.resolveCaller ?? resolveSlackCaller)(ctx.teamId, ctx.slackUserId);
  const client = await (ctx.deps.resolveBotClient ?? defaultResolveBotClient)(ctx.teamId);
  if (!caller) {
    const msg = 'Link your Slack account in Docket Settings before drafting with Athena.';
    await notifyEphemeral(client, ctx.channelId, ctx.slackUserId, msg);
    return { status: 200, body: { ok: false, message: msg } };
  }
  const parsed = parseDraftPayload(extractActionValue(ctx.action));
  if (!parsed) return { status: 200, body: { ok: false, message: 'Invalid draft request.' } };
  const draftInput = buildDraftInput(parsed, ctx, caller);
  const proposal = await (ctx.deps.createAthenaDraft ?? createAthenaDraftSuggestionFromCapture)(
    draftInput,
  );
  const msg = 'Athena drafted a pending suggestion for your review in Docket.';
  await notifyEphemeral(client, ctx.channelId, ctx.slackUserId, msg);
  return { status: 200, body: { ok: true, message: msg, proposalId: proposal.proposalId } };
}

/** Handle `athena_approve`, `athena_reject`, and `athena_stop` block actions. */
export async function handleAthenaControlBlockAction(
  ctx: AthenaBlockActionContext,
): Promise<SlackInteractionDispatchResult> {
  const client = await (ctx.deps.resolveBotClient ?? defaultResolveBotClient)(ctx.teamId);
  const messageTs = readNestedString(ctx.payload, 'message', 'ts');
  const handler = ctx.deps.handleAthenaControlAction;
  const result = handler
    ? await handler({
        actionId: ctx.actionId,
        value: extractActionValue(ctx.action),
        teamId: ctx.teamId,
        slackUserId: ctx.slackUserId,
        ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
        ...(messageTs ? { messageTs } : {}),
      })
    : { ok: true, message: 'Athena control action recorded.' };
  await notifyEphemeral(client, ctx.channelId, ctx.slackUserId, result.message);
  return { status: 200, body: { ok: result.ok, message: result.message } };
}

/** Handle inline interactive link-unfurl block actions. */
export async function handleUnfurlBlockAction(
  ctx: AthenaBlockActionContext,
): Promise<SlackInteractionDispatchResult> {
  const parsed = parseUnfurlActionInput(ctx);
  if (!parsed) return { status: 200, body: { ok: false, message: 'Invalid preview action.' } };
  const result = await (ctx.deps.handleUnfurlAction ?? handleUnfurlAction)({
    ...parsed,
    nowMs: ctx.receivedAt.getTime(),
  });
  const client = await (ctx.deps.resolveBotClient ?? defaultResolveBotClient)(ctx.teamId);
  await notifyEphemeral(client, ctx.channelId, ctx.slackUserId, result.message);
  return { status: 200, body: { ok: result.ok, message: result.message } };
}

function parseUnfurlActionInput(ctx: AthenaBlockActionContext): HandleUnfurlActionInput | null {
  if (!ctx.channelId) return null;
  if (ctx.actionId === UNFURL_ACTION_IDS.change_status) {
    const raw = extractActionValue(ctx.action);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as { token?: unknown; statusKey?: unknown };
      if (typeof parsed.token !== 'string') return null;
      return {
        token: parsed.token,
        slackTeamId: ctx.teamId,
        slackUserId: ctx.slackUserId,
        channelId: ctx.channelId,
        ...(typeof parsed.statusKey === 'string' ? { selectedStatusKey: parsed.statusKey } : {}),
      };
    } catch {
      return null;
    }
  }
  const token = readString(ctx.action, 'value');
  if (!token) return null;
  return {
    token,
    slackTeamId: ctx.teamId,
    slackUserId: ctx.slackUserId,
    channelId: ctx.channelId,
  };
}

function parseDraftPayload(raw: string): Record<string, unknown> | null {
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

interface DraftCaller {
  readonly organizationId: string;
  readonly actorId: string;
  readonly slackUserId: string;
}

function buildDraftInput(
  parsed: Record<string, unknown>,
  ctx: AthenaBlockActionContext,
  caller: DraftCaller,
) {
  const channelId = readString(parsed, 'channelId') ?? ctx.channelId ?? caller.slackUserId;
  const channelName = readString(parsed, 'channelName');
  const messageTs =
    readString(parsed, 'messageTs') ?? String(Math.floor(ctx.receivedAt.getTime() / 1000));
  return {
    organizationId: caller.organizationId,
    actorId: caller.actorId,
    teamId: ctx.teamId,
    channelId,
    ...(channelName ? { channelName } : {}),
    threadTs: readString(parsed, 'threadTs') ?? messageTs,
    messageTs,
    messageText: readString(parsed, 'messageText') ?? '',
    authorSlackUserId: readString(parsed, 'authorSlackUserId') ?? null,
  };
}
