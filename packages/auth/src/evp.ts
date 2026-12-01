/**
 * `@docket/auth/evp` — Chrome Email Verification Protocol (EVP) SD-JWT+KB token verification.
 *
 * @remarks
 * Verifies an SD-JWT+KB proof issued by a browser email-verification provider so passwordless
 * sign-up can skip the 6-digit emailed-code detour when Chrome EVP is available while retaining
 * the code challenge as the automatic fallback.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';

/** Maximum allowed clock skew / token age for Key Binding JWT `iat` (5 minutes). */
const EVP_MAX_AGE_S = 300;

/** Inputs required to verify an EVP SD-JWT+KB token. */
export interface EvpVerifyInput {
  /** Serialized SD-JWT+KB token (`<issuerJwt>~<kbJwt>` or `<issuerJwt>~...~<kbJwt>`). */
  readonly token: string;
  /** Expected sign-up email address supplied by the user. */
  readonly expectedEmail: string;
  /** Expected server-minted single-use nonce bound into the KB-JWT. */
  readonly expectedNonce: string;
  /** Expected relying-party origin bound into the KB-JWT `aud` claim. */
  readonly expectedOrigin: string;
  /** Optional fetch implementation injected by tests instead of hitting external domains. */
  readonly fetchImpl?: typeof fetch | undefined;
}

/** Result of verifying an EVP token. */
export type EvpVerifyResult =
  { readonly ok: true; readonly email: string } | { readonly ok: false; readonly reason: string };

/** Pluggable EVP verification function signature (overrideable in tests). */
export type EvpVerifier = (input: EvpVerifyInput) => Promise<EvpVerifyResult>;

interface ParsedJwt {
  readonly signingInput: string;
  readonly header: Record<string, unknown>;
  readonly payload: Record<string, unknown>;
  readonly signature: Buffer;
}

interface EvpDiscoveryMetadata {
  readonly jwks_uri?: unknown;
  readonly keys?: unknown;
}

function fail(reason: string): EvpVerifyResult {
  return { ok: false, reason };
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function parseJwt(compact: string): ParsedJwt | null {
  const parts = compact.split('.');
  if (parts.length !== 3) return null;
  const [headerSeg, payloadSeg, sigSeg] = parts;
  if (!headerSeg || !payloadSeg || !sigSeg) return null;
  const header = decodeBase64UrlJson(headerSeg);
  const payload = decodeBase64UrlJson(payloadSeg);
  if (!header || !payload) return null;
  return {
    signingInput: `${headerSeg}.${payloadSeg}`,
    header,
    payload,
    signature: Buffer.from(sigSeg, 'base64url'),
  };
}

function verifyJwkSignature(jwt: ParsedJwt, jwk: Record<string, unknown>): boolean {
  const alg = typeof jwt.header['alg'] === 'string' ? jwt.header['alg'] : '';
  const data = Buffer.from(jwt.signingInput, 'utf8');
  try {
    const key = createPublicKey({
      key: jwk,
      format: 'jwk',
    });
    if (alg === 'ES256' || alg === 'ES384' || alg === 'ES512') {
      const digest = alg === 'ES256' ? 'sha256' : alg === 'ES384' ? 'sha384' : 'sha512';
      return verify(digest, data, { key, dsaEncoding: 'ieee-p1363' }, jwt.signature);
    }
    if (alg === 'EdDSA') {
      return verify(null, data, key, jwt.signature);
    }
    if (alg === 'RS256') {
      return verify('sha256', data, key, jwt.signature);
    }
    return false;
  } catch {
    return false;
  }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return null;
  return email.slice(at + 1).toLowerCase();
}

function issuerMatchesDomain(iss: unknown, domain: string): boolean {
  if (typeof iss !== 'string') return false;
  const trimmed = iss.trim().toLowerCase();
  if (trimmed === domain || trimmed === `https://${domain}`) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === domain;
  } catch {
    return false;
  }
}

function audienceMatchesOrigin(aud: unknown, expectedOrigin: string): boolean {
  if (typeof aud === 'string') return aud === expectedOrigin;
  if (Array.isArray(aud)) return aud.some((item) => item === expectedOrigin);
  return false;
}

function validateKeyBindingClaims(
  kbPayload: Record<string, unknown>,
  issuerAndDisclosures: string,
  expectedNonce: string,
  expectedOrigin: string,
): string | null {
  if (kbPayload['nonce'] !== expectedNonce) return 'nonce_mismatch';
  if (!audienceMatchesOrigin(kbPayload['aud'], expectedOrigin)) return 'aud_mismatch';
  const iat = kbPayload['iat'];
  if (typeof iat !== 'number' || !Number.isFinite(iat)) return 'invalid_iat';
  const nowS = Math.floor(Date.now() / 1000);
  if (Math.abs(nowS - iat) > EVP_MAX_AGE_S) return 'expired_kb_jwt';
  const expectedSdHash = createHash('sha256').update(issuerAndDisclosures).digest('base64url');
  if (kbPayload['sd_hash'] !== expectedSdHash) return 'sd_hash_mismatch';
  return null;
}

function selectJwk(keys: readonly unknown[], kid: unknown): readonly Record<string, unknown>[] {
  const objects = keys.filter(
    (entry): entry is Record<string, unknown> =>
      entry !== null && typeof entry === 'object' && !Array.isArray(entry),
  );
  if (typeof kid === 'string' && kid.length > 0) {
    const exact = objects.filter((k) => k['kid'] === kid);
    if (exact.length > 0) return exact;
  }
  return objects;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function fetchIssuerKeys(
  domain: string,
  fetchImpl: typeof fetch,
): Promise<readonly unknown[] | null> {
  try {
    const metaRes = await fetchImpl(`https://${domain}/.well-known/email-verification`);
    if (!metaRes.ok) return null;
    const metaRaw: unknown = await metaRes.json();
    if (!isRecord(metaRaw)) return null;
    const meta = metaRaw as EvpDiscoveryMetadata;
    if (Array.isArray(meta.keys)) return meta.keys as readonly unknown[];
    if (typeof meta.jwks_uri !== 'string' || !meta.jwks_uri.startsWith('https://')) {
      return null;
    }
    const jwksRes = await fetchImpl(meta.jwks_uri);
    if (!jwksRes.ok) return null;
    const jwks: unknown = await jwksRes.json();
    if (!isRecord(jwks)) return null;
    return Array.isArray(jwks['keys']) ? (jwks['keys'] as readonly unknown[]) : null;
  } catch {
    return null;
  }
}

function verifyKeyBindingPart(
  issuerJwt: ParsedJwt,
  kbJwt: ParsedJwt,
  prefixBeforeKb: string,
  expectedNonce: string,
  expectedOrigin: string,
): string | null {
  const kbError = validateKeyBindingClaims(
    kbJwt.payload,
    prefixBeforeKb,
    expectedNonce,
    expectedOrigin,
  );
  if (kbError) return kbError;

  const cnf = issuerJwt.payload['cnf'];
  const cnfJwk = isRecord(cnf) ? cnf['jwk'] : null;
  if (!isRecord(cnfJwk)) return 'missing_cnf_jwk';
  if (!verifyJwkSignature(kbJwt, cnfJwk)) return 'invalid_kb_signature';
  return null;
}

function verifyEmailAndIssuer(
  issuerJwt: ParsedJwt,
  expectedEmail: string,
): { readonly email: string; readonly domain: string } | { readonly error: string } {
  const rawEmail = issuerJwt.payload['email'];
  const expectedNormalized = normalizeEmail(expectedEmail);
  if (typeof rawEmail !== 'string' || normalizeEmail(rawEmail) !== expectedNormalized) {
    return { error: 'email_mismatch' };
  }
  const domain = emailDomain(expectedNormalized);
  if (!domain || !issuerMatchesDomain(issuerJwt.payload['iss'], domain)) {
    return { error: 'issuer_domain_mismatch' };
  }
  return { email: expectedNormalized, domain };
}

/**
 * Verify a Chrome Email Verification Protocol SD-JWT+KB token end-to-end.
 *
 * @param input - The token and expected email, nonce, and origin bindings.
 * @returns Verification outcome carrying the proven normalized email or a failure reason.
 */
export async function verifyEvpToken(input: EvpVerifyInput): Promise<EvpVerifyResult> {
  const segments = input.token.split('~');
  const issuerCompact = segments[0];
  const kbCompact = segments.length >= 2 ? segments[segments.length - 1] : undefined;
  if (!issuerCompact || !kbCompact) return fail('invalid_token_format');

  const issuerJwt = parseJwt(issuerCompact);
  const kbJwt = parseJwt(kbCompact);
  if (!issuerJwt || !kbJwt) return fail('malformed_jwt');

  const prefixBeforeKb = `${segments.slice(0, -1).join('~')}~`;
  const kbError = verifyKeyBindingPart(
    issuerJwt,
    kbJwt,
    prefixBeforeKb,
    input.expectedNonce,
    input.expectedOrigin,
  );
  if (kbError) return fail(kbError);

  const identity = verifyEmailAndIssuer(issuerJwt, input.expectedEmail);
  if ('error' in identity) return fail(identity.error);

  const keys = await fetchIssuerKeys(identity.domain, input.fetchImpl ?? fetch);
  if (!keys) return fail('discovery_unavailable');
  const candidates = selectJwk(keys, issuerJwt.header['kid']);
  return candidates.some((jwk) => verifyJwkSignature(issuerJwt, jwk))
    ? { ok: true, email: identity.email }
    : fail('invalid_issuer_signature');
}
