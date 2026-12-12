/**
 * `@docket/auth` — Docket's policy for signing in with an ATProto (Bluesky) identity.
 *
 * @remarks
 * The protocol work lives in `@docket/atproto-auth`, which knows nothing about Docket. This module
 * decides only what Docket needs:
 *
 * - **When it is offered.** Only with a signing key and an `https` auth URL, because ATProto servers
 *   fetch Docket's client metadata from that URL. Local stacks keep passkeys only.
 * - **How Docket appears on the consent screen.** Name, home page, logo, terms and privacy policy.
 * - **What an unknown DID means.** Docket accounts are created by proving an email and enrolling a
 *   passkey, never by a third party's word. An unknown DID therefore goes to `/sign-up`, which
 *   prefills from the parked identity and links it once the new account has a session. The email an
 *   ATProto server reports is never treated as verified and never used to find an existing account.
 *
 * @see `docs/engineering/specs/atproto-sign-in.md`
 */
import { atprotoAuth } from '@docket/atproto-auth';
import { isRealValue } from '@docket/env';
import type { BetterAuthPlugin } from 'better-auth';

import type { AuthEnv } from './auth-builder/types';

/** Where an unknown DID continues: Docket's own sign-up, which reads the parked identity. */
export const ATPROTO_SIGN_UP_PATH = '/sign-up?with=atproto';

/** Where a successful ATProto sign-in lands when the caller names no destination. */
const DEFAULT_RETURN_PATH = '/open';

/**
 * Whether this deployment can offer ATProto sign-in.
 *
 * @param e - The validated auth environment.
 * @returns `true` when a real signing key and an `https` auth URL are both configured.
 */
export function atprotoSignInConfigured(e: AuthEnv): boolean {
  return isRealValue(e.ATPROTO_OAUTH_PRIVATE_JWK) && e.BETTER_AUTH_URL.startsWith('https://');
}

/**
 * The public origin people see Docket on, for the consent screen's links.
 *
 * @remarks
 * The auth server sits behind the web app's same-origin rewrite, so `BETTER_AUTH_URL` is normally
 * the product origin already. `OIDC_LOGIN_PAGE_URL` wins when set because it names the web app.
 */
function productOrigin(e: AuthEnv): string {
  return new URL(isRealValue(e.OIDC_LOGIN_PAGE_URL) ? e.OIDC_LOGIN_PAGE_URL : e.BETTER_AUTH_URL)
    .origin;
}

/**
 * Mount ATProto sign-in when configured.
 *
 * @param e - The validated auth environment.
 * @returns The plugin, or nothing when ATProto sign-in is not configured.
 */
export function configuredAtprotoPlugin(e: AuthEnv): BetterAuthPlugin[] {
  if (!atprotoSignInConfigured(e) || !e.ATPROTO_OAUTH_PRIVATE_JWK) return [];
  const origin = productOrigin(e);
  return [
    atprotoAuth({
      client: {
        authBaseURL: new URL('/api/auth', e.BETTER_AUTH_URL).toString(),
        clientName: 'Docket',
        clientUri: origin,
        logoUri: `${origin}/icons/icon-512.png`,
        tosUri: `${origin}/terms`,
        policyUri: `${origin}/privacy`,
      },
      privateJwk: e.ATPROTO_OAUTH_PRIVATE_JWK,
      defaultCallbackURL: DEFAULT_RETURN_PATH,
      defaultErrorCallbackURL: '/sign-in/atproto',
      signUpURL: ATPROTO_SIGN_UP_PATH,
    }),
  ];
}
