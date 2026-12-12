/**
 * `@docket/atproto-auth` — the Better Auth plugin: sign in with, or link, an ATProto account.
 *
 * @remarks
 * Four ways a callback can end:
 *
 * 1. **Adopt.** A signed-in person whose account has no DID started the flow from their settings.
 *    The DID becomes their account's identity (`user.did`), provided the session that returns is
 *    the session that left and no other account has the DID. A DID is set once and never swapped.
 * 2. **Sign in.** An account has this DID, so the person gets a normal Better Auth session. A move
 *    to another server changes nothing, because the DID stays the same.
 * 3. **Unknown DID.** The identity is parked and the browser goes to the app's sign-up page
 *    ({@link AtprotoAuthOptions.signUpURL}). The plugin never creates a user from the callback and
 *    never matches an existing user by email, because the email comes from a server the app does
 *    not trust. The page either creates the account (`POST /atproto/sign-up`, a name and nothing
 *    else: the account starts without an email) or, for a person who already has one, signs in
 *    there and calls `POST /atproto/pending/adopt`.
 * 4. **Confirm.** A signed-in person whose account has a DID confirms a sensitive action
 *    (`POST /atproto/confirm`). Their server signs them in again (`prompt=login`), and the callback
 *    mints a fresh session only if the session and the DID that come back are the ones that left.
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

import { DID_FIELD } from './accounts';
import { CALLBACK_PATH } from './client';
import { callbackEndpoint } from './endpoints/callback';
import { metadataEndpoints } from './endpoints/metadata';
import { pendingEndpoints } from './endpoints/pending';
import { startEndpoints } from './endpoints/start';
import { type AtprotoAuthOptions, createRuntime } from './flow';

export { DID_FIELD } from './accounts';
export { PENDING_COOKIE } from './cookies';
export {
  ATPROTO_ERROR_CODES,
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
    schema: {
      user: {
        fields: {
          // The account's DID: its identity, set by the plugin only, never by a client.
          [DID_FIELD]: { type: 'string', required: false, unique: true, input: false },
        },
      },
    },
    endpoints: {
      ...metadataEndpoints(rt),
      ...pendingEndpoints(options.allowSignUp === true),
      ...startEndpoints(rt),
      ...callbackEndpoint(rt),
    },
    rateLimit: [
      {
        pathMatcher: (path) =>
          path === '/sign-in/atproto' || path === '/atproto/link' || path === '/atproto/confirm',
        window: 60,
        max: 10,
      },
      { pathMatcher: (path) => path === CALLBACK_PATH, window: 60, max: 20 },
      { pathMatcher: (path) => path.startsWith('/atproto/pending'), window: 60, max: 20 },
      {
        pathMatcher: (path) => path === '/atproto/sign-up' || path === '/atproto/pending/adopt',
        window: 60,
        max: 10,
      },
    ],
  };
}
