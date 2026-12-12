/**
 * `@docket/atproto-auth` — what the app's sign-up page calls about a parked identity: read it to
 * prefill the form, create the account whose identity it is, or discard it.
 */
import type { GenericEndpointContext } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import * as z from 'zod';

import { DID_FIELD, findUserByDid } from '../accounts';
import { clearPendingCookie, readPendingCookie } from '../cookies';
import type { SignUpVerifier } from '../flow';
import type { AtprotoIdentity } from '../identity';
import { consumeParkedIdentity, peekParkedIdentity } from '../pending';

/** The body of `POST /atproto/sign-up`. */
const SignUpBody = z.object({
  name: z.string().trim().min(1).max(200),
  proof: z.string().min(1).max(512),
});

/** This browser's parked identity, without consuming it. */
async function peekPending(ctx: GenericEndpointContext): Promise<AtprotoIdentity | null> {
  const token = await readPendingCookie(ctx);
  return token ? peekParkedIdentity(ctx.context.internalAdapter, token) : null;
}

/**
 * Create the account whose identity is this browser's parked DID, and sign it in.
 *
 * @remarks
 * The order matters. The parked identity is only peeked until every check has passed, so a
 * person whose email already has an account can sign in there and adopt the DID without
 * starting over at their server. The app's proof is checked once, by the app, and is single use.
 */
async function signUpWithDid(
  ctx: GenericEndpointContext,
  verify: SignUpVerifier,
  body: z.infer<typeof SignUpBody>,
): Promise<{ handle: string | null }> {
  const adapter = ctx.context.internalAdapter;
  const parked = await peekPending(ctx);
  if (!parked) throw new APIError('NOT_FOUND', { code: 'ATPROTO_PENDING_NOT_FOUND' });
  if (await findUserByDid(ctx, parked.did)) {
    throw new APIError('CONFLICT', { code: 'ATPROTO_ACCOUNT_IN_USE' });
  }
  const verified = await verify(ctx, body);
  if (!verified) throw new APIError('BAD_REQUEST', { code: 'ATPROTO_SIGN_UP_UNVERIFIED' });
  if (await adapter.findUserByEmail(verified.email)) {
    throw new APIError('CONFLICT', { code: 'ATPROTO_EMAIL_IN_USE' });
  }
  const token = await readPendingCookie(ctx);
  const identity = token ? await consumeParkedIdentity(adapter, token) : null;
  clearPendingCookie(ctx);
  if (identity?.did !== parked.did) {
    throw new APIError('NOT_FOUND', { code: 'ATPROTO_PENDING_NOT_FOUND' });
  }
  const user = await adapter.createUser({
    name: verified.name,
    email: verified.email,
    emailVerified: true,
    [DID_FIELD]: identity.did,
  });
  const session = await adapter.createSession(user.id);
  await setSessionCookie(ctx, { session, user });
  return { handle: identity.handle };
}

/**
 * The parked-identity endpoints.
 *
 * @param verifySignUp - The app's proof check; without it there is no sign-up endpoint.
 */
export function pendingEndpoints(verifySignUp: SignUpVerifier | undefined) {
  const read = {
    atprotoPendingIdentity: createAuthEndpoint(
      '/atproto/pending',
      { method: 'GET' },
      async (ctx) => {
        const identity = await peekPending(ctx);
        if (!identity) throw new APIError('NOT_FOUND', { code: 'ATPROTO_PENDING_NOT_FOUND' });
        // The DID stays server-side; the form only needs what the person will recognize.
        return ctx.json({
          handle: identity.handle,
          displayName: identity.displayName,
          emailHint: identity.emailHint,
        });
      },
    ),
    discardAtprotoPending: createAuthEndpoint(
      '/atproto/pending/discard',
      { method: 'POST' },
      async (ctx) => {
        const token = await readPendingCookie(ctx);
        if (token) await ctx.context.internalAdapter.deleteVerificationByIdentifier(token);
        clearPendingCookie(ctx);
        return ctx.json({ discarded: true });
      },
    ),
  };
  if (!verifySignUp) return read;
  return {
    ...read,
    signUpAtproto: createAuthEndpoint(
      '/atproto/sign-up',
      { method: 'POST', body: SignUpBody },
      async (ctx) => ctx.json(await signUpWithDid(ctx, verifySignUp, ctx.body)),
    ),
  };
}
