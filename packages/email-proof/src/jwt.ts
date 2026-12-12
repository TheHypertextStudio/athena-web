/**
 * Compact JWT parsing and JWK signature checks for the email-proof verifiers.
 *
 * @remarks
 * Kept to `node:crypto` so the package runs unchanged in Node and in Cloudflare Workers with
 * `nodejs_compat`. Only the algorithms the two supported issuers use are admitted: Ed25519 (named
 * `Ed25519` by the IETF draft and `EdDSA` by Chrome's current guidance) and ES256. Anything else,
 * including RSA, fails closed.
 */
import { createPublicKey, verify } from 'node:crypto';

/** A parsed compact JWS. */
export interface ParsedJwt {
  /** `<header>.<payload>` exactly as signed. */
  readonly signingInput: string;
  readonly header: Readonly<Record<string, unknown>>;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly signature: Buffer;
}

/** JOSE algorithms an email proof may be signed with. */
export const ALLOWED_ALGORITHMS: ReadonlySet<string> = new Set(['Ed25519', 'EdDSA', 'ES256']);

/**
 * Narrow an unknown value to a plain JSON object.
 *
 * @param value - Any decoded JSON value.
 * @returns `true` when `value` is a non-array object.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Decode a base64url segment holding JSON.
 *
 * @param segment - The base64url text.
 * @returns the decoded value, or `undefined` when it is not valid JSON.
 */
export function decodeBase64UrlJson(segment: string): unknown {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Parse a compact JWS into its header, payload and signature.
 *
 * @param compact - `<header>.<payload>.<signature>`.
 * @returns the parsed token, or `null` when any part is malformed.
 */
export function parseJwt(compact: string): ParsedJwt | null {
  const parts = compact.split('.');
  if (parts.length !== 3) return null;
  const [headerSeg, payloadSeg, sigSeg] = parts;
  if (!headerSeg || !payloadSeg || !sigSeg) return null;
  const header = decodeBase64UrlJson(headerSeg);
  const payload = decodeBase64UrlJson(payloadSeg);
  if (!isRecord(header) || !isRecord(payload)) return null;
  return {
    signingInput: `${headerSeg}.${payloadSeg}`,
    header,
    payload,
    signature: Buffer.from(sigSeg, 'base64url'),
  };
}

/**
 * Check a JWS signature against a public JWK, admitting only {@link ALLOWED_ALGORITHMS}.
 *
 * @param jwt - The parsed token.
 * @param jwk - The candidate public key.
 * @returns `true` only when the algorithm is allowed, matches the key type, and the signature holds.
 */
export function verifyJwtSignature(
  jwt: ParsedJwt,
  jwk: Readonly<Record<string, unknown>>,
): boolean {
  const alg = jwt.header['alg'];
  if (typeof alg !== 'string' || !ALLOWED_ALGORITHMS.has(alg)) return false;
  const data = Buffer.from(jwt.signingInput, 'utf8');
  try {
    const key = createPublicKey({ key: { ...jwk }, format: 'jwk' });
    if (alg === 'ES256') {
      if (jwk['kty'] !== 'EC' || jwk['crv'] !== 'P-256') return false;
      return verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, jwt.signature);
    }
    if (jwk['kty'] !== 'OKP' || jwk['crv'] !== 'Ed25519') return false;
    return verify(null, data, key, jwt.signature);
  } catch {
    return false;
  }
}

/**
 * Narrow a JWKS document's keys to the candidates for a token's `kid`.
 *
 * @param keys - The `keys` array of a JWKS.
 * @param kid - The token header's `kid`, when present.
 * @returns the keys whose `kid` matches, or every key when the token names none.
 */
export function candidateKeys(
  keys: readonly unknown[],
  kid: unknown,
): readonly Readonly<Record<string, unknown>>[] {
  const objects = keys.filter(isRecord);
  if (typeof kid !== 'string' || kid.length === 0) return objects;
  return objects.filter((key) => key['kid'] === kid);
}
