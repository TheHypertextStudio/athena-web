/**
 * `@docket/env/api` — server-side validated environment for the Hono API.
 *
 * @remarks
 * Imported at the very top of `apps/api` so the process refuses to boot with an
 * invalid contract (fail-fast 12-factor). Composes every server slice plus the
 * cross-field rules that a flat per-var schema cannot express. The only delta to
 * production is the *values* — the shape and validation are identical everywhere.
 */
import { createEnv } from '@t3-oss/env-core';

import { reportInvalidEnv } from './env-error';
import { isRealValue } from './real-value';
import {
  agentServer,
  authServer,
  connectorServer,
  dbServer,
  hostsServer,
  mcpServer,
  opsServer,
  sharedServer,
  stripeServer,
  voiceServer,
} from './slices';

const rawEnv = createEnv({
  server: {
    ...sharedServer,
    ...dbServer,
    ...authServer,
    ...stripeServer,
    ...mcpServer,
    ...agentServer,
    ...opsServer,
    ...connectorServer,
    ...hostsServer,
    ...voiceServer,
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
  skipValidation: Boolean(process.env['SKIP_ENV_VALIDATION']),
  onValidationError: reportInvalidEnv,
});

const stripSlash = (url: string): string => url.replace(/\/$/, '');

/**
 * The validated, fail-fast server environment for the Hono API, with the MCP OAuth
 * URLs resolved to their documented defaults.
 *
 * @remarks
 * The MCP authorization/resource server is core functionality and MUST be on in every
 * deploy — never gated behind deploy-specific env. The three *mechanically derivable*
 * URLs therefore default from the required base config (the registry documents each):
 *
 * - `MCP_ISSUER_URL`      ⇒ `API_URL` (the AS and RS share the API origin)
 * - `MCP_RESOURCE_URL`    ⇒ `${API_URL}/mcp` (the one canonical RS route)
 * - `OIDC_LOGIN_PAGE_URL` ⇒ `${WEB_URL}/sign-in` (the product sign-in route)
 *
 * Setting a var overrides its derivation (e.g. a non-standard sign-in route).
 * The public MCP resource uses standards-based OAuth client registration and does not
 * carry deployment-time client or Origin allowlists. The conditional spreads keep
 * `SKIP_ENV_VALIDATION` runs
 * (tests) faithful: absent base config derives nothing, so unconfigured-branch tests
 * still exercise those paths.
 */
export const env: typeof rawEnv = {
  ...rawEnv,
  ...(rawEnv.API_URL
    ? {
        MCP_ISSUER_URL: rawEnv.MCP_ISSUER_URL ?? stripSlash(rawEnv.API_URL),
        MCP_RESOURCE_URL: rawEnv.MCP_RESOURCE_URL ?? `${stripSlash(rawEnv.API_URL)}/mcp`,
      }
    : {}),
  ...(rawEnv.WEB_URL
    ? { OIDC_LOGIN_PAGE_URL: rawEnv.OIDC_LOGIN_PAGE_URL ?? `${stripSlash(rawEnv.WEB_URL)}/sign-in` }
    : {}),
};

/**
 * Every user-facing host the server needs, read straight from the environment.
 *
 * @remarks
 * One value per host, each from its own variable. Nothing is derived from anything else: a host
 * that is not configured is `undefined`, and the caller decides whether that is fatal.
 *
 * `app`, `api`, and `admin` are origins. `brief` and `athenaMail` are bare hosts, because a mail
 * host has no scheme. Use `new URL(...)` where a caller needs the other form.
 */
export const apiHosts = {
  /** Origin the product answers on (`WEB_URL`). */
  app: env.WEB_URL,
  /** Origin the API answers on (`API_URL`). */
  api: env.API_URL,
  /** Origin the operator console answers on (`ADMIN_URL`). */
  admin: env.ADMIN_URL,
  /** Origin the public Docket marketing site answers on (`MARKETING_URL`). */
  marketing: env.MARKETING_URL,
  /** Origin the public Athena site answers on (`ATHENA_SITE_URL`). */
  athenaSite: env.ATHENA_SITE_URL,
  /** Bare host published briefs are served from (`PUBLIC_BRIEF_HOST`). */
  brief: env.PUBLIC_BRIEF_HOST,
  /** Bare host Athena receives mail on (`ATHENA_INBOUND_MAIL_HOST`). */
  athenaMail: env.ATHENA_INBOUND_MAIL_HOST,
  /** CNAME target a workspace points a custom domain at (`CUSTOM_DOMAIN_CNAME_TARGET`). */
  customDomainTarget: env.CUSTOM_DOMAIN_CNAME_TARGET,
  /** WebAuthn relying-party id (`BETTER_AUTH_PASSKEY_RP_ID`). */
  passkeyRpId: env.BETTER_AUTH_PASSKEY_RP_ID,
  /** Address a person is told to write to (`SUPPORT_EMAIL`). */
  supportEmail: env.SUPPORT_EMAIL,
} as const;

/**
 * Read an origin that the caller cannot proceed without.
 *
 * @param value - The configured origin, or `undefined`.
 * @param name - The variable it comes from, for the error.
 * @returns The origin.
 * @throws {Error} When the variable is unset.
 */
export function requireEnvOrigin(value: string | undefined, name: string): string {
  if (value === undefined) throw new Error(`${name} is required but not configured.`);
  return value;
}

/**
 * Every bare host the product itself answers on.
 *
 * @remarks
 * Used to tell an incoming request apart from one arriving on a workspace's custom domain, which
 * is a routing question. `.hostname`, not `.host`: a request's `Host` header is compared without
 * a port, and `localhost:3000` would never match.
 */
export const OWN_HOSTS: readonly string[] = [
  apiHosts.app,
  apiHosts.api,
  apiHosts.admin,
  apiHosts.marketing,
  apiHosts.athenaSite,
]
  .filter((value): value is string => value !== undefined)
  .map((origin) => new URL(origin).hostname)
  .concat([apiHosts.brief, apiHosts.athenaMail].filter((v): v is string => v !== undefined));

/**
 * Whether a hostname is one Docket itself serves.
 *
 * @param host - A bare hostname.
 * @returns `true` when the host is one of the product's own.
 */
export function isOwnHost(host: string): boolean {
  return OWN_HOSTS.includes(host);
}

function failCrossField(message: string): never {
  throw new Error(`Invalid environment (cross-field): ${message}`);
}

function assertPhoneVerificationConfig(e: typeof env): void {
  const canaryEnabled =
    e.PHONE_VERIFICATION_CANARY_EMAILS?.split(',').some((email) => email.trim().length > 0) ??
    false;
  const values = [
    e.TWILIO_VERIFY_API_KEY_SID,
    e.TWILIO_VERIFY_API_KEY_SECRET,
    e.TWILIO_VERIFY_SERVICE_SID,
  ];
  if (!e.PHONE_VERIFICATION_ENABLED && !canaryEnabled) {
    if (values.some(Boolean) && !values.every(Boolean)) {
      failCrossField('Twilio Verify credentials must be configured together.');
    }
    return;
  }

  const rolloutSetting = e.PHONE_VERIFICATION_ENABLED
    ? 'PHONE_VERIFICATION_ENABLED=true'
    : 'PHONE_VERIFICATION_CANARY_EMAILS';
  const required = [
    ['TWILIO_VERIFY_API_KEY_SID', e.TWILIO_VERIFY_API_KEY_SID],
    ['TWILIO_VERIFY_API_KEY_SECRET', e.TWILIO_VERIFY_API_KEY_SECRET],
    ['TWILIO_VERIFY_SERVICE_SID', e.TWILIO_VERIFY_SERVICE_SID],
  ] as const;
  const missing = required.find(([, value]) => !value)?.[0];
  if (missing) failCrossField(`${rolloutSetting} requires ${missing}.`);
}

function assertProductionMapbox(e: typeof env, fail: (message: string) => never): void {
  if (e.APP_MODE !== 'production' || !e.WORK_LOCATION_PROJECTION_ENABLED) return;
  if (!e.MAPBOX_ACCESS_TOKEN || !isRealValue(e.MAPBOX_ACCESS_TOKEN)) {
    fail('MAPBOX_ACCESS_TOKEN is required for production saved-place geocoding.');
  }
}

function assertProviderConfig(e: typeof env): void {
  assertPhoneVerificationConfig(e);
  assertProductionMapbox(e, failCrossField);
}

function assertAsyncRunnerConfig(e: typeof env): void {
  if (!e.ATHENA_ASYNC_RUNNER_ENABLED || (e.APP_MODE !== 'production' && e.APP_MODE !== 'staging')) {
    return;
  }
  if (!e.CLOUDFLARE_ATHENA_RUNNER_URL) {
    failCrossField('ATHENA_ASYNC_RUNNER_ENABLED=true requires CLOUDFLARE_ATHENA_RUNNER_URL.');
  }
  if (!e.CLOUDFLARE_TO_DOCKET_HMAC_SECRET || !e.DOCKET_TO_CLOUDFLARE_HMAC_SECRET) {
    failCrossField('ATHENA_ASYNC_RUNNER_ENABLED=true requires both directional HMAC secrets.');
  }
  if (e.CLOUDFLARE_TO_DOCKET_HMAC_SECRET === e.DOCKET_TO_CLOUDFLARE_HMAC_SECRET) {
    failCrossField('Cloudflare execution HMAC secrets must be distinct.');
  }
}

function hasConfiguredDocketProPrice(e: typeof env): boolean {
  const candidates = [
    e.STRIPE_PRICE_DOCKET_PRO,
    e.DOCKET_PRICE_LOOKUP_DOCKET_PRO,
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- required one-release compatibility read
    e.STRIPE_PRICE_TEAM,
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- required one-release compatibility read
    e.DOCKET_PRICE_LOOKUP_TEAM,
  ];
  return candidates.some(Boolean);
}

function assertStripeKeyModes(e: typeof env, secretKey: string, publishableKey: string): void {
  const secretMode = /^(?:sk|rk)_(live|test)_/u.exec(secretKey)?.[1];
  const publishableMode = /^pk_(live|test)_/u.exec(publishableKey)?.[1];
  if (e.APP_MODE === 'production' && (secretMode !== 'live' || publishableMode !== 'live')) {
    failCrossField('production billing requires live-mode Stripe keys.');
  }
  if (e.APP_MODE !== 'production' && (secretMode !== 'test' || publishableMode !== 'test')) {
    failCrossField('non-production billing requires test-mode Stripe keys.');
  }
}

function assertActiveBillingConfig(e: typeof env, billingRolloutSetting: string): void {
  const secretKey =
    e.STRIPE_SECRET_KEY ?? failCrossField(`${billingRolloutSetting} requires STRIPE_SECRET_KEY.`);
  if (!e.STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID) {
    failCrossField(`${billingRolloutSetting} requires STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID.`);
  }
  const publishableKey =
    e.STRIPE_PUBLISHABLE_KEY ??
    failCrossField(`${billingRolloutSetting} requires STRIPE_PUBLISHABLE_KEY.`);
  if (!e.STRIPE_WEBHOOK_SECRET) {
    failCrossField(`${billingRolloutSetting} requires STRIPE_WEBHOOK_SECRET.`);
  }
  if (e.APP_MODE === 'production' && !e.STRIPE_SINGLE_SUBSCRIPTION_REDIRECT_VERIFIED_AT) {
    failCrossField(
      `${billingRolloutSetting} requires STRIPE_SINGLE_SUBSCRIPTION_REDIRECT_VERIFIED_AT.`,
    );
  }
  if (!hasConfiguredDocketProPrice(e)) {
    failCrossField(
      `${billingRolloutSetting} requires STRIPE_PRICE_DOCKET_PRO or DOCKET_PRICE_LOOKUP_DOCKET_PRO.`,
    );
  }
  assertStripeKeyModes(e, secretKey, publishableKey);
  if (e.BILLING_RECONCILIATION_MODE !== 'active') {
    failCrossField(`${billingRolloutSetting} requires BILLING_RECONCILIATION_MODE=active.`);
  }
}

function assertReconciliationOnlyBillingConfig(e: typeof env): void {
  if (!e.STRIPE_SECRET_KEY) {
    failCrossField(
      `BILLING_RECONCILIATION_MODE=${e.BILLING_RECONCILIATION_MODE} requires STRIPE_SECRET_KEY.`,
    );
  }
  if (!e.STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID) {
    failCrossField(
      `BILLING_RECONCILIATION_MODE=${e.BILLING_RECONCILIATION_MODE} requires STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID.`,
    );
  }
}

function assertBillingConfig(e: typeof env): void {
  const billingCanaryEnabled =
    e.BILLING_CANARY_EMAILS?.split(',').some((email) => email.trim().length > 0) ?? false;
  if (e.BILLING_ENABLED || billingCanaryEnabled) {
    const rolloutSetting = e.BILLING_ENABLED ? 'BILLING_ENABLED=true' : 'BILLING_CANARY_EMAILS';
    assertActiveBillingConfig(e, rolloutSetting);
    return;
  }
  if (e.BILLING_RECONCILIATION_MODE !== 'off') {
    assertReconciliationOnlyBillingConfig(e);
  }
}

function assertOAuthProxyConfig(e: typeof env): void {
  // oAuthProxy needs BOTH the shared secret and the production URL to route preview OAuth through
  // prod; half-configured would silently disable the proxy or fail the OAuth flow at runtime.
  if (Boolean(e.OAUTH_PROXY_SECRET) !== Boolean(e.OAUTH_PROXY_PRODUCTION_URL)) {
    failCrossField('OAUTH_PROXY_SECRET and OAUTH_PROXY_PRODUCTION_URL must be set together.');
  }
}

function assertLinearAgentConfig(e: typeof env): void {
  if (
    e.LINEAR_AGENT_ENABLED &&
    (!e.LINEAR_AGENT_CLIENT_ID || !e.LINEAR_AGENT_CLIENT_SECRET || !e.LINEAR_AGENT_WEBHOOK_SECRET)
  ) {
    failCrossField(
      'LINEAR_AGENT_ENABLED=true requires LINEAR_AGENT_CLIENT_ID, LINEAR_AGENT_CLIENT_SECRET, and LINEAR_AGENT_WEBHOOK_SECRET.',
    );
  }
}

function assertProductionLinearConfig(e: typeof env): void {
  const linearNames = [
    'LINEAR_CLIENT_ID',
    'LINEAR_CLIENT_SECRET',
    'LINEAR_WEBHOOK_SECRET',
  ] as const;
  if (!linearNames.some((name) => Boolean(e[name]))) return;
  for (const name of linearNames) {
    const value = e[name];
    if (typeof value !== 'string' || !isRealValue(value)) {
      failCrossField(`${name} is required for the production Linear integration.`);
    }
  }
}

function assertProductionPublishingHosts(e: typeof env): void {
  // Both roles are documented as "derived when unset" (docs/engineering/domain-cutover.md's
  // host-contract table), but no such derivation exists in code — an unset value means Publishing
  // has no destination to route a workspace's default address or a verified custom domain to.
  // Refusing to boot turns that silent gap into a deploy failure instead.
  for (const name of ['PUBLIC_BRIEF_HOST', 'CUSTOM_DOMAIN_CNAME_TARGET'] as const) {
    const value = e[name];
    if (typeof value !== 'string' || !isRealValue(value)) {
      failCrossField(`${name} is required for the production Publishing feature.`);
    }
  }
}

function assertProductionConfig(e: typeof env): void {
  if (e.APP_MODE !== 'production') return;
  // A domain cutover moves several variables, and refusing placeholder or empty values turns a
  // half-applied deploy into a boot failure instead of silently leaving a host unconfigured.
  for (const [name, value] of Object.entries(e)) {
    if (typeof value === 'string' && !isRealValue(value)) {
      failCrossField(`${name} must not contain an empty or placeholder value.`);
    }
  }
  assertProductionLinearConfig(e);
  assertProductionPublishingHosts(e);
}

/**
 * Cross-field invariants that a per-var schema cannot express. Runs at module load
 * so a misconfigured contract fails fast, the same as a missing required var.
 *
 * @throws {Error} when a paired/conditional var group is half-configured.
 */
function assertCrossFieldRules(e: typeof env): void {
  assertProviderConfig(e);
  assertBillingConfig(e);
  assertOAuthProxyConfig(e);
  assertLinearAgentConfig(e);
  assertAsyncRunnerConfig(e);
  assertProductionConfig(e);
}

if (!process.env['SKIP_ENV_VALIDATION']) {
  assertCrossFieldRules(env);
}

/** The inferred type of the validated API environment. */
export type ApiEnv = typeof env;
