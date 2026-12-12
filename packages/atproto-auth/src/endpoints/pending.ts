/**
 * `@docket/atproto-auth` — what the app's sign-up page calls about a parked identity: read it to
 * prefill the form, claim it once the new account has a session, or discard it.
 */
import { APIError, createAuthEndpoint, getSessionFromCtx } from 'better-auth/api';

import { clearPendingCookie, readPendingCookie } from '../cookies';
import { ATPROTO_PROVIDER_ID, linkDid } from '../flow';
import { consumeParkedIdentity, peekParkedIdentity } from '../pending';

/** The parked-identity endpoints. */
export function pendingEndpoints() {
  return {
    atprotoPendingIdentity: createAuthEndpoint(
      '/atproto/pending',
      { method: 'GET' },
      async (ctx) => {
        const token = await readPendingCookie(ctx);
        const identity = token
          ? await peekParkedIdentity(ctx.context.internalAdapter, token)
          : null;
        if (!identity) throw new APIError('NOT_FOUND', { code: 'ATPROTO_PENDING_NOT_FOUND' });
        // The DID stays server-side; the form only needs what the person will recognize.
        return ctx.json({
          handle: identity.handle,
          displayName: identity.displayName,
          emailHint: identity.emailHint,
        });
      },
    ),
    claimAtproto: createAuthEndpoint('/atproto/claim', { method: 'POST' }, async (ctx) => {
      const session = await getSessionFromCtx(ctx);
      if (!session) throw new APIError('UNAUTHORIZED');
      const adapter = ctx.context.internalAdapter;
      const token = await readPendingCookie(ctx);
      const identity = token ? await consumeParkedIdentity(adapter, token) : null;
      clearPendingCookie(ctx);
      if (!identity) throw new APIError('NOT_FOUND', { code: 'ATPROTO_PENDING_NOT_FOUND' });
      const linked = await adapter.findAccountByProviderId(identity.did, ATPROTO_PROVIDER_ID);
      if (linked && linked.userId !== session.user.id) {
        throw new APIError('CONFLICT', { code: 'ATPROTO_ACCOUNT_IN_USE' });
      }
      if (!linked) await linkDid(adapter, session.user.id, identity);
      return ctx.json({ linked: true, handle: identity.handle });
    }),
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
}
