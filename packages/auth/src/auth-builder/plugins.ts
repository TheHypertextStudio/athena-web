/**
 * `@docket/auth` — Better Auth plugin assembly for passkeys, recovery, OAuth AS, and test stubs.
 */
import { isRealValue } from '@docket/env';
import { OAUTH_ISSUABLE_SCOPES } from '@docket/identity-access/oauth-scope-contract';
import type { BetterAuthPlugin } from 'better-auth';
import { nextCookies } from 'better-auth/next-js';
import { genericOAuth, jwt, oAuthProxy, twoFactor } from 'better-auth/plugins';

import { configuredAtprotoPlugin } from '../atproto-sign-in';
import { demoLink } from '../demo-link';
import { resolveRestResourceUrl } from '../oauth-resource-contract';
import { createDocketOAuthProvider } from '../oauth-resource-provider';
import { recoveryChallenge } from '../recovery-challenge';
import { restoreCredentialPlugin } from '../restore-credential';
import { signupChallenge } from '../signup-challenge';
import { parseTrustedOrigins } from './origins';
import { buildPasskeyPlugin, configuredPasskeyMigration } from './passkey';
import type { AuthDeps, AuthEnv } from './types';

/**
 * The `test-oauth` `generic-oauth` provider's OAuth2 client credentials.
 *
 * @remarks
 * Not secrets: this identity provider is Docket's own fake authorization server
 * (`apps/api/src/lib/oauth-stub-provider.ts`), never Google/GitHub/etc., and it is only ever
 * reachable when {@link buildAuthOptions} mounts the provider below — `local`/`test` only, see
 * the gate at its call site. `packages/auth` must never import from `apps/api` (that is the
 * reverse of the real dependency direction, which runs `apps → packages`), so the two files
 * hardcode these exact literal values independently rather than sharing a module. A drift
 * between them fails loudly and immediately: the stub's `/token` endpoint rejects the mismatched
 * `client_id`/`client_secret` with `invalid_grant`, so the e2e ceremony test that exercises this
 * provider cannot pass silently on a stale value.
 */
const TEST_OAUTH_CLIENT_ID = 'docket-test-oauth-client';
/** @see {@link TEST_OAUTH_CLIENT_ID} */
const TEST_OAUTH_CLIENT_SECRET = 'docket-test-oauth-client-secret';

/**
 * The base URL of the local/test-only fake authorization server the `test-oauth` provider talks
 * to, derived from `BETTER_AUTH_URL` (never a separate origin/port — see
 * `apps/api/src/lib/oauth-stub-provider.ts`'s remarks: it is mounted on the exact same Hono
 * server as `/api/auth/*`, gated the same way in `apps/api/src/server.ts`).
 */
function testOAuthStubBaseUrl(betterAuthUrl: string): string {
  return `${betterAuthUrl.replace(/\/+$/, '')}/api/auth-test/oauth-stub`;
}

/** Build the first-party Docket OAuth authorization server + JWT plugins when configured. */
function configuredDocketOAuthProvider(e: AuthEnv): BetterAuthPlugin[] {
  if (!isRealValue(e.OIDC_LOGIN_PAGE_URL)) return [];
  const issuer = new URL('/api/auth', e.MCP_ISSUER_URL ?? e.BETTER_AUTH_URL).toString();
  const consentPage = new URL('/oauth/authorize', new URL(e.OIDC_LOGIN_PAGE_URL).origin).toString();
  return [
    // The provider requires the JWT plugin because Docket verifies access tokens locally at each
    // protected resource. Discovery and RFC 9207 authorization responses use the API auth mount.
    //
    // `disableSettingJwtHeader`: the plugin otherwise reads the signing key and signs a token on
    // every session lookup, to send a `set-auth-jwt` header that no Docket client reads. Tokens are
    // still issued by the token endpoints.
    jwt({ jwt: { issuer }, disableSettingJwtHeader: true }),
    createDocketOAuthProvider(
      {
        loginPage: e.OIDC_LOGIN_PAGE_URL,
        consentPage,
        // This is the only client scope catalog. Separate registration defaults can pin a DCR
        // client below this ceiling and make later consent unable to add a required capability.
        scopes: [...OAUTH_ISSUABLE_SCOPES],
        grantTypes: ['authorization_code', 'refresh_token'],
        accessTokenExpiresIn: 60 * 15,
        refreshTokenExpiresIn: 60 * 60 * 24 * 30,
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        // MCP clients register a loopback http callback and often omit `application_type`. The
        // provider would treat them as web clients and refuse the callback, so a loopback or
        // custom-scheme callback marks the client native instead.
        clientRegistrationDefaultApplicationType: 'infer',
      },
      {
        issuer,
        mcpResource: isRealValue(e.MCP_RESOURCE_URL)
          ? e.MCP_RESOURCE_URL
          : new URL('/mcp', e.BETTER_AUTH_URL).toString(),
        restResource: resolveRestResourceUrl(
          isRealValue(e.API_URL) ? e.API_URL : new URL(e.BETTER_AUTH_URL).origin,
        ),
      },
    ),
  ];
}

/**
 * Mount the `test-oauth` generic-OAuth provider in `local` and `test` environments only.
 *
 * @remarks
 * A REAL OAuth 2.0 client provider (Better Auth's `genericOAuth` plugin) that performs a
 * genuine authorize → code → token → userinfo ceremony against a fake identity provider Docket
 * itself runs (`apps/api/src/lib/oauth-stub-provider.ts`) — never against Google, GitHub, or any
 * real service. Exists solely so production authentication's OAuth-provider sign-in clause can
 * be proven with a real Better Auth session mint at the end of a real ceremony: no environment this code
 * runs in — including CI — has a real third-party OAuth account to complete one against, and the
 * six `socialProviders` blocks are out of scope for that fixture (they mount real
 * providers' endpoints, not a stand-in). Gated structurally out of `plugins` whenever `APP_MODE`
 * is `staging`, `production`, or unset.
 */
function configuredTestOAuthPlugin(e: AuthEnv): BetterAuthPlugin[] {
  if (e.APP_MODE !== 'local' && e.APP_MODE !== 'test') return [];
  return [
    genericOAuth({
      config: [
        {
          providerId: 'test-oauth',
          clientId: TEST_OAUTH_CLIENT_ID,
          clientSecret: TEST_OAUTH_CLIENT_SECRET,
          authorizationUrl: `${testOAuthStubBaseUrl(e.BETTER_AUTH_URL)}/authorize`,
          tokenUrl: `${testOAuthStubBaseUrl(e.BETTER_AUTH_URL)}/token`,
          userInfoUrl: `${testOAuthStubBaseUrl(e.BETTER_AUTH_URL)}/userinfo`,
          scopes: ['openid', 'email', 'profile'],
          // No PKCE: the stub AS is a same-process fixture reached over plain server-to-server
          // HTTP, not a public client — matches none of the six real providers above needing it
          // either (PKCE is for public/native clients that cannot hold a client secret).
          pkce: false,
        },
      ],
    }),
  ];
}

/**
 * Assemble the Better Auth plugins array in invariant order (`nextCookies()` always pushed LAST).
 */
export function buildAuthPlugins(
  e: AuthEnv,
  deps: AuthDeps,
  passkeyOrigins: string[] | undefined,
): BetterAuthPlugin[] {
  const plugins: BetterAuthPlugin[] = [
    buildPasskeyPlugin(e, passkeyOrigins),
    // Account recovery codes (backup codes). Configured backup-codes-only for this passwordless,
    // passkey-first app: `allowPasswordless` lets passkey users enable/manage codes without a
    // password; `skipVerificationOnEnable` enables immediately (no TOTP verify step); TOTP is
    // disabled and OTP is never configured, so the only second factor is the recovery code, stored
    // encrypted at rest (keyed by `BETTER_AUTH_SECRET`). See the recovery bridge below.
    twoFactor({
      issuer: e.BETTER_AUTH_PASSKEY_RP_NAME,
      allowPasswordless: true,
      skipVerificationOnEnable: true,
      totpOptions: { disable: true },
      backupCodeOptions: { storeBackupCodes: 'encrypted' },
    }),
    // Bridges the locked-out recovery case (no passkey ⇒ no session ⇒ no `two_factor` challenge
    // cookie). Mints that cookie from an email so the unmodified `verifyBackupCode` can run.
    recoveryChallenge(),
    // Email-verification challenge that gates passwordless sign-up: proves inbox ownership and
    // mints the single-use intent `resolvePasskeyUser` consumes, so a passkey is never bound to an
    // unverified email. Closes the pre-registration account-takeover found in the security audit:
    // an unauthenticated caller could register a passkey against an email they did not control.
    signupChallenge({
      mailer: deps.mailer,
      nativeOrigins: parseTrustedOrigins(e.BETTER_AUTH_PASSKEY_NATIVE_ORIGINS),
      ...(deps.devEchoSignupCode ? { devEchoCode: true } : {}),
    }),
    demoLink(deps.resolveDemoSignIn),
    restoreCredentialPlugin(e, deps.restoreWebAuthn, deps.restoreDatabase),
    ...configuredPasskeyMigration(e, deps),
    ...configuredTestOAuthPlugin(e),
    ...configuredDocketOAuthProvider(e),
    // Sign in with an ATProto (Bluesky) identity. Mounted only with a signing key and an https
    // auth URL; an unknown identity continues through the passkey sign-up above.
    ...configuredAtprotoPlugin(e),
  ];

  // oAuthProxy lets preview/branch deployments run social OAuth through production: only prod's
  // callback URL is registered with the provider, and previews (whose URL can't be pre-registered)
  // proxy the flow through it. Mounted only when BOTH the shared secret and the production URL are
  // configured — unset (local/first-setup) ⇒ OAuth runs directly against the env's own callback.
  if (isRealValue(e.OAUTH_PROXY_SECRET) && isRealValue(e.OAUTH_PROXY_PRODUCTION_URL)) {
    plugins.push(
      oAuthProxy({ productionURL: e.OAUTH_PROXY_PRODUCTION_URL, secret: e.OAUTH_PROXY_SECRET }),
    );
  }
  plugins.push(nextCookies());
  return plugins;
}
