/**
 * `@docket/atproto-auth` — the Better Auth plugin: sign in with, or link, an ATProto account.
 *
 * @remarks
 * Three ways a callback can end:
 *
 * 1. **Link.** A signed-in person started the flow from their settings. The DID is attached to that
 *    same person, provided the session that returns is the session that left and the DID belongs to
 *    nobody else.
 * 2. **Sign in.** The DID is already linked, so the person gets a normal Better Auth session.
 * 3. **Unknown DID.** The identity is parked and the browser goes to the app's sign-up page
 *    ({@link AtprotoAuthOptions.signUpURL}). The plugin never creates a user on its own and never
 *    matches an existing user by email, because the email comes from a server the app does not
 *    trust. Once sign-up has produced a session, the app calls `POST /atproto/claim` to link the
 *    parked DID to the new account.
 *
 * The parked identity is bound to the browser that completed the ATProto consent by a signed,
 * HttpOnly cookie, never by a URL. A link someone else sends cannot attach their DID to your new
 * account, because their cookie is not in your browser.
 *
 * Sign-in only proves identity, so the token session is revoked as soon as the identity is read.
 * Nothing that can act on the person's repository outlives the callback.
 *
 * The plugin depends on Better Auth and the ATProto SDK only, so any app on Better Auth can mount it.
 */
import type { BetterAuthPlugin } from 'better-auth';

import { CALLBACK_PATH } from './client';
import { callbackEndpoint } from './endpoints/callback';
import { metadataEndpoints } from './endpoints/metadata';
import { pendingEndpoints } from './endpoints/pending';
import { startEndpoints } from './endpoints/start';
import { type AtprotoAuthOptions, createRuntime } from './flow';

export { PENDING_COOKIE } from './cookies';
export {
  ATPROTO_ERROR_CODES,
  ATPROTO_PROVIDER_ID,
  normalizeAccountInput,
  serverAddressFallback,
  withErrorCode,
  type AtprotoAuthOptions,
  type AtprotoOAuthClientLike,
} from './flow';

/**
 * Mount ATProto sign-in and account linking on a Better Auth instance.
 *
 * @param options - Client identity, key and app policy.
 * @returns The Better Auth plugin.
 */
export function atprotoAuth(options: AtprotoAuthOptions): BetterAuthPlugin {
  const rt = createRuntime(options);
  return {
    id: 'atproto-auth',
    endpoints: {
      ...metadataEndpoints(rt),
      ...pendingEndpoints(),
      ...startEndpoints(rt),
      ...callbackEndpoint(rt),
    },
    rateLimit: [
      {
        pathMatcher: (path) => path === '/sign-in/atproto' || path === '/atproto/link',
        window: 60,
        max: 10,
      },
      { pathMatcher: (path) => path === CALLBACK_PATH, window: 60, max: 20 },
      { pathMatcher: (path) => path.startsWith('/atproto/pending'), window: 60, max: 20 },
      { pathMatcher: (path) => path === '/atproto/claim', window: 60, max: 10 },
    ],
  };
}
