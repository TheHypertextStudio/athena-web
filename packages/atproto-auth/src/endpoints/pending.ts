/**
 * `@docket/atproto-auth` — what the app's sign-up page calls about a parked identity: read it to
 * prefill the form, create the account whose identity it is, attach it to the account the person
 * just signed in to, or discard it.
 */
import type { GenericEndpointContext } from 'better-auth';
import { APIError, createAuthEndpoint, sessionMiddleware } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import * as z from 'zod';

import { adoptDid, DID_FIELD, type DidUser, findUserByDid, noEmailAddress } from '../accounts';
import { clearPendingCookie, readPendingCookie } from '../cookies';
import type { AtprotoIdentity } from '../identity';
import { consumeParkedIdentity, peekParkedIdentity } from '../pending';

/**
 * How a DID sign-up reaches Better Auth's user-creation gate. The person's own ATProto server
 * proved the DID, which none of Better Auth's built-in methods describes, so it has its own name.
 */
const ATPROTO_SIGN_UP_SOURCE = { method: 'atproto' } as const;

/** The body of `POST /atproto/sign-up`. */
const SignUpBody = z.object({ name: z.string().trim().min(1).max(200) });

/** This browser's parked identity, without consuming it. */
async function peekPending(ctx: GenericEndpointContext): Promise<AtprotoIdentity | null> {
  const token = await readPendingCookie(ctx);
  return token ? peekParkedIdentity(ctx.context.internalAdapter, token) : null;
}

/** Consume this browser's parked identity and clear its cookie. */
async function takePending(ctx: GenericEndpointContext): Promise<AtprotoIdentity> {
  const token = await readPendingCookie(ctx);
  const identity = token ? await consumeParkedIdentity(ctx.context.internalAdapter, token) : null;
  clearPendingCookie(ctx);
  if (!identity) throw new APIError('NOT_FOUND', { code: 'ATPROTO_PENDING_NOT_FOUND' });
  return identity;
}

/**
 * Create the account whose identity is this browser's parked DID, and sign it in.
 *
 * @remarks
 * The person's server has just proven the DID, which is all an account needs. No email is asked
 * for: the account gets an address under the reserved `.invalid` domain, unverified, until the
 * person adds a real one, so nothing is ever sent to it and features that need email stay off.
 */
async function signUpWithDid(
  ctx: GenericEndpointContext,
  body: z.infer<typeof SignUpBody>,
): Promise<{ handle: string | null }> {
  const parked = await peekPending(ctx);
  if (!parked) throw new APIError('NOT_FOUND', { code: 'ATPROTO_PENDING_NOT_FOUND' });
  if (await findUserByDid(ctx, parked.did)) {
    throw new APIError('CONFLICT', { code: 'ATPROTO_ACCOUNT_IN_USE' });
  }
  const identity = await takePending(ctx);
  const adapter = ctx.context.internalAdapter;
  const user = await adapter.createUser(
    {
      name: body.name,
      email: await noEmailAddress(identity.did),
      emailVerified: false,
      [DID_FIELD]: identity.did,
    },
    ATPROTO_SIGN_UP_SOURCE,
  );
  const session = await adapter.createSession(user.id);
  await setSessionCookie(ctx, { session, user });
  return { handle: identity.handle };
}

/**
 * Make this browser's parked DID the identity of the account that is signed in now.
 *
 * @remarks
 * For a person who came back from their server without a Docket account, then signed in to the
 * one they already had. Same rules as linking: an account's DID is set once, never replaced.
 */
async function adoptPending(
  ctx: GenericEndpointContext,
  userId: string,
): Promise<{ handle: string | null }> {
  const parked = await peekPending(ctx);
  if (!parked) throw new APIError('NOT_FOUND', { code: 'ATPROTO_PENDING_NOT_FOUND' });
  // Read the row itself: the session's copy of the user can predate a DID set moments ago.
  const user = (await ctx.context.internalAdapter.findUserById(userId)) as DidUser | null;
  if (!user) throw new APIError('UNAUTHORIZED');
  const identity = await takePending(ctx);
  const result = await adoptDid(ctx, user, identity.did);
  if (result === 'taken') throw new APIError('CONFLICT', { code: 'ATPROTO_ACCOUNT_IN_USE' });
  if (result === 'different') throw new APIError('CONFLICT', { code: 'ATPROTO_IDENTITY_SET' });
  return { handle: identity.handle };
}

/**
 * The parked-identity endpoints.
 *
 * @param allowSignUp - Whether a parked DID may create an account (`POST /atproto/sign-up`).
 */
export function pendingEndpoints(allowSignUp: boolean) {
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
    adoptAtprotoPending: createAuthEndpoint(
      '/atproto/pending/adopt',
      { method: 'POST', use: [sessionMiddleware] },
      async (ctx) => ctx.json(await adoptPending(ctx, ctx.context.session.user.id)),
    ),
  };
  if (!allowSignUp) return read;
  return {
    ...read,
    signUpAtproto: createAuthEndpoint(
      '/atproto/sign-up',
      { method: 'POST', body: SignUpBody },
      async (ctx) => ctx.json(await signUpWithDid(ctx, ctx.body)),
    ),
  };
}
