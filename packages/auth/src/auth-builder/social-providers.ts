/**
 * `@docket/auth` — social OAuth provider credential checks and Better Auth provider configs.
 */
import { isRealValue } from '@docket/env';
import type { BetterAuthOptions } from 'better-auth';

import { generateAppleClientSecret, type AppleClientSecretInput } from '../apple-secret';
import type { AuthEnv, SocialProvider } from './types';

type SocialProvidersMap = NonNullable<BetterAuthOptions['socialProviders']>;

/** Result of assembling configured social OAuth providers for {@link buildAuthOptions}. */
export interface SocialProvidersConfig {
  readonly socialProviders: SocialProvidersMap;
  readonly trustedProviders: string[];
  readonly hasSocial: boolean;
  readonly hasAppleCreds: boolean;
}

/** Check whether both OAuth client ID and client secret are real-shaped values. */
function hasCredentials(
  clientId: string | undefined,
  clientSecret: string | undefined,
): clientId is string {
  return isRealValue(clientId) && isRealValue(clientSecret);
}

/**
 * The four durable Apple credentials when ALL are real-shaped, else `undefined`.
 *
 * @remarks
 * Apple's client secret is minted from these (see {@link generateAppleClientSecret}), so — unlike
 * the single id+secret pair the other providers use — "configured" means ALL FOUR are present.
 * Returning the typed object (rather than a boolean) both narrows the values to `string` for the
 * caller and is the single truth {@link configuredSocialProviders} and {@link buildAuthOptions}
 * consult (so provider availability and the minted secret never disagree).
 */
function resolveAppleCredentials({
  APPLE_CLIENT_ID,
  APPLE_TEAM_ID,
  APPLE_KEY_ID,
  APPLE_PRIVATE_KEY,
}: AuthEnv): AppleClientSecretInput | undefined {
  if (
    isRealValue(APPLE_CLIENT_ID) &&
    isRealValue(APPLE_TEAM_ID) &&
    isRealValue(APPLE_KEY_ID) &&
    isRealValue(APPLE_PRIVATE_KEY)
  ) {
    return {
      clientId: APPLE_CLIENT_ID,
      teamId: APPLE_TEAM_ID,
      keyId: APPLE_KEY_ID,
      privateKey: APPLE_PRIVATE_KEY,
    };
  }
  return undefined;
}

/** Keep the web Services ID first while accepting the native app audience for ID-token exchange. */
function resolveAppleClientIds(e: AuthEnv, webClientId: string): string | string[] {
  return isRealValue(e.APPLE_APP_CLIENT_ID) ? [webClientId, e.APPLE_APP_CLIENT_ID] : webClientId;
}

/**
 * The social providers whose OAuth credentials are actually configured in this environment.
 *
 * @remarks
 * The single source of truth for "which providers are available": a provider is on iff BOTH its
 * client id and secret are real-shaped values ({@link isRealValue}). Both {@link buildAuthOptions}
 * (to decide which providers to mount) and the public `/v1/config` endpoint (to tell the client
 * what to offer) derive availability from this — so the client never needs a parallel build-time
 * flag like `NEXT_PUBLIC_OAUTH_GOOGLE` that can drift from the real credentials.
 *
 * @param e - The validated server env slice (see {@link AuthEnv}).
 */
export function configuredSocialProviders(e: AuthEnv): SocialProvider[] {
  const providers: SocialProvider[] = [];
  if (hasCredentials(e.GOOGLE_CLIENT_ID, e.GOOGLE_CLIENT_SECRET)) providers.push('google');
  if (hasCredentials(e.GITHUB_APP_CLIENT_ID, e.GITHUB_APP_CLIENT_SECRET)) providers.push('github');
  if (hasCredentials(e.LINEAR_CLIENT_ID, e.LINEAR_CLIENT_SECRET)) providers.push('linear');
  if (hasCredentials(e.NOTION_CLIENT_ID, e.NOTION_CLIENT_SECRET)) providers.push('notion');
  if (hasCredentials(e.DISCORD_CLIENT_ID, e.DISCORD_CLIENT_SECRET)) providers.push('discord');
  if (resolveAppleCredentials(e) !== undefined) providers.push('apple');
  if (hasCredentials(e.MICROSOFT_CLIENT_ID, e.MICROSOFT_CLIENT_SECRET)) providers.push('microsoft');
  return providers;
}

/** Configure Google, GitHub, Linear, Notion, and Discord providers when credentials exist. */
function addCoreProviders(e: AuthEnv, socialProviders: SocialProvidersMap): void {
  if (isRealValue(e.GOOGLE_CLIENT_ID) && isRealValue(e.GOOGLE_CLIENT_SECRET)) {
    socialProviders.google = {
      clientId: e.GOOGLE_CLIENT_ID,
      clientSecret: e.GOOGLE_CLIENT_SECRET,
      // Sign-in receives identity only. Workspace scopes are requested incrementally by the
      // Calendar/Tasks/Drive/Gmail connect action that needs them.
      scope: ['openid', 'email', 'profile'],
      // `offline` returns a refresh token so background syncs run while nobody is signed in;
      // `select_account consent` shows the account chooser so a user can link a DIFFERENT Google
      // account each time (multi-account) and Google re-issues a refresh token on each grant.
      accessType: 'offline',
      prompt: 'select_account consent',
    };
  }
  if (isRealValue(e.GITHUB_APP_CLIENT_ID) && isRealValue(e.GITHUB_APP_CLIENT_SECRET)) {
    // Sign-in runs on the GitHub App's user-to-server OAuth (a GitHub App reuses the OAuth web
    // endpoints with its `Iv…` client id). Only `user:email` is requested — repo access is NOT a
    // sign-in scope: it comes from installing the App (Issues/PRs permission), so the scary `repo`
    // scope the retired OAuth App needed is gone.
    socialProviders.github = {
      clientId: e.GITHUB_APP_CLIENT_ID,
      clientSecret: e.GITHUB_APP_CLIENT_SECRET,
      scope: ['user:email'],
    };
  }
  if (isRealValue(e.LINEAR_CLIENT_ID) && isRealValue(e.LINEAR_CLIENT_SECRET)) {
    // `read` funds imports and `write` funds opted-in issue synchronization. Existing Linear
    // accounts that predate `write` must re-consent and surface as needs-reauth, never as a
    // write-capable connection.
    socialProviders.linear = {
      clientId: e.LINEAR_CLIENT_ID,
      clientSecret: e.LINEAR_CLIENT_SECRET,
      scope: ['read', 'write'],
    };
  }
}

/** Configure Notion, Discord, Apple, and Microsoft providers when credentials exist. */
function addExtendedProviders(
  e: AuthEnv,
  socialProviders: SocialProvidersMap,
  appleCreds: AppleClientSecretInput | undefined,
): void {
  if (isRealValue(e.NOTION_CLIENT_ID) && isRealValue(e.NOTION_CLIENT_SECRET)) {
    // Notion has no OAuth scope parameter at all: a public integration's capabilities (read
    // content, update content, insert content) are declared on the integration itself and the
    // person picks which pages to share during the consent step. So — unlike Linear — there is
    // no read-vs-write scope gate here, and the Notion connector can default write-back on.
    socialProviders.notion = {
      clientId: e.NOTION_CLIENT_ID,
      clientSecret: e.NOTION_CLIENT_SECRET,
    };
  }
  if (isRealValue(e.DISCORD_CLIENT_ID) && isRealValue(e.DISCORD_CLIENT_SECRET)) {
    // `identify` returns the user's Discord id + username via /users/@me — enough to map a
    // mentioned snowflake to this Docket user. No message/guild scopes: reading messages is the
    // relay bot's job (a separate bot token), not this user-linking grant.
    socialProviders.discord = {
      clientId: e.DISCORD_CLIENT_ID,
      clientSecret: e.DISCORD_CLIENT_SECRET,
      scope: ['identify'],
    };
  }
  if (appleCreds !== undefined) {
    // Apple's client secret is a short-lived ES256 JWT minted from the .p8 key at boot (not a
    // static env string) — see `generateAppleClientSecret`.
    //
    // Known upstream gap: Better Auth 1.6.14's built-in Apple provider never sends a
    // `code_challenge` (unlike Google, where PKCE is mandatory in the same version) — verified
    // directly in `social-providers/apple.ts`, which doesn't destructure `codeVerifier` when
    // building the authorize URL. Not something this config opts into or out of; not fixable here
    // without patching/upgrading Better Auth or moving Apple onto the `generic-oauth` plugin (which
    // supports `pkce`, but would mean hand-reimplementing Apple's `id_token` verification and
    // `response_mode=form_post`/client-secret-as-JWT handling that the built-in provider already
    // does correctly). Revisit on a future Better Auth upgrade.
    socialProviders.apple = {
      clientId: resolveAppleClientIds(e, appleCreds.clientId),
      clientSecret: generateAppleClientSecret(appleCreds),
    };
  }
  if (isRealValue(e.MICROSOFT_CLIENT_ID) && isRealValue(e.MICROSOFT_CLIENT_SECRET)) {
    socialProviders.microsoft = {
      clientId: e.MICROSOFT_CLIENT_ID,
      clientSecret: e.MICROSOFT_CLIENT_SECRET,
      // `common` serves both personal and work/school accounts; a single-tenant deployment
      // narrows it via MICROSOFT_TENANT_ID. Set explicitly — no silent fallback beyond the
      // documented multi-tenant endpoint.
      tenantId: e.MICROSOFT_TENANT_ID ?? 'common',
      // `offline_access` returns a refresh token so the background email ingest runs while
      // nobody is signed in; `Mail.ReadWrite` covers listing, reading, and mailbox actions
      // (archive/move/read-state/categories) for the Outlook connector.
      scope: [
        'openid',
        'email',
        'profile',
        'offline_access',
        'https://graph.microsoft.com/Mail.ReadWrite',
      ],
      prompt: 'select_account',
    };
  }
}

/** Build the configured Better Auth `socialProviders` map and trusted-provider list. */
export function buildSocialProviders(e: AuthEnv): SocialProvidersConfig {
  const socialProviders: SocialProvidersMap = {};
  const trustedProviders: string[] = [...configuredSocialProviders(e)];
  const appleCreds = resolveAppleCredentials(e);

  addCoreProviders(e, socialProviders);
  addExtendedProviders(e, socialProviders, appleCreds);

  return {
    socialProviders,
    trustedProviders,
    hasSocial: Object.keys(socialProviders).length > 0,
    hasAppleCreds: appleCreds !== undefined,
  };
}
