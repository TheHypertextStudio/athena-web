/**
 * `@docket/auth` — Chrome Email Verification Protocol (EVP) token verification.
 *
 * @remarks
 * EVP (Verified Autofill) lets Chrome cryptographically prove ownership of a user's email
 * address via a DNS-discovered mail-provider issuer before form submission, eliminating the
 * 6-digit OTP context switch when both the browser and mail provider participate.
 *
 * Security posture:
 * - Tokens are SD-JWT / JWS compacts signed by the issuer discovered from
 *   `_email-verification.<domain>`.
 * - Every failure (DNS miss, unreachable issuer, expired token, nonce mismatch, email mismatch,
 *   bad signature) resolves to `{ ok: false, reason }` so the caller never throws raw errors and
 *   always falls back cleanly to the 6-digit challenge.
 */
import { webcrypto } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';

/** Input passed to {@link verifyEvpToken}. */
export interface EvpVerifyInput {
  /** Compact JWT/SD-JWT token populated by the browser's `email-verification-token` field. */
  readonly token: string;
  /** Email address submitted on the sign-up form. */
  readonly expectedEmail: string;
  /** Single-use server-issued session nonce bound into the token. */
  readonly expectedNonce: string;
  /** Optional requesting origin to enforce `aud` origin binding when present. */
  readonly expectedOrigin?: string | undefined;
}

/** Result returned by an {@link EvpVerifier}. */
export type EvpVerifyResult =
  | { readonly ok: true; readonly email: string }
  | { readonly ok: false; readonly reason: string };

/** Verification seam for Chrome Email Verification Protocol tokens. */
export type EvpVerifier = (input: EvpVerifyInput) => Promise<EvpVerifyResult>;

interface ParsedJwt {
  readonly header: { readonly alg?: string; readonly kid?: string };
  readonly payload: {
    readonly email?: string;
    readonly nonce?: string;
    readonly aud?: string | readonly string[];
    readonly exp?: number;
    readonly iss?: string;
  };
  readonly signingInput: Uint8Array;
  readonly signature: Uint8Array;
}

function decodeJsonSegment<T>(segment: string): T | null {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

function parseCompactJwt(rawToken: string): ParsedJwt | null {
  // SD-JWT compacts may carry trailing `~disclosure` segments; the JWS sits before the first `~`.
  const compact = rawToken.split('~')[0]?.trim() ?? '';
  const parts = compact.split('.');
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts;
  if (!headerPart || !payloadPart || !signaturePart) return null;

  const header = decodeJsonSegment<ParsedJwt['header']>(headerPart);
  const payload = decodeJsonSegment<ParsedJwt['payload']>(payloadPart);
  if (!header || !payload) return null;

  return {
    header,
    payload,
    signingInput: new TextEncoder().encode(`${headerPart}.${payloadPart}`),
    signature: Buffer.from(signaturePart, 'base64url'),
  };
}

function audienceMatches(
  aud: string | readonly string[] | undefined,
  expectedOrigin: string | undefined,
): boolean {
  if (!expectedOrigin) return true;
  if (typeof aud === 'string') return aud === expectedOrigin;
  if (Array.isArray(aud)) return aud.includes(expectedOrigin);
  return false;
}

function validateClaims(
  payload: ParsedJwt['payload'],
  input: EvpVerifyInput,
): { readonly ok: true; readonly email: string } | { readonly ok: false; readonly reason: string } {
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) {
    return { ok: false, reason: 'EVP token has expired.' };
  }
  if (payload.nonce !== input.expectedNonce) {
    return { ok: false, reason: 'EVP token nonce mismatch.' };
  }
  const normalizedExpected = input.expectedEmail.trim().toLowerCase();
  const tokenEmail = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!tokenEmail || tokenEmail !== normalizedExpected) {
    return { ok: false, reason: 'EVP token email mismatch.' };
  }
  if (!audienceMatches(payload.aud, input.expectedOrigin)) {
    return { ok: false, reason: 'EVP token origin mismatch.' };
  }
  return { ok: true, email: normalizedExpected };
}

async function discoverIssuerOrigin(domain: string): Promise<string | null> {
  try {
    const records = await resolveTxt(`_email-verification.${domain}`);
    for (const chunks of records) {
      const entry = chunks.join('');
      const match = /(?:^|;\s*)iss=([^\s;]+)/i.exec(entry);
      const rawUrl = match?.[1]?.trim();
      if (!rawUrl) continue;
      const parsed = new URL(rawUrl.startsWith('https://') ? rawUrl : `https://${rawUrl}`);
      if (parsed.protocol === 'https:') return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

interface JwkKey extends JsonWebKey {
  readonly kid?: string;
  readonly alg?: string;
}

async function fetchIssuerKeys(issuerOrigin: string): Promise<readonly JwkKey[]> {
  try {
    const wellKnown = await fetch(`${issuerOrigin}/.well-known/email-verification`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!wellKnown.ok) return [];
    const meta = (await wellKnown.json()) as {
      readonly jwks_uri?: string;
      readonly keys?: readonly JwkKey[];
    };
    if (Array.isArray(meta.keys)) return meta.keys;
    if (typeof meta.jwks_uri === 'string' && meta.jwks_uri.startsWith('https://')) {
      const jwksRes = await fetch(meta.jwks_uri, { signal: AbortSignal.timeout(4000) });
      if (!jwksRes.ok) return [];
      const jwks = (await jwksRes.json()) as { readonly keys?: readonly JwkKey[] };
      return Array.isArray(jwks.keys) ? jwks.keys : [];
    }
    return [];
  } catch {
    return [];
  }
}

function importAlgorithmFor(alg: string | undefined): EcKeyImportParams | RsaHashedImportParams | null {
  if (alg === 'ES256') return { name: 'ECDSA', namedCurve: 'P-256' };
  if (alg === 'RS256') return { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  if (alg === 'EdDSA') return { name: 'Ed25519' } as unknown as EcKeyImportParams;
  return null;
}

function verifyAlgorithmFor(alg: string | undefined): AlgorithmIdentifier | EcdsaParams | null {
  if (alg === 'ES256') return { name: 'ECDSA', hash: 'SHA-256' };
  if (alg === 'RS256') return { name: 'RSASSA-PKCS1-v1_5' };
  if (alg === 'EdDSA') return { name: 'Ed25519' };
  return null;
}

async function verifySignatureWithKeys(
  jwt: ParsedJwt,
  keys: readonly JwkKey[],
): Promise<boolean> {
  const importAlg = importAlgorithmFor(jwt.header.alg);
  const verifyAlg = verifyAlgorithmFor(jwt.header.alg);
  if (!importAlg || !verifyAlg) return false;

  const candidates = jwt.header.kid
    ? keys.filter((key) => !key.kid || key.kid === jwt.header.kid)
    : keys;

  for (const jwk of candidates) {
    try {
      const cryptoKey = await webcrypto.subtle.importKey('jwk', jwk, importAlg, false, ['verify']);
      const valid = await webcrypto.subtle.verify(
        verifyAlg,
        cryptoKey,
        jwt.signature,
        jwt.signingInput,
      );
      if (valid) return true;
    } catch {
      // Try next candidate key.
    }
  }
  return false;
}

/**
 * Verify a Chrome Email Verification Protocol (EVP) token against the sender domain's DNS-discovered issuer.
 *
 * @param input - Token, expected email, expected session nonce, and optional requesting origin.
 * @returns Whether verification succeeded alongside the normalized verified email or failure reason.
 */
export async function verifyEvpToken(input: EvpVerifyInput): Promise<EvpVerifyResult> {
  const parsed = parseCompactJwt(input.token);
  if (!parsed) return { ok: false, reason: 'Malformed EVP token.' };

  const claimsResult = validateClaims(parsed.payload, input);
  if (!claimsResult.ok) return claimsResult;

  const domain = claimsResult.email.split('@')[1];
  if (!domain) return { ok: false, reason: 'Missing email domain.' };

  const issuerOrigin = await discoverIssuerOrigin(domain);
  if (!issuerOrigin) return { ok: false, reason: 'No EVP issuer discovered for domain.' };

  if (parsed.payload.iss && parsed.payload.iss !== issuerOrigin) {
    return { ok: false, reason: 'EVP issuer mismatch.' };
  }

  const keys = await fetchIssuerKeys(issuerOrigin);
  if (keys.length === 0) return { ok: false, reason: 'No EVP issuer keys available.' };

  const signatureValid = await verifySignatureWithKeys(parsed, keys);
  if (!signatureValid) return { ok: false, reason: 'Invalid EVP token signature.' };

  return claimsResult;
}
