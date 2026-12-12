/**
 * Issuer trust for the two email-proof sources.
 *
 * @remarks
 * - **Browser** (Chrome Email Verification Protocol, IETF draft-hardt-email-verification): the
 *   email domain delegates to an issuer with one DNS TXT record, `_email-verification.<domain>`
 *   = `iss=<host>`. The issuer publishes `/.well-known/email-verification` with `issuer` and
 *   `jwks_uri`. Any mailbox provider can take part, so trust is discovered per domain.
 * - **Android** (Credential Manager Verified Email): Google is the only issuer, with a fixed
 *   identifier and key set. Google advises trusting it automatically only for Gmail addresses,
 *   because a consumer Google account's non-Gmail address was verified once, at sign-up, and may
 *   since have changed hands.
 */
import { isRecord } from './jwt';

/** Where an email proof came from. */
export type EmailProofSource = 'browser' | 'android';

/** Network seams, injectable for tests and for runtimes without global `fetch`. */
export interface IssuerNetwork {
  /** HTTP client used for issuer metadata and keys. */
  readonly fetch: typeof fetch;
  /** Resolve the TXT strings at a DNS name (each record's chunks already joined). */
  readonly resolveTxt: (name: string) => Promise<readonly string[]>;
}

/** A trusted issuer resolved for one proof. */
export interface TrustedIssuer {
  /** The exact `iss` the issuer JWT must carry. */
  readonly issuer: string;
  /** The issuer's current public keys. */
  readonly keys: readonly unknown[];
  /** `typ` header values the issuer JWT may carry. */
  readonly tokenTypes: ReadonlySet<string>;
}

/** Android Verified Email's issuer identifier. */
export const GOOGLE_VERIFIED_EMAIL_ISSUER = 'https://verifiablecredentials-pa.googleapis.com';

/** Domains whose Android Verified Email proofs are trusted without a further check. */
export const GOOGLE_VERIFIED_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com',
  'googlemail.com',
]);

const KEY_CACHE_TTL_MS = 10 * 60 * 1000;
const keyCache = new Map<string, { readonly keys: readonly unknown[]; readonly until: number }>();

/**
 * Fetch a JWKS document's keys, caching them briefly so a burst of sign-ups costs one request.
 *
 * @param url - The `https:` JWKS URL.
 * @param network - The injected network seams.
 * @returns the keys, or `null` when the document is unreachable or malformed.
 */
async function fetchKeys(url: string, network: IssuerNetwork): Promise<readonly unknown[] | null> {
  const cached = keyCache.get(url);
  if (cached && cached.until > Date.now()) return cached.keys;
  const json = await fetchJson(url, network);
  if (!json || !Array.isArray(json['keys'])) return null;
  const keys = json['keys'] as readonly unknown[];
  keyCache.set(url, { keys, until: Date.now() + KEY_CACHE_TTL_MS });
  return keys;
}

async function fetchJson(
  url: string,
  network: IssuerNetwork,
): Promise<Readonly<Record<string, unknown>> | null> {
  if (!url.startsWith('https://')) return null;
  try {
    const res = await network.fetch(url, { headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    return isRecord(body) ? body : null;
  } catch {
    return null;
  }
}

/** Forget cached issuer keys. Exposed for tests that rotate keys between cases. */
export function clearIssuerKeyCache(): void {
  keyCache.clear();
}

/**
 * Resolve the issuer a domain delegates email verification to, from its DNS TXT record.
 *
 * @param domain - The lowercase email domain.
 * @param network - The injected network seams.
 * @returns the `https://<host>` issuer identifier, or `null` unless exactly one valid record exists.
 */
export async function resolveDelegatedIssuer(
  domain: string,
  network: IssuerNetwork,
): Promise<string | null> {
  let records: readonly string[];
  try {
    records = await network.resolveTxt(`_email-verification.${domain}`);
  } catch {
    return null;
  }
  const delegations = records.filter((record) => record.startsWith('iss='));
  if (delegations.length !== 1) return null;
  const host = (delegations[0] ?? '').slice('iss='.length).trim().toLowerCase();
  // A bare host: no scheme, port, path, or trailing dot.
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) return null;
  return `https://${host}`;
}

/**
 * Resolve the trusted browser (EVP) issuer for an email domain.
 *
 * @param domain - The lowercase email domain.
 * @param network - The injected network seams.
 * @returns the issuer and its keys, or a failure reason.
 */
export async function resolveBrowserIssuer(
  domain: string,
  network: IssuerNetwork,
): Promise<TrustedIssuer | { readonly error: string }> {
  const issuer = await resolveDelegatedIssuer(domain, network);
  if (!issuer) return { error: 'no_dns_delegation' };
  const metadata = await fetchJson(`${issuer}/.well-known/email-verification`, network);
  if (metadata?.['issuer'] !== issuer) return { error: 'issuer_metadata_mismatch' };
  const jwksUri = metadata['jwks_uri'];
  if (typeof jwksUri !== 'string') return { error: 'issuer_metadata_mismatch' };
  const keys = await fetchKeys(jwksUri, network);
  if (!keys) return { error: 'issuer_keys_unavailable' };
  // The IETF draft names the type `evt+jwt`; Chrome's origin trial issues `ev+sd-jwt`.
  return { issuer, keys, tokenTypes: new Set(['evt+jwt', 'ev+sd-jwt']) };
}

/**
 * Resolve Google as the trusted Android Verified Email issuer.
 *
 * @param domain - The lowercase email domain.
 * @param network - The injected network seams.
 * @returns the issuer and its keys, or a failure reason (including an untrusted domain).
 */
export async function resolveAndroidIssuer(
  domain: string,
  network: IssuerNetwork,
): Promise<TrustedIssuer | { readonly error: string }> {
  if (!GOOGLE_VERIFIED_EMAIL_DOMAINS.has(domain)) return { error: 'domain_not_attested' };
  const keys = await fetchKeys(
    `${GOOGLE_VERIFIED_EMAIL_ISSUER}/.well-known/vc-public-jwks`,
    network,
  );
  if (!keys) return { error: 'issuer_keys_unavailable' };
  return {
    issuer: GOOGLE_VERIFIED_EMAIL_ISSUER,
    keys,
    tokenTypes: new Set(['dc+sd-jwt', 'vc+sd-jwt']),
  };
}

/**
 * Resolve TXT records over DNS-over-HTTPS, so the verifier needs no `node:dns` (absent in Workers).
 *
 * @param fetchImpl - The HTTP client.
 * @returns a resolver for {@link IssuerNetwork.resolveTxt}.
 */
export function dohTxtResolver(
  fetchImpl: typeof fetch,
): (name: string) => Promise<readonly string[]> {
  return async (name) => {
    const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`;
    const res = await fetchImpl(url, { headers: { accept: 'application/dns-json' } });
    if (!res.ok) throw new Error(`DNS lookup failed with ${String(res.status)}`);
    const body: unknown = await res.json();
    if (!isRecord(body) || body['Status'] !== 0 || !Array.isArray(body['Answer'])) return [];
    return body['Answer']
      .filter(
        (answer): answer is Record<string, unknown> => isRecord(answer) && answer['type'] === 16,
      )
      .map((answer) => joinTxtChunks(typeof answer['data'] === 'string' ? answer['data'] : ''));
  };
}

/** Join a TXT record's quoted character-strings (`"a" "b"` → `ab`). */
function joinTxtChunks(data: string): string {
  const chunks = data.match(/"((?:[^"\\]|\\.)*)"/g);
  if (!chunks) return data.trim();
  return chunks.map((chunk) => chunk.slice(1, -1).replace(/\\(.)/g, '$1')).join('');
}
