/**
 * `@docket/auth` — trusted-origin, passkey-origin, and local cookie-domain helpers.
 */
import { isRealValue } from '@docket/env';

import type { AuthEnv } from './types';

/** Passkey and Better Auth origin configuration derived from env and RP ID. */
export interface PasskeyOriginConfig {
  readonly pluginOrigins: string[] | undefined;
  readonly trustedOrigins: string[];
}

/** Combined origin resolution result used by {@link buildAuthOptions}. */
export interface ResolvedAuthOrigins {
  readonly passkeyOrigins: string[] | undefined;
  readonly trustedOrigins: string[];
}

/** Parse `BETTER_AUTH_TRUSTED_ORIGINS` (comma list) into a trimmed, empties-dropped array. */
export function parseTrustedOrigins(raw: string | undefined): string[] {
  return (
    raw
      ?.split(',')
      .map((s) => s.trim())
      .filter(Boolean) ?? []
  );
}

/** Derive the associated-domain origin used by Apple passkeys outside local development. */
function applePasskeyOrigins(rpID: string): string[] {
  return /(^|\.)localhost$/.test(rpID) ? [] : [new URL(`https://${rpID}`).origin];
}

/** Keep the passkey plugin and Better Auth's request-origin gate on one origin set. */
function resolvePasskeyOrigins(
  browserOrigins: readonly string[],
  nativeOrigins: readonly string[],
  rpID: string,
): PasskeyOriginConfig {
  const appleOrigins = applePasskeyOrigins(rpID);
  const trustedOrigins = [...new Set([...browserOrigins, ...appleOrigins, ...nativeOrigins])];
  return {
    pluginOrigins: appleOrigins.length > 0 || nativeOrigins.length > 0 ? trustedOrigins : undefined,
    trustedOrigins,
  };
}

/** Derive the temporary Apple-platform origin admitted only while old-RP migration is mounted. */
function legacyPasskeyOrigins(
  e: Pick<AuthEnv, 'BETTER_AUTH_PASSKEY_LEGACY_RP_ID' | 'BETTER_AUTH_PASSKEY_RP_ID'>,
): string[] {
  const legacyRpId = e.BETTER_AUTH_PASSKEY_LEGACY_RP_ID;
  if (!legacyRpId || legacyRpId === e.BETTER_AUTH_PASSKEY_RP_ID) return [];
  return applePasskeyOrigins(legacyRpId);
}

/** Resolve the sole shared-cookie exception: the explicit local OAuth relay. */
export function localCookieDomain(e: AuthEnv): string | undefined {
  if (!isRealValue(e.BETTER_AUTH_COOKIE_DOMAIN)) return undefined;
  const hostname = new URL(e.BETTER_AUTH_URL).hostname;
  if (
    e.APP_MODE !== 'local' ||
    e.BETTER_AUTH_COOKIE_DOMAIN !== 'docket.localhost' ||
    !(hostname === 'docket.localhost' || hostname.endsWith('.docket.localhost'))
  ) {
    throw new Error('BETTER_AUTH_COOKIE_DOMAIN is only permitted for local docket.localhost');
  }
  return e.BETTER_AUTH_COOKIE_DOMAIN;
}

/** Resolve passkey plugin origins and Better Auth trusted origins in lockstep. */
export function resolveAuthOrigins(e: AuthEnv, hasAppleCreds: boolean): ResolvedAuthOrigins {
  const browserTrustedOrigins = parseTrustedOrigins(e.BETTER_AUTH_TRUSTED_ORIGINS);
  const nativePasskeyOrigins = parseTrustedOrigins(e.BETTER_AUTH_PASSKEY_NATIVE_ORIGINS);
  // Authentication Services represents an Apple-platform passkey ceremony as the HTTPS origin of
  // its associated relying-party domain. Derive that origin from the RP ID so signing and server
  // verification cannot drift through a second deployment variable. Localhost has no associated
  // domain and keeps Better Auth's browser-origin fallback.
  const passkeyOriginConfig = resolvePasskeyOrigins(
    browserTrustedOrigins,
    nativePasskeyOrigins,
    e.BETTER_AUTH_PASSKEY_RP_ID,
  );
  const legacyOrigins = legacyPasskeyOrigins(e);

  // Apple posts its OAuth callback (form_post) from `appleid.apple.com`, so that origin must be
  // trusted or Better Auth rejects the callback. Added ONLY when Apple is configured — unset ⇒ the
  // trusted-origins list is byte-identical to the CSV env value.
  // The migration plugin verifies its own old-RP clientData origin. Better Auth's outer request
  // gate must admit that same HTTP Origin first or no signed legacy assertion can reach it.
  const trustedOrigins = [...new Set([...passkeyOriginConfig.trustedOrigins, ...legacyOrigins])];
  if (hasAppleCreds) trustedOrigins.push('https://appleid.apple.com');

  return {
    passkeyOrigins: passkeyOriginConfig.pluginOrigins,
    trustedOrigins,
  };
}
