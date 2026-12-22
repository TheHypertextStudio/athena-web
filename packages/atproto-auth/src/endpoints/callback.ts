/**
 * `@docket/atproto-auth` — the callback, where an ATProto server returns the browser.
 *
 * @remarks
 * The callback exchanges the code, reads the identity, revokes the token session at once, and then
 * ends one of four ways: give the signed-in person's account this DID, refresh the signed-in
 * person's session after their server confirmed them, sign in the account whose DID it is, or park
 * an unknown DID for the app's sign-up page. Every ending is a redirect.
 */
import { OAuthCallbackError } from '@atproto/oauth-client-node';
import type { GenericEndpointContext } from 'better-auth';
import { createAuthEndpoint, getSessionFromCtx } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';

import { adoptDid, type DidUser, findUserByDid } from '../accounts';
import { CALLBACK_PATH } from '../client';
import { writePendingCookie } from '../cookies';
import {
  ATPROTO_ERROR_CODES,
  type AtprotoOAuthClientLike,
  type FlowState,
  parseFlowState,
  type PluginRuntime,
  withCallbackURL,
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

/** Give the DID to the person who started the link, if they are still the one signed in. */
async function finishLink(
  ctx: GenericEndpointContext,
  { state, identity }: Exchanged,
): Promise<never> {
  const current = await getSessionFromCtx(ctx);
  if (!current || current.user.id !== state.userId) {
    throw ctx.redirect(withErrorCode(state.errorCallbackURL, ATPROTO_ERROR_CODES.sessionChanged));
  }
  // Read the row itself: the session's copy of the user can predate a DID set moments ago.
  const user = (await ctx.context.internalAdapter.findUserById(current.user.id)) as DidUser | null;
  if (!user) throw ctx.redirect(withErrorCode(state.errorCallbackURL, ATPROTO_ERROR_CODES.failed));
  const result = await adoptDid(ctx, user, identity.did);
  if (result === 'taken') {
    throw ctx.redirect(withErrorCode(state.errorCallbackURL, ATPROTO_ERROR_CODES.accountInUse));
  }
  if (result === 'different') {
    throw ctx.redirect(withErrorCode(state.errorCallbackURL, ATPROTO_ERROR_CODES.identitySet));
  }
  throw ctx.redirect(state.callbackURL);
}

/**
 * Mint a fresh session for the person who asked to confirm, once their own server has signed them
 * in again. A different signed-in person, or a different ATProto account, changes nothing.
 */
async function finishConfirm(
  ctx: GenericEndpointContext,
  { state, identity }: Exchanged,
): Promise<never> {
  const current = await getSessionFromCtx(ctx);
  if (!current || current.user.id !== state.userId) {
    throw ctx.redirect(withErrorCode(state.errorCallbackURL, ATPROTO_ERROR_CODES.sessionChanged));
  }
  const user = (await ctx.context.internalAdapter.findUserById(current.user.id)) as DidUser | null;
  if (!user?.did || user.did !== identity.did) {
    throw ctx.redirect(withErrorCode(state.errorCallbackURL, ATPROTO_ERROR_CODES.wrongAccount));
  }
  return finishSignIn(ctx, state, user);
}

/** Give the account whose identity this DID is a normal session. */
async function finishSignIn(
  ctx: GenericEndpointContext,
  state: FlowState,
  user: DidUser,
): Promise<never> {
  const found = await ctx.context.internalAdapter.findUserById(user.id);
  if (!found) throw ctx.redirect(withErrorCode(state.errorCallbackURL, ATPROTO_ERROR_CODES.failed));
  const session = await ctx.context.internalAdapter.createSession(found.id);
  await setSessionCookie(ctx, { session, user: found });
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
  const { signUpURL } = rt.options;
  // Carry a destination the caller chose, such as an invitation, so sign-up can continue to it.
  const chosen = state.callbackURL !== rt.defaultCallbackURL;
  throw ctx.redirect(chosen ? withCallbackURL(signUpURL, state.callbackURL) : signUpURL);
}

/** Run a callback to one of its three endings. */
async function runCallback(rt: PluginRuntime, ctx: GenericEndpointContext): Promise<never> {
  const adapter = ctx.context.internalAdapter;
  const client = await rt.clientFor(adapter, ctx.context.secret);
  const exchanged = await exchange(rt, ctx, client);
  if (exchanged.state.intent === 'link') return finishLink(ctx, exchanged);
  if (exchanged.state.intent === 'confirm') return finishConfirm(ctx, exchanged);
  const owner = await findUserByDid(ctx, exchanged.identity.did);
  if (owner) return finishSignIn(ctx, exchanged.state, owner);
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
