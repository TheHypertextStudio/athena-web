/**
 * `@docket/api` — unified dual-grant Slack app helpers.
 *
 * @remarks
 * Supports the single shared Slack app with separate consent tiers:
 * - Workspace bot install (`xoxb-`): App Home, Quick Capture, Live Anchor Cards, link unfurling,
 *   bound threads, Canvases, slash commands, and automations.
 * - Personal Presence tier (`xoxp-`): Focus/timebox status, DND snooze, and Work Schedule sync.
 * - Personal Capture tier (`xoxp-`): opt-in mention and DM capture (`authorizations:read` guards
 *   multi-user DM fan-out).
 *
 * Also owns pure `v0=` HMAC-SHA256 request signature verification (with a 300s replay guard),
 * bot-echo filtering, and the handler registration seams Wave 2 uses to attach Block Kit
 * interaction and `/docket` slash-command processors without reshaping the verified edge.
 *
 * In `APP_MODE=local`/`test` the OAuth handshake short-circuits to deterministic fixtures so the
 * full flow runs with zero Slack credentials.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

import { isRealValue } from '@docket/env';

import { env } from '../env';
import { signConnectState, verifyConnectState } from './oauth-state';

/** Maximum allowed clock skew for Slack request signatures (seconds). */
export const SLACK_REPLAY_WINDOW_S = 300;

/** Application-owned copy recorded when Slack revokes tokens or uninstalls the app. */
export const SLACK_DISCONNECTED_COPY =
  'Slack disconnected. Anchor Cards and link previews are paused until an org admin reconnects.';

/** Workspace bot scopes (`xoxb-`) granted by an org admin. */
export const SLACK_BOT_SCOPES = [
  'commands',
  'chat:write',
  'reactions:read',
  'reactions:write',
  'links:read',
  'links:write',
  'canvases:read',
  'canvases:write',
  'channels:read',
  'groups:read',
  'users:read',
  'im:write',
  'assistant:write',
] as const;

/** Personal Presence tier user scopes (`xoxp-`) granted per user. */
export const SLACK_USER_PRESENCE_SCOPES = ['users.profile:write', 'dnd:write'] as const;

/** Personal Capture tier user scopes (`xoxp-`) granted per user (opt-in). */
export const SLACK_USER_CAPTURE_SCOPES = [
  'channels:history',
  'groups:history',
  'im:history',
  'mpim:history',
  'authorizations:read',
] as const;

/** Combined personal user scopes requested when no narrower personal tier is specified. */
export const SLACK_USER_SCOPES = [
  ...SLACK_USER_PRESENCE_SCOPES,
  ...SLACK_USER_CAPTURE_SCOPES,
] as const;

/** Consent tier for one Slack OAuth v2 authorization round-trip. */
export type SlackGrantTier = 'bot' | 'user_presence' | 'user_capture';

const SLACK_GRANT_TIERS: ReadonlySet<string> = new Set<SlackGrantTier>([
  'bot',
  'user_presence',
  'user_capture',
]);

/** The org + integration + connecting user (+ optional consent tier) for an in-flight grant. */
export interface SlackConnectState {
  /** The Docket integration row the grant will be recorded against. */
  readonly integrationId: string;
  /** The organization that owns the integration (re-checked on callback). */
  readonly orgId: string;
  /** The Better Auth user who started the flow (the callback has no session). */
  readonly userId: string;
  /** Optional consent tier; omitted requests the combined personal user scopes. */
  readonly tier?: SlackGrantTier;
}

/** Optional parameters for building the Slack OAuth authorize URL. */
export interface SlackAuthorizeOptions {
  /** Consent tier to request on Slack's authorization screen. */
  readonly tier?: SlackGrantTier;
}

/** What the callback needs from a completed `oauth.v2.access` exchange. */
export interface SlackGrant {
  /** The workspace the user authorized (`T…`) — the inbound-event routing key. */
  readonly teamId: string;
  /** The workspace's display name (the integration's account label). */
  readonly teamName: string;
  /** The authorizing user's Slack id (`U…`/`W…`) — mention matching + account identity. */
  readonly slackUserId: string;
  /** Primary access token for the grant (`xoxb-` for bot-only installs, `xoxp-` for user tiers). */
  readonly accessToken: string;
  /** Granted scopes for {@link accessToken} (comma-separated, as Slack returns them). */
  readonly scope: string;
  /** Workspace bot token (`xoxb-`), when returned by Slack. */
  readonly botToken?: string;
  /** Bot user id (`U…`/`B…`) used for echo suppression, when returned by Slack. */
  readonly botUserId?: string;
  /** Granted bot scopes (comma-separated), when returned by Slack. */
  readonly botScope?: string;
  /** Consent tier that produced this grant, when explicitly requested. */
  readonly tier?: SlackGrantTier;
}

/** Input to {@link verifySlackRequestSignature}. */
export interface SlackSignatureInput {
  /** Exact raw HTTP request body bytes (JSON or `application/x-www-form-urlencoded`). */
  readonly rawBody: string;
  /** Lower-cased inbound request headers. */
  readonly headers: Readonly<Record<string, string | undefined>>;
  /** Slack app signing secret. */
  readonly signingSecret: string;
  /** Current epoch milliseconds (injectable for deterministic replay-window tests). */
  readonly nowMs?: number;
}

/** Verified Block Kit or shortcut interaction handed to Wave 2 handlers. */
export interface SlackInteractionDispatchInput {
  /** Parsed Slack interaction JSON object (`payload`). */
  readonly payload: Record<string, unknown>;
  /** Raw request body (retained for audit/diagnostics without re-serialization). */
  readonly rawBody: string;
  /** Timestamp the API edge received the request. */
  readonly receivedAt: Date;
}

/** Response returned by a registered Slack interaction handler. */
export interface SlackInteractionDispatchResult {
  /** HTTP status code to return to Slack (default 200). */
  readonly status?: number;
  /** Optional JSON body returned directly to Slack (e.g. `response_action`). */
  readonly body?: Record<string, unknown>;
}

/** Handler registered by Wave 2 modules for Slack interactive payloads. */
export type SlackInteractionHandler = (
  input: SlackInteractionDispatchInput,
) =>
  Promise<SlackInteractionDispatchResult | undefined> | SlackInteractionDispatchResult | undefined;

/** Parsed fields from a Slack `/docket` slash command request. */
export interface SlackCommandPayload {
  readonly command: string;
  readonly text: string;
  readonly teamId: string;
  readonly channelId: string;
  readonly userId: string;
  readonly triggerId: string;
  readonly responseUrl: string;
}

/** Response returned by a registered Slack slash command handler. */
export interface SlackCommandDispatchResult {
  readonly responseType?: 'ephemeral' | 'in_channel';
  readonly text: string;
  readonly blocks?: readonly Record<string, unknown>[];
}

/** Handler registered by Wave 2 modules for Slack slash commands. */
export type SlackCommandHandler = (
  input: SlackCommandPayload,
) => Promise<SlackCommandDispatchResult> | SlackCommandDispatchResult;

let interactionHandler: SlackInteractionHandler | null = null;
let commandHandler: SlackCommandHandler | null = null;

/** Register the active Slack interaction handler (Wave 2 seam). */
export function registerSlackInteractionHandler(handler: SlackInteractionHandler): void {
  interactionHandler = handler;
}

/** Clear the registered Slack interaction handler (for tests and graceful teardown). */
export function resetSlackInteractionHandler(): void {
  interactionHandler = null;
}

/** Dispatch a verified Slack interaction payload to the registered handler, if any. */
export async function dispatchSlackInteraction(
  input: SlackInteractionDispatchInput,
): Promise<SlackInteractionDispatchResult> {
  if (!interactionHandler) {
    return { status: 200, body: { ok: true, handled: false } };
  }
  const result = await interactionHandler(input);
  if (!result) return { status: 200, body: { ok: true, handled: true } };
  return {
    status: result.status ?? 200,
    body: result.body ?? { ok: true, handled: true },
  };
}

/** Register the active Slack slash command handler (Wave 2 seam). */
export function registerSlackCommandHandler(handler: SlackCommandHandler): void {
  commandHandler = handler;
}

/** Clear the registered Slack slash command handler (for tests and graceful teardown). */
export function resetSlackCommandHandler(): void {
  commandHandler = null;
}

/** Dispatch a verified Slack slash command to the registered handler, if any. */
export async function dispatchSlackCommand(
  input: SlackCommandPayload,
): Promise<SlackCommandDispatchResult> {
  if (!commandHandler) {
    return {
      responseType: 'ephemeral',
      text: 'Docket Slack commands are not active yet.',
    };
  }
  return await commandHandler(input);
}

/** Whether the callback/edges should take local/test mock mode. */
export function isSlackMockMode(): boolean {
  return env.APP_MODE === 'local' || env.APP_MODE === 'test';
}

/** Whether the shared Slack app's OAuth credentials are configured (real-shaped values). */
export function slackConfigured(): boolean {
  return isRealValue(env.SLACK_CLIENT_ID) && isRealValue(env.SLACK_CLIENT_SECRET);
}

/** Whether the shared Slack app's signing secret is configured (real-shaped value). */
export function slackSigningConfigured(): boolean {
  return isRealValue(env.SLACK_SIGNING_SECRET);
}

/** The exact redirect URI registered on the Slack app (must match authorize + access calls). */
export function slackRedirectUri(): string {
  return `${env.API_URL}/internal/integrations/slack/callback`;
}

/**
 * Verify a Slack `v0=` HMAC-SHA256 signature over the exact raw body with a 300s replay guard.
 *
 * @param input - Raw body, headers, signing secret, and optional current clock.
 * @returns `true` only when headers are present, fresh, and match the expected HMAC digest.
 */
export function verifySlackRequestSignature(input: SlackSignatureInput): boolean {
  const signature = input.headers['x-slack-signature'];
  const timestamp = input.headers['x-slack-request-timestamp'];
  if (!signature || !timestamp) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) return false;
  const nowS = (input.nowMs ?? Date.now()) / 1000;
  if (Math.abs(nowS - tsNum) > SLACK_REPLAY_WINDOW_S) return false;
  const expected = `v0=${createHmac('sha256', input.signingSecret)
    .update(`v0:${timestamp}:${input.rawBody}`, 'utf8')
    .digest('hex')}`;
  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return timingSafeEqual(sigBuf, expBuf);
}

/**
 * Determine whether a Slack Events API payload is an echo from a bot or Docket's own bot user.
 *
 * @param payload - Parsed Events API envelope JSON.
 * @param ownBotUserId - Optional installed bot user id (`U…`/`B…`) for self-echo suppression.
 * @returns `true` when the inner event should be ignored to prevent echo loops.
 */
export function isSlackBotEcho(payload: unknown, ownBotUserId?: string): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const envelope = payload as Record<string, unknown>;
  const event = envelope['event'];
  if (!event || typeof event !== 'object' || Array.isArray(event)) return false;
  const ev = event as Record<string, unknown>;
  if (typeof ev['bot_id'] === 'string' && ev['bot_id'].length > 0) return true;
  if (ev['subtype'] === 'bot_message') return true;
  if (ownBotUserId && ev['user'] === ownBotUserId) return true;
  return false;
}

/** Sign a Slack connect `state` token carrying the flow context. */
export function signSlackConnectState(
  state: SlackConnectState,
  nowMs: number = Date.now(),
): string {
  return signConnectState(
    {
      integrationId: state.integrationId,
      orgId: state.orgId,
      userId: state.userId,
      ...(state.tier ? { tier: state.tier } : {}),
    },
    nowMs,
  );
}

/** Verify and decode a Slack connect `state` token. */
export function verifySlackConnectState(
  token: string,
  nowMs: number = Date.now(),
): SlackConnectState | null {
  const decoded = verifyConnectState(token, nowMs);
  if (!decoded) return null;
  const { integrationId, orgId, userId, tier } = decoded;
  if (
    typeof integrationId !== 'string' ||
    typeof orgId !== 'string' ||
    typeof userId !== 'string'
  ) {
    return null;
  }
  if (tier !== undefined && (typeof tier !== 'string' || !SLACK_GRANT_TIERS.has(tier))) {
    return null;
  }
  return {
    integrationId,
    orgId,
    userId,
    ...(tier !== undefined ? { tier: tier as SlackGrantTier } : {}),
  };
}

function userScopesForTier(tier: SlackGrantTier | undefined): readonly string[] {
  if (tier === 'user_presence') return SLACK_USER_PRESENCE_SCOPES;
  if (tier === 'user_capture') return SLACK_USER_CAPTURE_SCOPES;
  return SLACK_USER_SCOPES;
}

/**
 * Build the Slack `oauth.v2.authorize` URL for the shared app, carrying a signed `state`.
 *
 * @param state - The signed connect state from {@link signSlackConnectState}.
 * @param options - Optional tier override (`bot`, `user_presence`, or `user_capture`).
 * @returns the authorize URL, or `null` when the Slack app is not configured.
 */
export function buildSlackAuthorizeUrl(
  state: string,
  options: SlackAuthorizeOptions = {},
): string | null {
  if (isSlackMockMode()) {
    return `${slackRedirectUri()}?code=mock&state=${encodeURIComponent(state)}`;
  }
  if (!env.SLACK_CLIENT_ID || !env.SLACK_CLIENT_SECRET) return null;
  const params = new URLSearchParams({
    client_id: env.SLACK_CLIENT_ID,
    redirect_uri: slackRedirectUri(),
    state,
  });
  if (options.tier === 'bot') {
    params.set('scope', SLACK_BOT_SCOPES.join(','));
  } else {
    params.set('user_scope', userScopesForTier(options.tier).join(','));
  }
  return `https://slack.com/oauth/v2/authorize?${params.toString()}`;
}

interface SlackAccessTeam {
  readonly id?: string;
  readonly name?: string;
}

interface SlackAccessAuthedUser {
  readonly id?: string;
  readonly access_token?: string;
  readonly scope?: string;
}

/** The subset of Slack's `oauth.v2.access` response the exchange reads. */
interface SlackAccessResponse {
  readonly ok?: boolean;
  readonly error?: string;
  readonly access_token?: string;
  readonly scope?: string;
  readonly bot_user_id?: string;
  readonly team?: SlackAccessTeam;
  readonly authed_user?: SlackAccessAuthedUser;
}

function buildMockGrant(userId: string, tier: SlackGrantTier | undefined): SlackGrant {
  const slackUserId = `U-MOCK-${userId.slice(0, 12)}`;
  if (tier === 'bot') {
    const botScope = SLACK_BOT_SCOPES.join(',');
    return {
      teamId: 'T-MOCK',
      teamName: 'Mock Workspace',
      slackUserId,
      accessToken: 'mock-bot',
      scope: botScope,
      botToken: 'mock-bot',
      botUserId: 'U-MOCK-BOT',
      botScope,
      tier: 'bot',
    };
  }
  const scope = userScopesForTier(tier).join(',');
  return {
    teamId: 'T-MOCK',
    teamName: 'Mock Workspace',
    slackUserId,
    accessToken: 'mock',
    scope,
    ...(tier ? { tier } : {}),
  };
}

function parseBotGrant(data: SlackAccessResponse): SlackGrant {
  const teamId = data.team?.id;
  const botToken = data.access_token;
  if (!teamId || !botToken) {
    throw new Error('Slack token exchange returned no bot grant');
  }
  const botScope = data.scope;
  const botUserId = data.bot_user_id;
  return {
    teamId,
    teamName: data.team.name ?? teamId,
    slackUserId: data.authed_user?.id ?? botUserId ?? teamId,
    accessToken: botToken,
    scope: botScope ?? '',
    botToken,
    ...(botUserId ? { botUserId } : {}),
    ...(botScope ? { botScope } : {}),
    tier: 'bot',
  };
}

function parseUserGrant(data: SlackAccessResponse, tier: SlackGrantTier | undefined): SlackGrant {
  const teamId = data.team?.id;
  const authedUser = data.authed_user;
  const slackUserId = authedUser?.id;
  const accessToken = authedUser?.access_token;
  if (!teamId || !slackUserId || !accessToken) {
    throw new Error('Slack token exchange returned no user grant');
  }
  const botToken = data.access_token;
  const botScope = data.scope;
  const botUserId = data.bot_user_id;
  return {
    teamId,
    teamName: data.team.name ?? teamId,
    slackUserId,
    accessToken,
    scope: authedUser.scope ?? '',
    ...(botToken ? { botToken } : {}),
    ...(botUserId ? { botUserId } : {}),
    ...(botScope ? { botScope } : {}),
    ...(tier ? { tier } : {}),
  };
}

/**
 * Exchange an OAuth `code` for a bot or personal user grant via `oauth.v2.access`.
 *
 * @param code - The authorization code Slack redirected back with.
 * @param userId - The connecting Better Auth user (drives the mock fixture identity).
 * @param tier - Optional consent tier expected for this exchange.
 * @returns the completed grant.
 * @throws {Error} when the exchange fails (`ok: false`) or required fields are missing.
 */
export async function exchangeSlackCode(
  code: string,
  userId: string,
  tier?: SlackGrantTier,
): Promise<SlackGrant> {
  if (isSlackMockMode()) {
    return buildMockGrant(userId, tier);
  }
  if (!env.SLACK_CLIENT_ID || !env.SLACK_CLIENT_SECRET) {
    throw new Error('The Slack app is not configured (SLACK_CLIENT_ID is unset)');
  }
  const res = await fetch('https://slack.com/api/oauth.v2.access', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.SLACK_CLIENT_ID,
      client_secret: env.SLACK_CLIENT_SECRET,
      code,
      redirect_uri: slackRedirectUri(),
    }),
  });
  const data = (await res.json()) as SlackAccessResponse;
  if (!data.ok) throw new Error(`Slack token exchange failed: ${data.error ?? 'unknown error'}`);
  return tier === 'bot' ? parseBotGrant(data) : parseUserGrant(data, tier);
}
