/**
 * SD-JWT with Key Binding (RFC 9901): splitting a presentation and resolving its disclosures.
 *
 * @remarks
 * Both supported proofs are SD-JWT presentations: `<issuer-jwt>~[<disclosure>~...]<kb-jwt>`.
 * Chrome's Email Verification Token carries its claims in the clear with no disclosures; Android's
 * Verified Email credential (`dc+sd-jwt`) hides them behind top-level `_sd` digests. Resolving
 * disclosures here lets one verifier read `email` from either.
 */
import { createHash } from 'node:crypto';

import { decodeBase64UrlJson, isRecord, parseJwt, type ParsedJwt } from './jwt';

/** A presentation split into its signed parts. */
export interface SdJwtPresentation {
  readonly issuerJwt: ParsedJwt;
  readonly kbJwt: ParsedJwt;
  /** Everything before the KB-JWT, trailing `~` included: the input to `sd_hash`. */
  readonly hashedPrefix: string;
  /** The issuer payload with every disclosed top-level claim merged in. */
  readonly claims: Readonly<Record<string, unknown>>;
}

/**
 * Split and parse an SD-JWT+KB presentation, resolving disclosed claims.
 *
 * @param token - The serialized presentation.
 * @returns the parsed presentation, or a failure reason.
 */
export function parsePresentation(token: string): SdJwtPresentation | { readonly error: string } {
  const segments = token.trim().split('~');
  if (segments.length < 2) return { error: 'invalid_token_format' };
  const issuerCompact = segments[0] ?? '';
  const kbCompact = segments[segments.length - 1] ?? '';
  const disclosures = segments.slice(1, -1);
  const issuerJwt = parseJwt(issuerCompact);
  const kbJwt = parseJwt(kbCompact);
  if (!issuerJwt || !kbJwt) return { error: 'malformed_jwt' };
  const claims = resolveDisclosures(issuerJwt.payload, disclosures);
  if (!claims) return { error: 'invalid_disclosure' };
  return {
    issuerJwt,
    kbJwt,
    hashedPrefix: `${segments.slice(0, -1).join('~')}~`,
    claims,
  };
}

/**
 * Merge top-level object-property disclosures into the issuer payload.
 *
 * @param payload - The issuer JWT payload.
 * @param disclosures - base64url disclosures from the presentation.
 * @returns the merged claims, or `null` when a disclosure is malformed, unreferenced, or would
 * overwrite a claim the issuer signed in the clear.
 */
function resolveDisclosures(
  payload: Readonly<Record<string, unknown>>,
  disclosures: readonly string[],
): Readonly<Record<string, unknown>> | null {
  const digests = new Set(
    Array.isArray(payload['_sd'])
      ? payload['_sd'].filter((d): d is string => typeof d === 'string')
      : [],
  );
  const claims: Record<string, unknown> = { ...payload };
  for (const disclosure of disclosures) {
    if (disclosure.length === 0) continue;
    const digest = createHash('sha256').update(disclosure).digest('base64url');
    if (!digests.has(digest)) return null;
    const decoded = decodeBase64UrlJson(disclosure);
    // Array-element disclosures ([salt, value]) are not needed for the claims this package reads.
    if (!Array.isArray(decoded) || decoded.length !== 3) continue;
    const [, name, value] = decoded as [unknown, unknown, unknown];
    if (typeof name !== 'string' || name === '_sd' || name in payload) return null;
    claims[name] = value;
  }
  delete claims['_sd'];
  return isRecord(claims) ? claims : null;
}

/**
 * Compute the `sd_hash` a KB-JWT must carry for a presentation prefix.
 *
 * @param hashedPrefix - The presentation up to and including the `~` before the KB-JWT.
 * @returns the base64url SHA-256 digest.
 */
export function sdHash(hashedPrefix: string): string {
  return createHash('sha256').update(hashedPrefix).digest('base64url');
}
