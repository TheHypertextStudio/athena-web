/**
 * `@docket/env` — environment slices (typed zod fragments).
 *
 * @remarks
 * Each slice is a plain object of `name → ZodType` so that spreading it into a
 * `createEnv({ server })` literal preserves the key types (which is what gives the
 * validated `env` object its static shape). The per-app compositions (`./api`,
 * `./web`, `./marketing`, `./admin`) spread the slices they need; `./registry`
 * re-references these same schemas so the var contract has one declaration site.
 *
 * Validation is intentionally lenient on *format* (e.g. `DATABASE_URL` is
 * `min(1)`, not a strict URL) because the local zero-external-accounts build uses
 * a `pglite:`-scheme connection string and placeholder keys — the
 * app container, not this package, decides real-vs-test-double per integration.
 */
import { z } from 'zod';

/**
 * Coerce the required string env representation of a boolean (`"true"`/`"false"`) to a real
 * boolean. There is no default: every boolean flag must be set explicitly (no hidden config
 * default — see DECISIONS "config fail-fast").
 */
const boolFromString = () => z.enum(['true', 'false']).transform((v) => v === 'true');

/** A comma-separated allowlist containing only Android WebAuthn application origins. */
const nativePasskeyOrigins = z.string().refine((value) => {
  if (value.trim() === '') return true;
  return value
    .split(',')
    .every((origin) => /^android:apk-key-hash:[A-Za-z0-9_-]+$/.test(origin.trim()));
}, 'Expected comma-separated android:apk-key-hash origins');

/** Shared across every deployable (server scope). */
export const sharedServer = {
  /**
   * Runtime mode — the ONE intentionally-defaulted var. It is framework/runtime-managed
   * (`next dev` → development, `next build` → production, the API process → development) and
   * must NOT be set in `.env` files, so a default is the correct, non-hidden behavior.
   */
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Forces local test doubles when `local`/`test`; staging and production use real adapters. */
  APP_MODE: z.enum(['local', 'test', 'staging', 'production']),
  API_URL: z.string().min(1),
  /**
   * Public origin of the product web app (sign-in + OAuth consent pages). The MCP
   * OAuth defaults derive from it (`OIDC_LOGIN_PAGE_URL = ${WEB_URL}/sign-in`), so the
   * authorization server is on in every deploy without MCP-specific configuration.
   */
  WEB_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive(),
};

/** Database (Drizzle client + migrations). */
export const dbServer = {
  DATABASE_URL: z.string().min(1),
  /** Unpooled string used for migrations; falls back to `DATABASE_URL` when absent. */
  DATABASE_URL_UNPOOLED: z.string().min(1).optional(),
};

/** Better Auth core + passkey + social providers (all-or-nothing pairs enforced at composition). */
export const authServer = {
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.string().min(1),
  BETTER_AUTH_TRUSTED_ORIGINS: z.string().optional(),
  BETTER_AUTH_ALLOWED_HOSTS: z.string().optional(),
  BETTER_AUTH_COOKIE_DOMAIN: z.string().optional(),
  BETTER_AUTH_PASSKEY_RP_ID: z.string().min(1),
  /** Temporary previous RP accepted only by the native passkey migration ceremony. */
  BETTER_AUTH_PASSKEY_LEGACY_RP_ID: z.string().min(1).optional(),
  BETTER_AUTH_PASSKEY_RP_NAME: z.string().min(1),
  /** CSV of Android application origins accepted by the passkey verifier. */
  BETTER_AUTH_PASSKEY_NATIVE_ORIGINS: nativePasskeyOrigins.optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /** Optional comma-separated Google OAuth client IDs accepted as RISC SET `aud`. */
  GOOGLE_RISC_CLIENT_IDS: z.string().optional(),
  /** Microsoft Entra ID application (client) id for Sign in with Microsoft (absent → provider hidden). */
  MICROSOFT_CLIENT_ID: z.string().optional(),
  /** Microsoft Entra ID client secret — paired with `MICROSOFT_CLIENT_ID`. */
  MICROSOFT_CLIENT_SECRET: z.string().optional(),
  /** Microsoft Entra ID tenant id (`common` serves personal and work/school accounts when unset). */
  MICROSOFT_TENANT_ID: z.string().optional(),
  /** Whether Google OAuth is open to every production user; false keeps it test-user-only. */
  GOOGLE_OAUTH_PUBLIC: boolFromString(),
  /** CSV of Docket account emails allowed to link Google while public access is disabled. */
  GOOGLE_OAUTH_TEST_EMAILS: z.string().optional(),
  /**
   * Whether the operator console offers Google Workspace sign-in. Off keeps the console
   * passkey-only and leaves the group sync dormant, so a half-configured Workspace never
   * becomes a way in.
   */
  ADMIN_GOOGLE_SSO_ENABLED: boolFromString(),
  /**
   * CSV of `group-email:role` pairs mapping Google Groups onto staff tiers, e.g.
   * `docket-support@example.com:support,docket-admins@example.com:superadmin`. Role defaults
   * to `superadmin` when a pair omits it. Absent or unparseable ⇒ the sync CHANGES nothing —
   * it declines to decide rather than reading "no mapping" as "nobody is an operator", so
   * clearing this mid-edit cannot revoke everyone. Required in practice whenever
   * `ADMIN_GOOGLE_SSO_ENABLED` is on.
   */
  ADMIN_GOOGLE_GROUP_ROLES: z.string().optional(),
  /**
   * The Google Workspace domain operator sign-in is confined to. Required in practice whenever
   * `ADMIN_GOOGLE_SSO_ENABLED` is on: an absent domain means NOTHING is granted, because the
   * permissive reading would silently widen operator SSO to every Google account on earth.
   */
  GOOGLE_WORKSPACE_DOMAIN: z.string().optional(),
  /**
   * Public HTTPS callback URL Docket registers with Google Calendar push-notification
   * `watch` subscriptions (`POST {this}` receives `X-Goog-*` headers at
   * `/webhooks/calendar/google`, e.g. `https://api.docket.app/webhooks/calendar/google`).
   * Explicit, no default: absent ⇒ `registerOrRenewWatches` no-ops entirely (push hints are
   * disabled, but the scheduled sweep still polls every layer, so sync keeps working).
   */
  GOOGLE_CALENDAR_WEBHOOK_URL: z.string().optional(),
  /** Kill switch for outbound canonical work-location projection; inbound bootstrap remains on. */
  WORK_LOCATION_PROJECTION_ENABLED: boolFromString(),
  /**
   * GitHub App numeric id — the JWT `iss` used to mint short-lived installation access tokens
   * (the firehose/mirror data plane). The single GitHub App is the ONLY GitHub credential:
   * it powers sign-in (user-to-server OAuth), the issue/PR connector, and the webhook firehose
   * — there is no separate OAuth App. Absent ⇒ the GitHub connector falls back to the mock.
   */
  GITHUB_APP_ID: z.string().optional(),
  /**
   * GitHub App URL slug — builds the install URL `https://github.com/apps/<slug>/installations/new`
   * the connect flow redirects users to (self-serve install on their own account, or an org).
   */
  GITHUB_APP_SLUG: z.string().optional(),
  /**
   * GitHub App OAuth client id — the user-to-server flow that powers GitHub sign-in, the
   * "my issues" pull, and identity mapping. (A GitHub App reuses the OAuth web endpoints with
   * this `Iv…`-prefixed client id; replaces the retired OAuth-App `GITHUB_CLIENT_ID`.)
   */
  GITHUB_APP_CLIENT_ID: z.string().optional(),
  /** GitHub App OAuth client secret — user-to-server token exchange (paired with the client id). */
  GITHUB_APP_CLIENT_SECRET: z.string().optional(),
  /**
   * GitHub App private key, **base64-encoded PEM** (single line so it survives line-based `.env`
   * upserts). Signs the app JWT exchanged for 1h installation tokens. Lenient here; the
   * `@docket/integrations` resolver decodes + decides real-vs-mock.
   */
  GITHUB_APP_PRIVATE_KEY: z.string().optional(),
  /** GitHub App webhook signing secret — verifies inbound `X-Hub-Signature-256` firehose events. */
  GITHUB_APP_WEBHOOK_SECRET: z.string().optional(),
  LINEAR_CLIENT_ID: z.string().optional(),
  LINEAR_CLIENT_SECRET: z.string().optional(),
  /**
   * Lovelace OAuth app client id, registered at `developer.uselovelace.com`. Funds "Sign in with
   * Lovelace" so a person can authorize Athena to run model turns on their own Lattice devices.
   * Absent ⇒ the Lattice section in Settings renders as unavailable and the Connect control never
   * appears; Athena stays on the routed default backend for everyone.
   */
  LATTICE_CLIENT_ID: z.string().optional(),
  /** Previous public client ID for encrypted grants and attempts created before identity recording. */
  LATTICE_LEGACY_CLIENT_ID: z.string().optional(),
  /** Lovelace OAuth app client secret — paired with `LATTICE_CLIENT_ID`. */
  LATTICE_CLIENT_SECRET: z.string().optional(),
  /**
   * Explicit Lovelace accounts issuer URL. Required before Lattice can be offered.
   */
  LATTICE_ACCOUNTS_ISSUER: z.url().optional(),
  /**
   * Explicit Lattice resource and gateway URL. Required before Lattice can be offered.
   */
  LATTICE_GATEWAY_URL: z.url().optional(),
  /** OAuth resource identifier when it differs from the callable gateway URL. */
  LATTICE_RESOURCE_URL: z.url().optional(),
  /**
   * Notion public-integration OAuth client id. Funds BOTH sign-in linking and the Notion
   * connector's API calls — Notion's grant is a single workspace bot token with read+write, so
   * (unlike Linear) there is no additional scope to request before two-way sync works.
   */
  NOTION_CLIENT_ID: z.string().optional(),
  /** Notion public-integration OAuth client secret — paired with `NOTION_CLIENT_ID`. */
  NOTION_CLIENT_SECRET: z.string().optional(),
  /**
   * Notion webhook subscription verification token — verifies `POST /internal/ingest/notion`.
   *
   * @remarks
   * Unlike Linear's app secret, this is minted per **subscription**: Notion sends it once, in the
   * unsigned handshake delivery, and signs every later delivery with it. Absent → the Notion
   * mirror falls back to its polling cadence, which is the designed safety net rather than an
   * outage.
   */
  NOTION_WEBHOOK_TOKEN: z.string().optional(),
  /** App-level Linear webhook signing secret — verifies inbound ambient-observation events. */
  LINEAR_WEBHOOK_SECRET: z.string().optional(),
  /** Explicit release gate for the Linear Agent runtime. Credentials alone never enable it. */
  LINEAR_AGENT_ENABLED: boolFromString(),
  /**
   * Linear **Agent** platform OAuth app client id — funds a distinct, workspace-level
   * `actor=app` install (Settings → API → Agents), separate from the `LINEAR_CLIENT_ID` data-sync
   * sign-in app above. Absent ⇒ the "Add to Linear" agent install is unavailable (falls back to
   * no-op), same degrade shape as `GITHUB_APP_ID`.
   */
  LINEAR_AGENT_CLIENT_ID: z.string().optional(),
  /** Linear Agent platform OAuth app client secret — paired with `LINEAR_AGENT_CLIENT_ID`. */
  LINEAR_AGENT_CLIENT_SECRET: z.string().optional(),
  /**
   * Linear Agent platform webhook signing secret — verifies inbound `AgentSessionEvent`
   * deliveries. A separate secret from `LINEAR_WEBHOOK_SECRET`: the Agent platform is a
   * categorically different Linear feature from the data-sync webhooks that secret verifies.
   */
  LINEAR_AGENT_WEBHOOK_SECRET: z.string().optional(),
  /** Shared Slack app OAuth client id for the dual-grant Slack integration. */
  SLACK_CLIENT_ID: z.string().optional(),
  /** Shared Slack app OAuth client secret for the dual-grant Slack integration. */
  SLACK_CLIENT_SECRET: z.string().optional(),
  /** Shared Slack app signing secret for verifying Events API, interactions, and slash commands. */
  SLACK_SIGNING_SECRET: z.string().optional(),
  /**
   * Apple **Services ID** (e.g. `com.docket.web`) — the OAuth `client_id` for "Sign in with Apple"
   * and the `sub` of the client-secret JWT. Unlike the other providers, Apple's client secret is
   * not a static string: it is a short-lived ES256 JWT minted at boot from the four `APPLE_*` vars
   * below (see `@docket/auth`'s `generateAppleClientSecret`). The provider is on iff ALL FOUR are
   * real-shaped — absent ⇒ provider hidden. Web-only (no native iOS ID-token flow).
   */
  APPLE_CLIENT_ID: z.string().optional(),
  /** Native Apple app identifier accepted as a Sign in with Apple token audience. */
  APPLE_APP_CLIENT_ID: z.string().optional(),
  /** Apple 10-char Team ID — the `iss` of the client-secret JWT. Paired all-or-nothing with the other `APPLE_*` vars. */
  APPLE_TEAM_ID: z.string().optional(),
  /** Apple Sign-in key id (the `.p8` key's Key ID) — the `kid` JWT header. */
  APPLE_KEY_ID: z.string().optional(),
  /**
   * Apple Sign-in private key, the `.p8` **PKCS#8 PEM**. Multiline — store with escaped `\n`
   * (or on one line); `@docket/auth` normalizes the `\n` back to real newlines before signing.
   * Signs the ES256 client-secret JWT. Lenient here (`optional`); the auth builder decides
   * real-vs-hidden via {@link isRealValue} over all four `APPLE_*` vars.
   */
  APPLE_PRIVATE_KEY: z.string().optional(),
  /**
   * Private ES256 key (a P-256 JWK as JSON, with a `kid`) that signs Docket's ATProto OAuth token
   * requests. Docket is a confidential ATProto client, so its metadata document publishes the public
   * half at `/api/auth/atproto/jwks.json`. Absent ⇒ "Continue with Bluesky" is hidden. Generate with
   * `node scripts/generate-atproto-oauth-key.mjs`. Rotating it only affects sign-ins in flight.
   */
  ATPROTO_OAUTH_PRIVATE_JWK: z.string().optional(),
  /**
   * Shared secret for Better Auth's `oAuthProxy` plugin — lets preview/branch deployments run the
   * social-OAuth flow through production (whose callback URL is the only one registered with the
   * provider) instead of needing their own unpredictable redirect URI registered. Must be the SAME
   * value on every environment that participates (prod + previews). Paired with
   * {@link authServer.OAUTH_PROXY_PRODUCTION_URL}; both unset ⇒ the plugin is not mounted and OAuth
   * runs directly against each environment's own (registered) callback.
   */
  OAUTH_PROXY_SECRET: z.string().optional(),
  /**
   * The production product origin `oAuthProxy` routes preview/dev OAuth through (e.g.
   * `https://app.docket.app`) — the one host whose `/api/auth/callback/*` is registered with the
   * provider. Paired with {@link authServer.OAUTH_PROXY_SECRET} (all-or-nothing).
   */
  OAUTH_PROXY_PRODUCTION_URL: z.string().optional(),
};

/** Stripe billing (server scope; publishable key is a client var). */
export const stripeServer = {
  STRIPE_SECRET_KEY: z.string().optional(),
  /** Hypertext Studio Stripe account pinned to every provider request. */
  STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID: z
    .string()
    .regex(/^acct_[A-Za-z0-9]+$/u)
    .optional(),
  /** Browser-safe Stripe key returned through `/v1/config`; stored server-side for runtime deploys. */
  STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  DOCKET_PRICE_LOOKUP_DOCKET_PRO: z.string().optional(),
  STRIPE_PRICE_DOCKET_PRO: z.string().optional(),
  /** Stripe lookup key for Docket for Teams base monthly billing (`docket_teams_monthly`). */
  DOCKET_PRICE_LOOKUP_DOCKET_TEAMS: z.string().optional(),
  /** Stripe price id (`price_...`) for Docket for Teams base monthly billing. */
  STRIPE_PRICE_DOCKET_TEAMS: z.string().optional(),
  /** @deprecated One-release compatibility for the former Docket Team product name. */
  DOCKET_PRICE_LOOKUP_TEAM: z.string().optional(),
  /** @deprecated The annual Team product is no longer sold. */
  DOCKET_PRICE_LOOKUP_TEAM_ANNUAL: z.string().optional(),
  /** @deprecated One-release compatibility for the former Docket Team product name. */
  STRIPE_PRICE_TEAM: z.string().optional(),
  STRIPE_BILLING_PORTAL_CONFIG_ID: z.string().optional(),
  STRIPE_SINGLE_SUBSCRIPTION_REDIRECT_VERIFIED_AT: z.iso.datetime({ offset: true }).optional(),
  /** CSV of verified Better Auth account emails admitted during the controlled billing canary. */
  BILLING_CANARY_EMAILS: z.string().optional(),
  BILLING_ENABLED: boolFromString(),
  BILLING_RECONCILIATION_MODE: z.enum(['off', 'shadow', 'active']),
};

/** Remote MCP server (OAuth 2.1 RS) configuration. */
export const mcpServer = {
  /** Public OpenAI domain ownership token; absent disables the challenge endpoint. */
  OPENAI_APPS_CHALLENGE: z.string().optional(),
  MCP_ISSUER_URL: z.string().optional(),
  MCP_RESOURCE_URL: z.string().optional(),
  OIDC_LOGIN_PAGE_URL: z.string().optional(),
  MCP_TASKS_ENABLED: boolFromString(),
  /** Optional remote MCP endpoint URL for the day-boundary extension adapter. */
  DAY_BOUNDARY_MCP_URL: z.url().optional(),
};

/** Agent runtime for Athena's configured model backend. */
export const agentServer = {
  ANTHROPIC_API_KEY: z.string().optional(),
  /** Anthropic-compatible Cloudflare AI Gateway URL. Requires the matching token to activate. */
  CLOUDFLARE_AI_GATEWAY_BASE_URL: z.url().optional(),
  /** Cloudflare token used to authorize an AI Gateway request. */
  CLOUDFLARE_AI_GATEWAY_TOKEN: z.string().min(1).optional(),
  /** Google Cloud project used by the ADC-backed Vertex backend. */
  GOOGLE_CLOUD_PROJECT: z.string().min(1).optional(),
  /** Vertex location. `global` is the production default. */
  GOOGLE_CLOUD_LOCATION: z.string().min(1).optional(),
  /** Optional model override for the selected Athena backend. */
  ATHENA_MODEL: z.string().min(1).optional(),
  // Seals org-held remote-MCP credentials (AES-256-GCM). Base64, exactly 32 bytes when
  // decoded; the connect route refuses to store a credential without it.
  CREDENTIALS_ENCRYPTION_KEY: z.string().optional(),
  // The per-session turn budget for the agentic loop. Required at process validation so a
  // deployment can never boot into a state where an operator diagnostic reaches a request path.
  AGENT_MAX_TURNS: z.coerce.number().int().min(1).max(200),
  /** Optional per-user Athena run limit; absent uses the product default of eight. */
  ATHENA_MAX_CONCURRENT_RUNS: z.coerce.number().int().min(1).max(64).optional(),
  /** Route personal Athena generations through the durable Cloudflare execution bridge. */
  ATHENA_ASYNC_RUNNER_ENABLED: boolFromString(),
  /** Explicit deployment admission control; absence pauses new notification triage. */
  NOTIFICATION_TRIAGE_DISPATCH: z.enum(['enabled', 'paused']).optional(),
  /** HTTPS origin of the Cloudflare runner Worker when asynchronous execution is enabled. */
  CLOUDFLARE_ATHENA_RUNNER_URL: z.url().optional(),
  /** HMAC secret authenticating Cloudflare callbacks to Docket. */
  CLOUDFLARE_TO_DOCKET_HMAC_SECRET: z.string().min(32).optional(),
  /** Distinct HMAC secret authenticating Docket dispatches to Cloudflare. */
  DOCKET_TO_CLOUDFLARE_HMAC_SECRET: z.string().min(32).optional(),
};

/**
 * Live voice and inbound telephony (Athena's voice mode and phone number).
 *
 * @remarks
 * Every var is optional, and that is the seam rather than an oversight: with none of them set the
 * API runs the fixture-backed realtime and telephony doubles, so the whole voice + phone stack is
 * developable and testable with zero external accounts. Supplying values is what promotes it to
 * the real providers — the local/production difference is values, never code paths.
 *
 * `TWILIO_AUTH_TOKEN` is the shared secret every inbound call webhook is authenticated with; a
 * production deploy that sets `TWILIO_ACCOUNT_SID` without it is refused at boot, because an
 * unauthenticated telephony webhook lets anyone on the internet impersonate a caller.
 */
export const voiceServer = {
  /** Public phone-verification release gate. Credentials never override this flag. */
  PHONE_VERIFICATION_ENABLED: boolFromString(),
  /** CSV of verified Better Auth emails admitted before public verification opens. */
  PHONE_VERIFICATION_CANARY_EMAILS: z.string().optional(),
  /** Realtime speech credential for the browser voice channel (ephemeral secrets are minted from it). */
  OPENAI_API_KEY: z.string().min(1).optional(),
  /** Optional OpenAI API base URL (such as a Cloudflare AI Gateway `/openai` endpoint). */
  OPENAI_API_BASE: z.url().optional(),
  /** Realtime model id; defaults to the adapter's pinned model when absent. */
  VOICE_REALTIME_MODEL: z.string().min(1).optional(),
  /** Synthesized voice id; defaults to the adapter's pinned voice when absent. */
  VOICE_REALTIME_VOICE: z.string().min(1).optional(),
  /** Twilio account the Athena phone number belongs to. */
  TWILIO_ACCOUNT_SID: z.string().min(1).optional(),
  /** Twilio auth token — the key every inbound webhook signature is verified against. */
  TWILIO_AUTH_TOKEN: z.string().min(1).optional(),
  /** The E.164 number people call to reach Athena. */
  TWILIO_PHONE_NUMBER: z.string().min(1).optional(),
  /** Verify service that owns phone-linking codes and fraud controls. */
  TWILIO_VERIFY_SERVICE_SID: z.string().min(1).optional(),
  /** Scoped API key SID used only for managed phone verification. */
  TWILIO_VERIFY_API_KEY_SID: z.string().min(1).optional(),
  /** Secret paired with the scoped Verify API key. */
  TWILIO_VERIFY_API_KEY_SECRET: z.string().min(1).optional(),
};

/** Cron secret, observability, blob/export storage, and transactional email. */
export const opsServer = {
  CRON_SECRET: z.string().min(1),
  SENTRY_DSN: z.string().optional(),
  /** Private GCS bucket; the runtime service account supplies ADC without a storage secret. */
  GCS_BLOB_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/)
    .optional(),
  /** Private Cloudflare R2 bucket for binary artifacts (preferred over GCS when configured). */
  R2_BLOB_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
    .optional(),
  /** Cloudflare account id owning the R2 artifact bucket. */
  R2_ACCOUNT_ID: z.string().min(1).optional(),
  /** Cloudflare R2 S3-compatible access key id for the private artifact bucket. */
  R2_ACCESS_KEY_ID: z.string().min(1).optional(),
  /** Cloudflare R2 S3-compatible secret access key for the private artifact bucket. */
  R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /** Resend API key for production transactional email over HTTPS, and inbound body reads. */
  RESEND_API_KEY: z.string().min(1).optional(),
  /**
   * Resend key used only for Athena's outgoing mail.
   *
   * @remarks
   * Keeps account mail on its own transport. Setting `RESEND_API_KEY` would move account mail to
   * Resend too, which breaks it while its sender domain is verified only with Cloudflare.
   */
  ATHENA_MAIL_SEND_API_KEY: z.string().min(1).optional(),
  /** Dedicated receiving API key; absent uses the existing transactional key. */
  RESEND_RECEIVING_API_KEY: z.string().min(1).optional(),
  /**
   * Signing secret (`whsec_…`) for Athena's inbound-mail webhook endpoint.
   *
   * @remarks
   * Required in production alongside a receiving API key (or `RESEND_API_KEY`) before inbound mail will run at all:
   * an unauthenticated receiving endpoint would let anyone on the internet write into a
   * person's Athena inbox. Absent in local/test, where the fixture adapter runs offline.
   */
  RESEND_INBOUND_WEBHOOK_SECRET: z.string().min(1).optional(),
  /** Receiving-API base override for inbound message bodies. Absent ⇒ Resend's own endpoint. */
  RESEND_RECEIVING_API_BASE: z.string().min(1).optional(),
  /**
   * SMTP relay host for transactional email (`SmtpMailer`). Local: Mailpit (`localhost`).
   * Absent/placeholder ⇒ the mock `CaptureMailer` is used. Lenient (`min(1)`, optional);
   * the `@docket/integrations` resolver, not this schema, decides real-vs-mock.
   */
  SMTP_HOST: z.string().min(1).optional(),
  /** SMTP port (string form; coerced/validated by the adapter). 587 STARTTLS, 465 TLS, 1025 Mailpit. */
  SMTP_PORT: z.string().min(1).optional(),
  /** Whether SMTP uses implicit TLS from the start (`"true"`/`"false"`; defaults per port). */
  SMTP_SECURE: z.string().min(1).optional(),
  /** SMTP auth username (omit for unauthenticated relays such as Mailpit). */
  SMTP_USER: z.string().min(1).optional(),
  /** SMTP auth password (omit for unauthenticated relays such as Mailpit). */
  SMTP_PASS: z.string().min(1).optional(),
  /** From-address every transactional email is sent as (`"Name <addr>"` or a bare address). */
  /**
   * Default from-address for transactional email (`MAIL_FROM`), e.g.
   * `"Docket <hello@clearthedocket.com>"`. Must accept human replies; `no-reply@` addresses are
   * rejected at boot.
   */
  MAIL_FROM: z.string().min(1).optional(),
  /** Support from-address for account-lifecycle and data-export mail (`MAIL_SUPPORT_FROM`). */
  MAIL_SUPPORT_FROM: z.string().min(1).optional(),
  /** Security from-address for passkey, recovery, and email-change notices (`MAIL_SECURITY_FROM`). */
  MAIL_SECURITY_FROM: z.string().min(1).optional(),
  /** HTTP SMS provider send endpoint. Absent/placeholder ⇒ the mock SMS sender is used. */
  SMS_ENDPOINT: z.string().min(1).optional(),
  /** HTTP SMS provider API key. */
  SMS_API_KEY: z.string().min(1).optional(),
  /** SMS sender number configured with the provider. */
  SMS_FROM: z.string().min(1).optional(),
  /** HTTP push provider send endpoint. Absent/placeholder ⇒ the mock push sender is used. */
  PUSH_ENDPOINT: z.string().min(1).optional(),
  /** HTTP push provider API key. */
  PUSH_API_KEY: z.string().min(1).optional(),
  /** Push provider application id/bundle id. */
  PUSH_APP_ID: z.string().min(1).optional(),
  /**
   * Dev-only operator bootstrap allowlist: comma-separated `email[:role]` (role ∈
   * support|finance|superadmin, default superadmin). In non-production, a signed-in user
   * whose email is listed is lazily granted that staff tier on first `/admin` hit — the
   * one mechanism that works under embedded PGlite (single-process), where a separate seed
   * CLI cannot open the DB while the API holds it. Ignored entirely when `APP_MODE` is
   * `production`. Lenient string here; `scripts/seed-staff.ts` + the staff guard parse it.
   */
  STAFF_BOOTSTRAP_EMAILS: z.string().optional(),
};

/**
 * The user-facing host contract — the variables `./hosts` resolves every product host from.
 *
 * @remarks
 * All optional, and that is the design: `PUBLIC_ROOT_DOMAIN` alone moves the entire product to
 * a new apex, because every other host derives from it (`api.<apex>`, `admin.<apex>`,
 * `briefs.<apex>`). The per-host variables exist so the staged cutover in
 * `docs/engineering/domain-cutover.md` can move one host at a time, and so today's production —
 * where `WEB_URL` and `API_URL` are unrelated names on a shared apex — keeps working unchanged.
 *
 * `ATHENA_INBOUND_MAIL_HOST` is the one deliberate exception to the rule that no user-facing
 * Docket or Athena host may remain on the legacy apex (see
 * packages/env/tests/hosts/legacy-host-policy.test.ts): the interim receiving domain may sit off
 * the product apex, and it is a configuration value precisely so the final domain replaces it
 * without a code change.
 */
export const hostsServer = {
  /** Registrable apex Docket owns, e.g. `docket.place`. Absent ⇒ derived from `WEB_URL`. */
  PUBLIC_ROOT_DOMAIN: z.string().min(1).optional(),
  /** Operator back-office origin. Absent ⇒ `https://admin.<apex>`. */
  ADMIN_URL: z.string().min(1).optional(),
  /** Public marketing site origin (e.g. `https://clearthedocket.com`). */
  MARKETING_URL: z.string().min(1).optional(),
  /** Public Athena product site origin (e.g. `https://athena.clearthedocket.com`). */
  ATHENA_SITE_URL: z.string().min(1).optional(),
  /** Host serving slug-based published briefs. Absent ⇒ `briefs.<apex>`. */
  PUBLIC_BRIEF_HOST: z.string().min(1).optional(),
  /**
   * Domain Athena receives mail on (an `inbox.athena.*` host on the interim apex today, the
   * final Athena apex later — `docs/engineering/domain-cutover.md` §7 carries the exact value).
   * Never derived: a derived value would claim a host with no MX records,
   * and every inbound message would bounce while the config looked healthy.
   */
  ATHENA_INBOUND_MAIL_HOST: z.string().min(1).optional(),
  /** Host a workspace's verified custom domain must `CNAME` to. Absent ⇒ the brief host. */
  CUSTOM_DOMAIN_CNAME_TARGET: z.string().min(1).optional(),
  /** Support address published to Lovelace with the OAuth client. Absent ⇒ none is published. */
  SUPPORT_EMAIL: z.string().min(1).optional(),
};

/** Public client vars (Next.js `NEXT_PUBLIC_*`). */
export const clientShared = {
  NEXT_PUBLIC_API_URL: z.string().min(1),
  NEXT_PUBLIC_APP_URL: z.string().min(1),
  /** Browser-visible mirror of `BETTER_AUTH_PASSKEY_RP_ID` for WebAuthn Signal API calls. */
  NEXT_PUBLIC_PASSKEY_RP_ID: z.string().min(1),
  /** Browser-visible mirror of `PUBLIC_ROOT_DOMAIN`. Absent ⇒ derived from `NEXT_PUBLIC_APP_URL`. */
  NEXT_PUBLIC_ROOT_DOMAIN: z.string().min(1).optional(),
  /** Browser-visible mirror of `PUBLIC_BRIEF_HOST`, for links to a published brief. */
  NEXT_PUBLIC_BRIEF_HOST: z.string().min(1).optional(),
  /** Browser-visible mirror of `SUPPORT_EMAIL`, printed on the privacy and terms pages. */
  NEXT_PUBLIC_SUPPORT_EMAIL: z.string().min(1).optional(),
  /**
   * Chrome origin-trial token for the Email Verification Protocol, registered for the web app's
   * origin. Absent ⇒ sign-up always uses the emailed code.
   */
  NEXT_PUBLIC_EMAIL_VERIFICATION_TRIAL_TOKEN: z.string().min(1).optional(),
};

/**
 * Third-party connectors (`RealConnector`). Each provider's OAuth token / API key is
 * supplied per-connection from the stored credential (not env); these optional
 * variables only override the provider API base for self-hosted / non-public hosts
 * (e.g. GitHub Enterprise). Absent/placeholder ⇒ the provider's public API base is
 * used. Lenient (`min(1)`, optional) so the local zero-account build boots on blanks;
 * the `@docket/integrations` resolver, not this schema, decides real-vs-mock.
 */
export const connectorServer = {
  /** Server-held Mapbox token for permanent saved-place geocoding. */
  MAPBOX_ACCESS_TOKEN: z.string().min(1).optional(),
  /** GitHub REST API base override (e.g. `https://ghe.example.com/api/v3`). */
  GITHUB_API_BASE: z.string().min(1).optional(),
  /** Linear GraphQL API base override (defaults to `https://api.linear.app`). */
  LINEAR_API_BASE: z.string().min(1).optional(),
  /** Gmail REST API base override. */
  GOOGLE_GMAIL_API_BASE: z.string().min(1).optional(),
  /** Google Calendar REST API base override. */
  GOOGLE_CALENDAR_API_BASE: z.string().min(1).optional(),
  /** Google Tasks REST API base override. */
  GOOGLE_TASKS_API_BASE: z.string().min(1).optional(),
  /**
   * Comma-separated connector ids this deployment does not offer yet. The API checks each id
   * against the provider catalog at boot, because this package cannot import that catalog.
   */
  CONNECTORS_WITHHELD: z.string().optional(),
};
