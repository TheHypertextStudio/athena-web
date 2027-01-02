/**
 * `@docket/auth` — the single Better Auth configuration + passwordless sign-up challenge.
 *
 * @remarks
 * One `betterAuth()` instance, built by {@link buildAuthOptions} from the validated
 * `@docket/env/api` contract. See `auth-builder.ts` for the full option-assembly logic and
 * the module docstring there for the detailed rationale (passwordless-passkey-first,
 * env-gated plugins, MCP/OIDC binding decisions).
 */
import { decryptOAuthToken } from 'better-auth/oauth2';
import { env } from '@docket/env/api';
import { buildMailerFromEnv, type Mailer } from '@docket/mail';
import { betterAuth } from 'better-auth';
import { verifyBearerToken } from 'better-auth/oauth2';

import { buildAuthOptions } from './auth-builder';
import { resolveDemoSignIn } from './demo-access';
import { createGoogleDirectory } from './google-directory';
import { createLinkedAccountTokenFetcher } from './linked-account-token';
import { withOAuthRateLimitResponse } from './oauth-rate-limit-response';

export {
  generateRecoveryCodes,
  getRecoveryCodeStatus,
  hasRecoveryCodes,
  type RecoveryCodeStatus,
} from './backup-codes';
export { pruneUndecryptableJwks } from './jwks-recovery';
export {
  SECURITY_EVENTS_MAX_BODY_BYTES,
  SECURITY_EVENTS_WEBHOOK_BASE_PATH,
  handleDocketSecurityEvent,
  isProviderIdentityDisabled,
  isUserProviderDisabled,
  type DocketSecurityEventEnv,
  type DocketSecurityEventOptions,
  type DocketSecurityEventStore,
} from './security-events';
/**
 * Locally verify an OAuth Bearer access token (JWT, `jose`-based signature, audience and issuer
 * check against the AS's own `/jwks` endpoint — no DB round-trip). It rejects a DPoP-bound token,
 * because a bare token string cannot prove possession of the bound key. Re-exported so callers outside this
 * package (the MCP resource server in `apps/api`) never import `better-auth` directly —
 * `@docket/auth` stays the single boundary around the Better Auth configuration.
 */
export { verifyBearerToken };
export {
  effectiveOAuthClientScopes,
  hashOAuthToken,
  OAUTH_GRANT_CLAIM,
  OAuthResourceError,
  parseAuthorizationResource,
  resolveRestResourceUrl,
  resolveTokenResource,
} from './oauth-resource-contract';
export {
  createDocketAuthDatabase,
  createDocketOAuthProvider,
  DOCKET_AUTH_DATABASE_SCHEMA,
  type DocketOAuthResources,
} from './oauth-resource-provider';
export {
  authorizeOAuthBearerState,
  OAuthBearerStateError,
  type OAuthBearerGrantState,
  type OAuthBearerLiveState,
  type OAuthBearerStateVerification,
} from './oauth-bearer-state';
export {
  ensureTrustedLegacyMcpGrant,
  revokeConnectedOAuthClient,
  sweepOAuthLifecycle,
  type OAuthLifecycleSweepResult,
  type TrustedLegacyGrantInput,
} from './oauth-lifecycle';
export { generateAppleClientSecret, type AppleClientSecretInput } from './apple-secret';
export {
  LinkedAccountNotFoundError,
  type LinkedAccountToken,
  type LinkedAccountTokenRequest,
} from './linked-account-token';
export {
  createGoogleDirectory,
  staticGoogleDirectory,
  type GoogleDirectoryPort,
} from './google-directory';
export {
  highestRoleForGroups,
  isWorkspaceEmail,
  syncAllStaff,
  syncStaffFromGoogle,
  syncStaffOnSignIn,
  type StaffSyncConfig,
  type StaffSyncOutcome,
  type StaffSyncSweep,
} from './staff-google-sync';
export type { AuthDeps, AuthEnv, PasskeyUserAdapter } from './auth-builder';
export {
  restoreCredentialPlugin,
  type RestoreDatabase,
  type RestoreWebAuthn,
} from './restore-credential';
export {
  passkeyMigrationPlugin,
  type PasskeyMigrationDatabase,
  type PasskeyMigrationWebAuthn,
} from './passkey-migration';
export { atprotoSignInConfigured } from './atproto-sign-in';
export { identifyPasskeyProvider } from './passkey-label';
export {
  adminGoogleSsoEnabled,
  buildAuthOptions,
  canRemovePasskey,
  LAST_PASSKEY_MESSAGE,
  canUseGoogleOAuth,
  isAdminOrigin,
  syncStaffOnGoogleCallback,
  configuredSocialProviders,
  parseTrustedOrigins,
  resolvePasskeyUser,
  type SocialProvider,
} from './auth-builder';

/**
 * The mailer the auth instance sends verification (and future change-email) mail through.
 *
 * @remarks
 * `@docket/auth` sends from inside the Better Auth instance and has no access to the API's
 * boundary container, so it builds its own mailer from the shared env-driven selector
 * (Resend or Cloudflare in production, optional Mailpit locally, capture mock under test).
 */
// Defer mailer construction in production when there is no sender address so a deploy
// can boot and serve passkey/session traffic before transactional email is configured.
const mailerEnv = {
  APP_MODE: env.APP_MODE,
  ...(env.RESEND_API_KEY ? { RESEND_API_KEY: env.RESEND_API_KEY } : {}),
  ...(env.SMTP_HOST ? { SMTP_HOST: env.SMTP_HOST } : {}),
  ...(env.SMTP_PORT ? { SMTP_PORT: env.SMTP_PORT } : {}),
  ...(env.SMTP_SECURE ? { SMTP_SECURE: env.SMTP_SECURE } : {}),
  ...(env.SMTP_USER ? { SMTP_USER: env.SMTP_USER } : {}),
  ...(env.SMTP_PASS ? { SMTP_PASS: env.SMTP_PASS } : {}),
  ...(env.MAIL_FROM ? { MAIL_FROM: env.MAIL_FROM } : {}),
  ...(env.MAIL_SUPPORT_FROM ? { MAIL_SUPPORT_FROM: env.MAIL_SUPPORT_FROM } : {}),
  ...(env.MAIL_SECURITY_FROM ? { MAIL_SECURITY_FROM: env.MAIL_SECURITY_FROM } : {}),
};
let resolvedMailer: Mailer | undefined =
  env.APP_MODE !== 'production' || Boolean(env.MAIL_FROM)
    ? buildMailerFromEnv(mailerEnv)
    : undefined;
const mailer: Mailer = {
  send(message) {
    resolvedMailer ??= buildMailerFromEnv(mailerEnv);
    return resolvedMailer.send(message);
  },
};

/**
 * Non-production echo of the sign-up code (for e2e). Gated to `APP_MODE ∈ {local,test}`; the same
 * modes keep the echo outside production, regardless of whether local mail is captured
 * in memory or delivered to Mailpit.
 */
const devEchoSignupCode = env.APP_MODE === 'local' || env.APP_MODE === 'test';

/**
 * The Workspace group directory operator SSO reads, mounted only when SSO is switched on.
 *
 * @remarks
 * The live adapter authenticates through the GCP metadata server, so it only answers on Cloud
 * Run. Leaving it unmounted elsewhere is what keeps a developer machine from silently failing
 * every lookup: with no directory, {@link adminGoogleSsoEnabled} reports off and staff access
 * comes from `STAFF_BOOTSTRAP_EMAILS` instead.
 */
const googleDirectory = env.ADMIN_GOOGLE_SSO_ENABLED ? createGoogleDirectory() : undefined;

const configuredAuth = betterAuth(
  buildAuthOptions(env, {
    mailer,
    ...(devEchoSignupCode ? { devEchoSignupCode: true } : {}),
    ...(googleDirectory ? { googleDirectory } : {}),
    resolveDemoSignIn,
  }),
);

/** The configured auth instance, including OAuth-compatible token throttle responses. */
export const auth = {
  ...configuredAuth,
  handler: withOAuthRateLimitResponse(configuredAuth.handler),
};

/**
 * Read a provider token from the `account` table, which Better Auth stores encrypted.
 *
 * @param stored - The stored column value.
 * @returns the token the provider issued.
 */
export async function readStoredOAuthToken(stored: string): Promise<string> {
  return decryptOAuthToken(stored, await auth.$context);
}

/** The inferred type of the configured Better Auth instance. */
export type Auth = typeof auth;

/**
 * Fetch a current access token for one linked provider account, refreshing it when it expired.
 * Rejects when the user has no such account, several of them, or the provider refresh fails.
 */
export const getLinkedAccountAccessToken = createLinkedAccountTokenFetcher({
  findAccounts: async (userId) => (await auth.$context).internalAdapter.findAccounts(userId),
  getAccessToken: (selection) => auth.api.getAccessToken({ body: selection }),
});

export {
  consumeDemoBudget,
  consumeDemoBudgetInTransaction,
  DemoBudgetExceeded,
  type DemoBudgetSubject,
} from './demo-budget';

export { acquireDemoStream, DEMO_STREAM_LIFETIME_MS } from './demo-stream-budget';
