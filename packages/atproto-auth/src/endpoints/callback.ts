/**
 * `@docket/atproto-auth` — the callback, where an ATProto server returns the browser.
 *
 * @remarks
 * The callback exchanges the code, reads the identity, revokes the token session at once, and then
 * ends one of three ways: link to the signed-in person, sign in a linked person, or park an unknown
 * DID for the app's sign-up page. Every ending is a redirect.
 */
import { OAuthCallbackError } from '@atproto/oauth-client-node';
import type { GenericEndpointContext } from 'better-auth';
import { createAuthEndpoint, getSessionFromCtx } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';

import { CALLBACK_PATH } from '../client';
import { writePendingCookie } from '../cookies';
import {
  ATPROTO_ERROR_CODES,
  ATPROTO_PROVIDER_ID,
  type AtprotoOAuthClientLike,
  type FlowState,
  linkDid,
  parseFlowState,
  type PluginRuntime,
  withErrorCode,
} from '../flow';
import { type AtprotoIdentity, readIdentity } from '../identity';
import { parkIdentity } from '../pending';

/** A finished exchange: where to go next and who came back. */
interface Exchanged {
  readonly state: FlowState;
  readonly identity: AtprotoIdentity;
}

/** The callback's string query parameters. */
function callbackParams(query: unknown): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries((query ?? {}) as Record<string, unknown>)) {
    if (typeof value === 'string') params.set(key, value);
  }
  return params;
}

/** The redirect for a callback the server or the SDK rejected. */
function rejectedRedirect(rt: PluginRuntime, error: unknown, params: URLSearchParams): string {
  const state = error instanceof OAuthCallbackError ? parseFlowState(error.state) : null;
  const denied = params.get('error') === 'access_denied';
  return withErrorCode(
    state?.errorCallbackURL ?? rt.defaultErrorCallbackURL,
    denied ? ATPROTO_ERROR_CODES.denied : ATPROTO_ERROR_CODES.failed,
  );
}

/** Exchange the code, read the identity and revoke the tokens. Redirects on any failure. */
async function exchange(
  rt: PluginRuntime,
  ctx: GenericEndpointContext,
  client: AtprotoOAuthClientLike,
): Promise<Exchanged> {
  const params = callbackParams(ctx.query);
  let result: Awaited<ReturnType<AtprotoOAuthClientLike['callback']>>;
  try {
    result = await client.callback(params);
  } catch (error) {
    throw ctx.redirect(rejectedRedirect(rt, error, params));
  }
  let identity: AtprotoIdentity;
  try {
    identity = await readIdentity(result.session, client.identityResolver);
  } finally {
    // Identity only: revoke the tokens and drop the stored session right away.
    await result.session.signOut().catch(() => undefined);
  }
  const state = parseFlowState(result.state);
  if (!state) {
    throw ctx.redirect(withErrorCode(rt.defaultErrorCallbackURL, ATPROTO_ERROR_CODES.failed));
  }
  return { state, identity };
}

/** Attach the DID to the person who started the link, if they are still the one signed in. */
async function finishLink(
  ctx: GenericEndpointContext,
  { state, identity }: Exchanged,
  linkedUserId: string | null,
): Promise<never> {
  const current = await getSessionFromCtx(ctx);
  if (!current || current.user.id !== state.userId) {
    throw ctx.redirect(withErrorCode(state.errorCallbackURL, ATPROTO_ERROR_CODES.sessionChanged));
  }
  if (linkedUserId !== null && linkedUserId !== current.user.id) {
    throw ctx.redirect(withErrorCode(state.errorCallbackURL, ATPROTO_ERROR_CODES.accountInUse));
  }
  if (linkedUserId === null) await linkDid(ctx.context.internalAdapter, current.user.id, identity);
  throw ctx.redirect(state.callbackURL);
}

/** Give the linked person a normal session. */
async function finishSignIn(
  ctx: GenericEndpointContext,
  state: FlowState,
  userId: string,
): Promise<never> {
  const adapter = ctx.context.internalAdapter;
  const user = await adapter.findUserById(userId);
  if (!user) throw ctx.redirect(withErrorCode(state.errorCallbackURL, ATPROTO_ERROR_CODES.failed));
  const session = await adapter.createSession(user.id);
  await setSessionCookie(ctx, { session, user });
  throw ctx.redirect(state.callbackURL);
}

/** Park an unknown DID for the app's sign-up page, bound to this browser. */
async function parkForSignUp(
  rt: PluginRuntime,
  ctx: GenericEndpointContext,
  { state, identity }: Exchanged,
): Promise<never> {
  if (!rt.options.signUpURL) {
    throw ctx.redirect(withErrorCode(state.errorCallbackURL, ATPROTO_ERROR_CODES.notLinked));
  }
  const token = await parkIdentity(ctx.context.internalAdapter, identity);
  await writePendingCookie(ctx, token);
  throw ctx.redirect(rt.options.signUpURL);
}

/** Run a callback to one of its three endings. */
async function runCallback(rt: PluginRuntime, ctx: GenericEndpointContext): Promise<never> {
  const adapter = ctx.context.internalAdapter;
  const client = await rt.clientFor(adapter, ctx.context.secret);
  const exchanged = await exchange(rt, ctx, client);
  const linked = await adapter.findAccountByProviderId(exchanged.identity.did, ATPROTO_PROVIDER_ID);
  if (exchanged.state.intent === 'link') return finishLink(ctx, exchanged, linked?.userId ?? null);
  if (linked) return finishSignIn(ctx, exchanged.state, linked.userId);
  return parkForSignUp(rt, ctx, exchanged);
}

/**
 * The callback endpoint.
 *
 * @param rt - The shared plugin runtime.
 */
export function callbackEndpoint(rt: PluginRuntime) {
  return {
    atprotoCallback: createAuthEndpoint(CALLBACK_PATH, { method: 'GET' }, (ctx) =>
      runCallback(rt, ctx),
    ),
  };
}
