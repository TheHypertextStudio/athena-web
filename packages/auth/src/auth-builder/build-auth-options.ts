/**
 * `@docket/auth` — pure Better Auth option assembly from validated env and injected deps.
 */
import { genId } from '@docket/db';
import type { BetterAuthOptions } from 'better-auth';

import { changeEmailConfirmationEmail } from '../emails';
import { oauthTokenRateLimit } from '../oauth-refresh-rate-limit';
import { createDocketAuthDatabase } from '../oauth-resource-provider';
import { buildAuthHooks, buildDatabaseHooks } from './hooks';
import { localCookieDomain, parseTrustedOrigins, resolveAuthOrigins } from './origins';
import { buildAuthPlugins } from './plugins';
import { buildSocialProviders } from './social-providers';
import type { AuthDeps, AuthEnv } from './types';

/**
 * How long a session stays valid without any activity (30 days). Chosen deliberately for a
 * passkey-first app: re-authentication is a cheap Face ID / Touch ID tap, so a long idle window
 * trades little security for markedly less friction. Overrides Better Auth's 7-day default.
 */
const SESSION_EXPIRES_IN_S = 60 * 60 * 24 * 30;

/**
 * How long a session is considered "fresh" for Better Auth's own fresh-session middleware (5
 * minutes). Kept in lockstep with the app-level `requireFreshSession` window in
 * `apps/api/src/routes/me-account.ts` / `me-recovery.ts` so high-risk actions demand a recent
 * re-auth consistently on both the framework and application gates.
 */
const SESSION_FRESH_AGE_S = 60 * 5;

/**
 * Build the Better Auth configuration from the validated environment + injected boundaries.
 *
 * @remarks
 * Pure (no module-level side effects): both the provider-present and provider-absent
 * branches are unit-testable directly. Provider availability is the same set
 * {@link configuredSocialProviders} reports. `nextCookies()` is always pushed LAST.
 *
 * @param e - The validated auth-relevant environment slice.
 * @param deps - Injected boundaries (mailer, db, etc.) the auth instance needs.
 * @returns the assembled Better Auth options.
 */
export function buildAuthOptions(e: AuthEnv, deps: AuthDeps): BetterAuthOptions {
  const { socialProviders, trustedProviders, hasSocial, hasAppleCreds } = buildSocialProviders(e);
  const { passkeyOrigins, trustedOrigins } = resolveAuthOrigins(e, hasAppleCreds);
  const plugins = buildAuthPlugins(e, deps, passkeyOrigins);

  // When `BETTER_AUTH_ALLOWED_HOSTS` lists one or more host patterns, switch `baseURL` to
  // Better Auth's dynamic config: the per-request base URL is derived from the incoming
  // request host (validated against this allowlist), so one instance serves preview
  // deployments and multiple custom domains. `BETTER_AUTH_URL` stays the
  // `fallback` for unmatched/header-less requests. Unset ⇒ the static-string behavior is
  // byte-identical to before (no proxy-header trust). See the dynamic-base-url guide.
  const allowedHosts = parseTrustedOrigins(e.BETTER_AUTH_ALLOWED_HOSTS);
  const dynamicBaseURL = allowedHosts.length > 0;

  // Hosted apps proxy auth on their own origin. Only the local OAuth relay needs cookies
  // shared between api.docket.localhost and the local browser app; reject broader deployment scope.
  const cookieDomain = localCookieDomain(e);

  return {
    secret: e.BETTER_AUTH_SECRET,
    baseURL: dynamicBaseURL
      ? { allowedHosts, fallback: e.BETTER_AUTH_URL, protocol: 'auto' }
      : e.BETTER_AUTH_URL,
    trustedOrigins,
    // Identity removal is owned by Docket's `/v1/me/identities/:provider/:accountId` route so
    // dependent connector checks and the passkey lockout guard cannot be bypassed through the
    // framework's generic endpoint.
    disabledPaths: [
      '/unlink-account',
      '/passkey/list-user-passkeys',
      '/passkey/update-passkey',
      '/passkey/delete-passkey',
    ],
    hooks: buildAuthHooks(e, deps),
    database: createDocketAuthDatabase(),
    // Brute-force / abuse protection. Better Auth enables the limiter in production only (dev/test
    // stay unthrottled); `storage: 'database'` (the `rate_limit` table) keeps counters consistent
    // across serverless instances rather than per-process memory. The global `max` is a generous
    // ceiling; `customRules` tighten the sensitive auth surfaces. The sign-up + recovery challenge
    // plugins layer their own per-path `rateLimit` arrays on top (request-code / verify-code /
    // recovery-challenge / verify-backup-code).
    rateLimit: {
      storage: 'database',
      window: 60,
      max: 120,
      customRules: {
        '/sign-in/passkey': { window: 60, max: 20 },
        '/passkey/verify-authentication': { window: 60, max: 20 },
        '/oauth2/consent': { window: 60, max: 20 },
        '/oauth2/token': oauthTokenRateLimit,
        '/oauth2/register': { window: 60, max: 5 },
      },
    },
    advanced: {
      // `joins` reads a session and its user in one trip. It relies on the auth relations in
      // `@docket/db`; without them Better Auth falls back to one query for each table.
      database: { generateId: () => genId(), joins: true },
      // The auth handler sits behind the Next rewrite proxy, so the browser-facing host
      // only reaches it via `x-forwarded-host` — which the dynamic resolver honors ONLY
      // when proxy headers are trusted. Safe here: hosts are still allowlist-validated.
      ...(dynamicBaseURL ? { trustedProxyHeaders: true } : {}),
      ...(cookieDomain ? { crossSubDomainCookies: { enabled: true, domain: cookieDomain } } : {}),
    },
    ...(hasSocial
      ? {
          socialProviders,
          account: {
            encryptOAuthTokens: true,
            accountLinking: {
              enabled: true,
              trustedProviders,
              // Explicit linking is session-gated; an external work account may legitimately use
              // a different email and must never rewrite the user's Docket login identity.
              allowDifferentEmails: true,
            },
          },
        }
      : {}),
    plugins,
    session: {
      expiresIn: SESSION_EXPIRES_IN_S,
      freshAge: SESSION_FRESH_AGE_S,
      // A late account-A response can pair A's signed `session_data` cache with B's
      // `session_token` and report A as the active user. Better Auth 1.7 compares the cached token
      // on some reads, but every read stays authoritative so no response path can mix accounts.
      disableSessionRefresh: true,
      cookieCache: { enabled: false },
    },
    // Every Docket user is created with `emailVerified: true` (signup proves inbox ownership
    // before an account ever exists — see `resolvePasskeyUser`), so this callback is not
    // expected to fire in normal operation. It is still required: Better Auth's `/change-email`
    // handler gates on `emailVerification.sendVerificationEmail` being configured even on the
    // already-verified path (see `user.changeEmail.sendChangeEmailConfirmation` below), and it is
    // the correct fallback if a user's `emailVerified` were ever false.
    emailVerification: {
      sendVerificationEmail: async ({ user: target, url }) => {
        await deps.mailer.send({
          to: target.email,
          ...changeEmailConfirmationEmail({ name: target.name, newEmail: target.email, url }),
        });
      },
    },
    user: {
      changeEmail: {
        enabled: true,
        // Sent to the CURRENT (old) address, never the new one: confirming a change from the
        // inbox being left is what stops an attacker who merely knows or guessed the new address
        // from silently redirecting the account's identity. Clicking the link both verifies the
        // new address and completes the swap (Better Auth's `/verify-email` endpoint).
        sendChangeEmailConfirmation: async ({ user: current, newEmail, url }) => {
          await deps.mailer.send({
            to: current.email,
            ...changeEmailConfirmationEmail({ name: current.name, newEmail, url }),
          });
        },
      },
    },
    databaseHooks: buildDatabaseHooks(),
  };
}
