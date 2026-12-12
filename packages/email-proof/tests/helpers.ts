/**
 * Test issuers that mint real, signed email proofs for the verifier tests.
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

import type { IssuerNetwork } from '../src';

/** A signing key and its public JWK. */
export interface TestKey {
  readonly privateKey: KeyObject;
  readonly jwk: Record<string, unknown>;
  readonly alg: 'Ed25519' | 'EdDSA' | 'ES256' | 'RS256';
}

/**
 * Generate a key pair for a JOSE algorithm.
 *
 * @param alg - The algorithm the key will sign with.
 * @param kid - Optional key id to publish on the JWK.
 * @returns the key and its public JWK.
 */
export function makeKey(alg: TestKey['alg'], kid?: string): TestKey {
  const pair =
    alg === 'ES256'
      ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
      : alg === 'RS256'
        ? generateKeyPairSync('rsa', { modulusLength: 2048 })
        : generateKeyPairSync('ed25519');
  const jwk = pair.publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
  return { privateKey: pair.privateKey, jwk: kid ? { ...jwk, kid } : jwk, alg };
}

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

/**
 * Sign a compact JWS.
 *
 * @param key - The signing key.
 * @param header - Extra header fields (`alg` is set from the key).
 * @param payload - The payload.
 * @returns the compact JWS.
 */
export function signJwt(
  key: TestKey,
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
): string {
  const input = `${b64({ alg: key.alg, ...header })}.${b64(payload)}`;
  const data = Buffer.from(input);
  const signature =
    key.alg === 'ES256'
      ? sign('sha256', data, { key: key.privateKey, dsaEncoding: 'ieee-p1363' })
      : key.alg === 'RS256'
        ? sign('sha256', data, key.privateKey)
        : sign(null, data, key.privateKey);
  return `${input}.${signature.toString('base64url')}`;
}

/** Options for {@link presentation}. */
export interface PresentationOptions {
  readonly issuerKey: TestKey;
  readonly holderKey: TestKey;
  readonly issuerHeader: Record<string, unknown>;
  readonly claims: Record<string, unknown>;
  /** Claims to hide behind `_sd` digests and present as disclosures. */
  readonly disclosed?: Record<string, unknown>;
  readonly kb: Record<string, unknown>;
  readonly kbHeader?: Record<string, unknown>;
}

/**
 * Build an SD-JWT+KB presentation.
 *
 * @param o - The keys, claims and key-binding claims.
 * @returns the serialized presentation.
 */
export function presentation(o: PresentationOptions): string {
  const disclosures = Object.entries(o.disclosed ?? {}).map(([name, value]) =>
    b64([randomBytes(8).toString('base64url'), name, value]),
  );
  const digests = disclosures.map((d) => createHash('sha256').update(d).digest('base64url'));
  const payload = {
    ...o.claims,
    cnf: { jwk: o.holderKey.jwk },
    ...(digests.length > 0 ? { _sd: digests, _sd_alg: 'sha-256' } : {}),
  };
  const issuerJwt = signJwt(o.issuerKey, o.issuerHeader, payload);
  const prefix = `${[issuerJwt, ...disclosures].join('~')}~`;
  const sdHash = createHash('sha256').update(prefix).digest('base64url');
  const kbJwt = signJwt(
    o.holderKey,
    { typ: 'kb+jwt', ...o.kbHeader },
    { sd_hash: sdHash, ...o.kb },
  );
  return `${prefix}${kbJwt}`;
}

/**
 * A fake network serving fixed JSON documents and TXT records.
 *
 * @param docs - JSON bodies by URL.
 * @param txt - TXT records by DNS name.
 * @returns the injectable network.
 */
export function fakeNetwork(
  docs: Record<string, unknown>,
  txt: Record<string, readonly string[]>,
): IssuerNetwork {
  return {
    fetch: ((url: string | URL) => {
      const key = String(url);
      return Promise.resolve(
        key in docs
          ? new Response(JSON.stringify(docs[key]), { status: 200 })
          : new Response('not found', { status: 404 }),
      );
    }) as typeof fetch,
    resolveTxt: (name) => Promise.resolve(txt[name] ?? []),
  };
}
