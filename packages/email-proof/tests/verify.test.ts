import { beforeEach, describe, expect, it } from 'vitest';

import {
  GOOGLE_VERIFIED_EMAIL_ISSUER,
  clearIssuerKeyCache,
  dohTxtResolver,
  verifyEmailProof,
  type VerifyEmailProofInput,
} from '../src';

import { fakeNetwork, makeKey, presentation, type TestKey } from './helpers';

const NOW = 1_800_000_000;
const ORIGIN = 'https://clearthedocket.com';
const ISSUER = 'https://accounts.issuer.example';
const NONCE = 'n-123';

beforeEach(() => {
  clearIssuerKeyCache();
});

interface BrowserCase {
  readonly issuerKey?: TestKey;
  readonly publishedKey?: TestKey;
  readonly claims?: Record<string, unknown>;
  readonly issuerHeader?: Record<string, unknown>;
  readonly kb?: Record<string, unknown>;
  readonly txt?: readonly string[];
  readonly metadataIssuer?: string;
  readonly input?: Partial<VerifyEmailProofInput>;
}

function browserCase(
  c: BrowserCase = {},
): Promise<ReturnType<typeof verifyEmailProof> extends Promise<infer R> ? R : never> {
  const issuerKey = c.issuerKey ?? makeKey('Ed25519', 'k1');
  const publishedKey = c.publishedKey ?? issuerKey;
  const holderKey = makeKey('ES256');
  const token = presentation({
    issuerKey,
    holderKey,
    issuerHeader: { typ: 'evt+jwt', kid: 'k1', ...c.issuerHeader },
    claims: {
      iss: ISSUER,
      iat: NOW - 10,
      email: 'Ada@Example.com',
      email_verified: true,
      ...c.claims,
    },
    kb: { aud: ORIGIN, nonce: NONCE, iat: NOW - 5, ...c.kb },
  });
  const network = fakeNetwork(
    {
      [`${ISSUER}/.well-known/email-verification`]: {
        issuer: c.metadataIssuer ?? ISSUER,
        jwks_uri: `${ISSUER}/jwks`,
        issuance_endpoint: `${ISSUER}/issue`,
      },
      [`${ISSUER}/jwks`]: { keys: [publishedKey.jwk] },
    },
    { '_email-verification.example.com': c.txt ?? ['iss=accounts.issuer.example'] },
  );
  return verifyEmailProof({
    source: 'browser',
    token,
    nonce: NONCE,
    audiences: [ORIGIN],
    expectedEmail: 'ada@example.com',
    network,
    nowS: NOW,
    ...c.input,
  });
}

describe('browser proofs (Chrome EVP)', () => {
  it('accepts a valid token and returns the normalized email', async () => {
    await expect(browserCase()).resolves.toEqual({
      ok: true,
      email: 'ada@example.com',
      issuer: ISSUER,
      source: 'browser',
    });
  });

  it("accepts Chrome's origin-trial type and EdDSA name", async () => {
    const key = makeKey('EdDSA', 'k1');
    await expect(
      browserCase({ issuerKey: key, issuerHeader: { typ: 'ev+sd-jwt' } }),
    ).resolves.toMatchObject({ ok: true });
  });

  it.each([
    ['no TXT record', { txt: [] }, 'no_dns_delegation'],
    ['two TXT records', { txt: ['iss=a.example', 'iss=b.example'] }, 'no_dns_delegation'],
    ['a TXT record with a path', { txt: ['iss=a.example/x'] }, 'no_dns_delegation'],
    [
      'a DNS issuer that differs from iss',
      { txt: ['iss=other.example'] },
      'issuer_metadata_mismatch',
    ],
    [
      'metadata naming another issuer',
      { metadataIssuer: 'https://evil.example' },
      'issuer_metadata_mismatch',
    ],
    [
      'an iss that is not the delegated issuer',
      { claims: { iss: 'https://evil.example' } },
      'issuer_mismatch',
    ],
    ['a wrong token type', { issuerHeader: { typ: 'JWT' } }, 'token_type'],
    ['an unverified email', { claims: { email_verified: false } }, 'email_unverified'],
    ['a stale issuer token', { claims: { iat: NOW - 3600 } }, 'stale'],
    ['a wrong nonce', { kb: { nonce: 'other' } }, 'nonce_mismatch'],
    ['a wrong audience', { kb: { aud: 'https://evil.example' } }, 'aud_mismatch'],
    ['a stale key binding', { kb: { iat: NOW - 3600 } }, 'kb_stale'],
    ['a future key binding', { kb: { iat: NOW + 3600 } }, 'kb_stale'],
    ['a tampered sd_hash', { kb: { sd_hash: 'x' } }, 'sd_hash_mismatch'],
    [
      'a different entered email',
      { input: { expectedEmail: 'eve@example.com' } },
      'email_mismatch',
    ],
    ['no entered email', { input: { expectedEmail: undefined } }, 'email_mismatch'],
  ] as const)('rejects %s', async (_label, c, reason) => {
    await expect(browserCase(c)).resolves.toEqual({ ok: false, reason });
  });

  it('rejects a signature from an unpublished key', async () => {
    await expect(browserCase({ publishedKey: makeKey('Ed25519', 'k1') })).resolves.toEqual({
      ok: false,
      reason: 'issuer_signature',
    });
  });

  it('rejects RSA-signed tokens', async () => {
    await expect(browserCase({ issuerKey: makeKey('RS256', 'k1') })).resolves.toEqual({
      ok: false,
      reason: 'algorithm',
    });
  });

  it('rejects malformed tokens', async () => {
    const base = {
      source: 'browser',
      nonce: NONCE,
      audiences: [ORIGIN],
      expectedEmail: 'a@b.c',
    } as const;
    await expect(verifyEmailProof({ ...base, token: 'abc' })).resolves.toEqual({
      ok: false,
      reason: 'invalid_token_format',
    });
    await expect(verifyEmailProof({ ...base, token: 'a.b~c.d' })).resolves.toEqual({
      ok: false,
      reason: 'malformed_jwt',
    });
  });
});

interface AndroidCase {
  readonly email?: string;
  readonly aud?: unknown;
  readonly iss?: string;
  readonly tamper?: boolean;
  readonly exp?: number;
}

function androidCase(c: AndroidCase = {}) {
  const issuerKey = makeKey('ES256', 'g1');
  const holderKey = makeKey('ES256');
  let token = presentation({
    issuerKey,
    holderKey,
    issuerHeader: { typ: 'dc+sd-jwt', kid: 'g1' },
    claims: {
      iss: c.iss ?? GOOGLE_VERIFIED_EMAIL_ISSUER,
      iat: NOW - 86_400,
      exp: c.exp ?? NOW + 86_400,
      vct: 'UserInfoCredential',
    },
    disclosed: { email: c.email ?? 'ada@gmail.com', email_verified: true, name: 'Ada' },
    kb: { aud: c.aud ?? 'origin:android:apk-key-hash:abc', nonce: NONCE, iat: NOW - 2 },
  });
  if (c.tamper) {
    const parts = token.split('~');
    parts[1] = Buffer.from(JSON.stringify(['s', 'email', 'eve@gmail.com'])).toString('base64url');
    token = parts.join('~');
  }
  const network = fakeNetwork(
    { [`${GOOGLE_VERIFIED_EMAIL_ISSUER}/.well-known/vc-public-jwks`]: { keys: [issuerKey.jwk] } },
    {},
  );
  return verifyEmailProof({
    source: 'android',
    token,
    nonce: NONCE,
    audiences: ['android:apk-key-hash:abc'],
    network,
    nowS: NOW,
  });
}

describe('android proofs (Verified Email)', () => {
  it('accepts a disclosed Gmail credential bound with an origin: audience', async () => {
    await expect(androidCase()).resolves.toEqual({
      ok: true,
      email: 'ada@gmail.com',
      issuer: GOOGLE_VERIFIED_EMAIL_ISSUER,
      source: 'android',
    });
  });

  it('accepts a bare origin audience', async () => {
    await expect(androidCase({ aud: 'android:apk-key-hash:abc' })).resolves.toMatchObject({
      ok: true,
    });
  });

  it.each([
    ['a non-Gmail address', { email: 'ada@example.com' }, 'domain_not_attested'],
    ['another app', { aud: 'origin:android:apk-key-hash:zzz' }, 'aud_mismatch'],
    ['another issuer', { iss: 'https://evil.example' }, 'issuer_mismatch'],
    ['an expired credential', { exp: NOW - 3600 }, 'expired'],
    ['a swapped disclosure', { tamper: true }, 'invalid_disclosure'],
  ] as const)('rejects %s', async (_label, c, reason) => {
    await expect(androidCase(c)).resolves.toEqual({ ok: false, reason });
  });
});

describe('dohTxtResolver', () => {
  it('joins quoted chunks and keeps only TXT answers', async () => {
    const fetchImpl = (() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            Status: 0,
            Answer: [
              { type: 16, data: '"iss=accounts." "google.com"' },
              { type: 5, data: 'cname.example.' },
            ],
          }),
        ),
      )) as unknown as typeof fetch;
    await expect(dohTxtResolver(fetchImpl)('_email-verification.gmail.com')).resolves.toEqual([
      'iss=accounts.google.com',
    ]);
  });

  it('returns nothing for NXDOMAIN', async () => {
    const fetchImpl = (() =>
      Promise.resolve(new Response(JSON.stringify({ Status: 3 })))) as unknown as typeof fetch;
    await expect(dohTxtResolver(fetchImpl)('x')).resolves.toEqual([]);
  });

  it('throws when the resolver is unreachable', async () => {
    const fetchImpl = (() =>
      Promise.resolve(new Response('', { status: 503 }))) as unknown as typeof fetch;
    await expect(dohTxtResolver(fetchImpl)('x')).rejects.toThrow();
  });
});
