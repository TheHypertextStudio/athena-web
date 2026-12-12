/**
 * Verify an email proof presented by a browser (Chrome EVP) or an Android device (Verified Email).
 *
 * @remarks
 * Both are SD-JWT+KB presentations bound to a server nonce, so one verifier checks both; only
 * issuer trust differs (see `./issuers`). The checks, in order:
 *
 * 1. Key binding: the KB-JWT is `kb+jwt`, names an allowed audience and the expected nonce, is
 *    fresh, hashes the presented issuer token (`sd_hash`), and is signed by the issuer token's
 *    `cnf.jwk`.
 * 2. Claims: `email` is present, `email_verified` is `true`, the email matches the one the person
 *    entered (browser), and the issuer token is fresh and not expired.
 * 3. Issuer: `iss` is exactly the trusted issuer for the email's domain, `typ` is one it issues,
 *    and its signature verifies against that issuer's current keys.
 *
 * Every failure returns a reason string for logs; callers fall back to an emailed code.
 */
import {
  candidateKeys,
  verifyJwtSignature,
  isRecord,
  type ParsedJwt,
  ALLOWED_ALGORITHMS,
} from './jwt';
import {
  dohTxtResolver,
  resolveAndroidIssuer,
  resolveBrowserIssuer,
  type EmailProofSource,
  type IssuerNetwork,
  type TrustedIssuer,
} from './issuers';
import { parsePresentation, sdHash, type SdJwtPresentation } from './sd-jwt';

/** How old an `iat` may be, in seconds. */
const MAX_AGE_S = 300;
/** How far in the future an `iat` may be, in seconds, to tolerate clock skew. */
const MAX_SKEW_S = 60;

/** Inputs to {@link verifyEmailProof}. */
export interface VerifyEmailProofInput {
  /** Which kind of device produced the proof. */
  readonly source: EmailProofSource;
  /** The serialized SD-JWT+KB presentation. */
  readonly token: string;
  /** The single-use nonce the server issued for this attempt. */
  readonly nonce: string;
  /**
   * Audiences the KB-JWT may name: the web origin for browser proofs, the app's
   * `android:apk-key-hash:` origins for Android proofs. Android's `origin:` prefix is accepted.
   */
  readonly audiences: readonly string[];
  /** The address the person entered. Required for browser proofs; optional for Android. */
  readonly expectedEmail?: string | undefined;
  /** Network seams; default to global `fetch` and DNS-over-HTTPS. */
  readonly network?: Partial<IssuerNetwork> | undefined;
  /** Clock override in epoch seconds, for tests. */
  readonly nowS?: number | undefined;
}

/** Outcome of {@link verifyEmailProof}. */
export type VerifyEmailProofResult =
  | {
      readonly ok: true;
      /** The proven address, trimmed and lowercased. */
      readonly email: string;
      readonly issuer: string;
      readonly source: EmailProofSource;
    }
  | { readonly ok: false; readonly reason: string };

function fail(reason: string): VerifyEmailProofResult {
  return { ok: false, reason };
}

/**
 * Normalize an email for comparison.
 *
 * @param email - Any address.
 * @returns the trimmed, lowercased address.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return null;
  return email.slice(at + 1);
}

function isFresh(iat: unknown, nowS: number): boolean {
  return typeof iat === 'number' && iat <= nowS + MAX_SKEW_S && nowS - iat <= MAX_AGE_S;
}

function audienceMatches(aud: unknown, audiences: readonly string[]): boolean {
  const allowed = new Set(audiences.flatMap((a) => [a, `origin:${a}`]));
  if (typeof aud === 'string') return allowed.has(aud);
  return (
    Array.isArray(aud) &&
    aud.length > 0 &&
    aud.every((a) => typeof a === 'string' && allowed.has(a))
  );
}

function checkKeyBinding(
  presentation: SdJwtPresentation,
  input: VerifyEmailProofInput,
  nowS: number,
): string | null {
  const { kbJwt, issuerJwt, hashedPrefix } = presentation;
  if (kbJwt.header['typ'] !== 'kb+jwt') return 'kb_type';
  if (kbJwt.payload['nonce'] !== input.nonce) return 'nonce_mismatch';
  if (!audienceMatches(kbJwt.payload['aud'], input.audiences)) return 'aud_mismatch';
  if (!isFresh(kbJwt.payload['iat'], nowS)) return 'kb_stale';
  if (kbJwt.payload['sd_hash'] !== sdHash(hashedPrefix)) return 'sd_hash_mismatch';
  const cnf = issuerJwt.payload['cnf'];
  const jwk = isRecord(cnf) ? cnf['jwk'] : undefined;
  if (!isRecord(jwk)) return 'missing_cnf';
  return verifyJwtSignature(kbJwt, jwk) ? null : 'kb_signature';
}

/** Browser proofs must match the address the person typed; Android proofs supply it. */
function matchesEnteredEmail(email: string, input: VerifyEmailProofInput): boolean {
  if (input.expectedEmail === undefined) return input.source === 'android';
  return normalizeEmail(input.expectedEmail) === email;
}

function checkClaims(
  presentation: SdJwtPresentation,
  input: VerifyEmailProofInput,
  nowS: number,
): { readonly email: string; readonly domain: string } | { readonly error: string } {
  const { claims } = presentation;
  const raw = claims['email'];
  if (typeof raw !== 'string') return { error: 'missing_email' };
  const email = normalizeEmail(raw);
  if (!matchesEnteredEmail(email, input)) return { error: 'email_mismatch' };
  if (claims['email_verified'] !== true) return { error: 'email_unverified' };
  const exp = claims['exp'];
  if (exp !== undefined && (typeof exp !== 'number' || exp < nowS - MAX_SKEW_S)) {
    return { error: 'expired' };
  }
  // Chrome's tokens are minted per request; Android credentials are long-lived and rely on `exp`
  // plus the fresh key-binding signature instead.
  if (input.source === 'browser' && !isFresh(claims['iat'], nowS)) return { error: 'stale' };
  const domain = emailDomain(email);
  return domain ? { email, domain } : { error: 'missing_email' };
}

function checkIssuerSignature(jwt: ParsedJwt, trusted: TrustedIssuer): string | null {
  if (jwt.payload['iss'] !== trusted.issuer) return 'issuer_mismatch';
  const typ = jwt.header['typ'];
  if (typeof typ !== 'string' || !trusted.tokenTypes.has(typ)) return 'token_type';
  const alg = jwt.header['alg'];
  if (typeof alg !== 'string' || !ALLOWED_ALGORITHMS.has(alg)) return 'algorithm';
  const keys = candidateKeys(trusted.keys, jwt.header['kid']);
  return keys.some((key) => verifyJwtSignature(jwt, key)) ? null : 'issuer_signature';
}

/**
 * Verify an email proof end to end.
 *
 * @param input - The proof, its nonce and audience bindings, and the entered email.
 * @returns the proven email and issuer, or the reason the proof was rejected.
 */
export async function verifyEmailProof(
  input: VerifyEmailProofInput,
): Promise<VerifyEmailProofResult> {
  const nowS = input.nowS ?? Math.floor(Date.now() / 1000);
  const presentation = parsePresentation(input.token);
  if ('error' in presentation) return fail(presentation.error);

  const kbError = checkKeyBinding(presentation, input, nowS);
  if (kbError) return fail(kbError);

  const identity = checkClaims(presentation, input, nowS);
  if ('error' in identity) return fail(identity.error);

  const fetchImpl = input.network?.fetch ?? fetch;
  const network: IssuerNetwork = {
    fetch: fetchImpl,
    resolveTxt: input.network?.resolveTxt ?? dohTxtResolver(fetchImpl),
  };
  const trusted =
    input.source === 'browser'
      ? await resolveBrowserIssuer(identity.domain, network)
      : await resolveAndroidIssuer(identity.domain, network);
  if ('error' in trusted) return fail(trusted.error);

  const issuerError = checkIssuerSignature(presentation.issuerJwt, trusted);
  if (issuerError) return fail(issuerError);
  return { ok: true, email: identity.email, issuer: trusted.issuer, source: input.source };
}
