import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';

import { clearIssuerKeyCache, resolveDelegatedIssuer, verifyEmailProof } from '../src';
import { resolveAndroidIssuer, resolveBrowserIssuer } from '../src/issuers';
import { candidateKeys, decodeBase64UrlJson, parseJwt, verifyJwtSignature } from '../src/jwt';
import { parsePresentation } from '../src/sd-jwt';

import { fakeNetwork, makeKey, presentation, signJwt } from './helpers';

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
const digest = (d: string): string => createHash('sha256').update(d).digest('base64url');

beforeEach(() => {
  clearIssuerKeyCache();
});

describe('jwt', () => {
  it('rejects malformed compact tokens', () => {
    expect(parseJwt('a.b')).toBeNull();
    expect(parseJwt('.b.c')).toBeNull();
    expect(parseJwt(`${b64([1])}.${b64({})}.c`)).toBeNull();
    expect(decodeBase64UrlJson('!!!')).toBeUndefined();
  });

  it('refuses a key whose type does not match the algorithm', () => {
    const ed = makeKey('Ed25519');
    const ec = makeKey('ES256');
    const edJwt = parseJwt(signJwt(ed, {}, { a: 1 }));
    const ecJwt = parseJwt(signJwt(ec, {}, { a: 1 }));
    if (!edJwt || !ecJwt) throw new Error('parse');
    expect(verifyJwtSignature(edJwt, ed.jwk)).toBe(true);
    expect(verifyJwtSignature(ecJwt, ec.jwk)).toBe(true);
    expect(verifyJwtSignature(edJwt, ec.jwk)).toBe(false);
    expect(verifyJwtSignature(ecJwt, ed.jwk)).toBe(false);
    expect(verifyJwtSignature({ ...edJwt, header: {} }, ed.jwk)).toBe(false);
    expect(verifyJwtSignature(edJwt, { kty: 'nope' })).toBe(false);
  });

  it('narrows keys by kid and ignores non-objects', () => {
    expect(candidateKeys([{ kid: 'a' }, { kid: 'b' }, 3], 'b')).toEqual([{ kid: 'b' }]);
    expect(candidateKeys([{ kid: 'a' }, null], undefined)).toEqual([{ kid: 'a' }]);
    expect(candidateKeys([{ kid: 'a' }], 'z')).toEqual([]);
  });
});

describe('sd-jwt', () => {
  const key = makeKey('ES256');

  function withDisclosures(payload: Record<string, unknown>, disclosures: string[]): string {
    const jwt = signJwt(key, {}, payload);
    return `${[jwt, ...disclosures].join('~')}~${signJwt(key, {}, {})}`;
  }

  it('skips empty segments and array-element disclosures', () => {
    const arrayDisclosure = b64(['salt', 'value']);
    const token = withDisclosures({ _sd: [digest(arrayDisclosure)], a: 1 }, ['', arrayDisclosure]);
    const parsed = parsePresentation(token);
    expect('error' in parsed ? parsed : parsed.claims).toEqual({ a: 1 });
  });

  it.each([
    ['an unreferenced disclosure', {}, b64(['s', 'email', 'x'])],
    ['a disclosure overriding a signed claim', { email: 'a' }, b64(['s', 'email', 'b'])],
    ['a disclosure named _sd', {}, b64(['s', '_sd', []])],
  ])('rejects %s', (_label, payload, disclosure) => {
    const referenced = {
      ...payload,
      _sd: _label === 'an unreferenced disclosure' ? [] : [digest(disclosure)],
    };
    expect(parsePresentation(withDisclosures(referenced, [disclosure]))).toEqual({
      error: 'invalid_disclosure',
    });
  });
});

describe('issuers', () => {
  const failing = {
    fetch: (() => Promise.reject(new Error('down'))) as unknown as typeof fetch,
    resolveTxt: () => Promise.reject(new Error('down')),
  };

  it('fails closed when DNS or HTTP is unreachable', async () => {
    await expect(resolveDelegatedIssuer('example.com', failing)).resolves.toBeNull();
    await expect(resolveAndroidIssuer('gmail.com', failing)).resolves.toEqual({
      error: 'issuer_keys_unavailable',
    });
  });

  it('rejects metadata without an https key set', async () => {
    const txt = { '_email-verification.example.com': ['iss=i.example'] };
    const noUri = fakeNetwork(
      { 'https://i.example/.well-known/email-verification': { issuer: 'https://i.example' } },
      txt,
    );
    await expect(resolveBrowserIssuer('example.com', noUri)).resolves.toEqual({
      error: 'issuer_metadata_mismatch',
    });
    const httpUri = fakeNetwork(
      {
        'https://i.example/.well-known/email-verification': {
          issuer: 'https://i.example',
          jwks_uri: 'http://i.example/k',
        },
      },
      txt,
    );
    await expect(resolveBrowserIssuer('example.com', httpUri)).resolves.toEqual({
      error: 'issuer_keys_unavailable',
    });
  });

  it('caches keys between calls', async () => {
    let calls = 0;
    const network = {
      fetch: (() => {
        calls += 1;
        return Promise.resolve(new Response(JSON.stringify({ keys: [] })));
      }) as unknown as typeof fetch,
      resolveTxt: () => Promise.resolve([]),
    };
    await resolveAndroidIssuer('gmail.com', network);
    await resolveAndroidIssuer('gmail.com', network);
    expect(calls).toBe(1);
  });
});

interface Overrides {
  readonly claims?: Record<string, unknown>;
  readonly kb?: Record<string, unknown>;
  readonly kbHeader?: Record<string, unknown>;
  readonly issuerHeader?: Record<string, unknown>;
  readonly noCnf?: boolean;
}

describe('verifyEmailProof edges', () => {
  const issuerKey = makeKey('ES256', 'g1');
  const holderKey = makeKey('ES256');
  const NOW = 1_800_000_000;
  const ISS = 'https://verifiablecredentials-pa.googleapis.com';
  const network = fakeNetwork(
    { [`${ISS}/.well-known/vc-public-jwks`]: { keys: [issuerKey.jwk] } },
    {},
  );

  function run(over: Overrides) {
    let token = presentation({
      issuerKey,
      holderKey,
      issuerHeader: { typ: 'dc+sd-jwt', kid: 'g1', ...over.issuerHeader },
      claims: { iss: ISS, email: 'a@gmail.com', email_verified: true, ...over.claims },
      kb: { aud: ['android:x'], nonce: 'n', iat: NOW, ...over.kb },
      ...(over.kbHeader ? { kbHeader: over.kbHeader } : {}),
    });
    if (over.noCnf) {
      const [jwt, ...rest] = token.split('~');
      const parts = (jwt ?? '').split('.');
      const payload = JSON.parse(Buffer.from(parts[1] ?? '', 'base64url').toString()) as Record<
        string,
        unknown
      >;
      delete payload['cnf'];
      token = [`${parts[0] ?? ''}.${b64(payload)}.${parts[2] ?? ''}`, ...rest].join('~');
    }
    return verifyEmailProof({
      source: 'android',
      token,
      nonce: 'n',
      audiences: ['android:x'],
      network,
      nowS: NOW,
    });
  }

  it('accepts an audience array of allowed origins', async () => {
    await expect(run({})).resolves.toMatchObject({ ok: true });
  });

  it.each([
    ['a wrong key-binding type', { kbHeader: { typ: 'JWT' } }, 'kb_type'],
    ['an empty audience array', { kb: { aud: [] } }, 'aud_mismatch'],
    ['a missing email', { claims: { email: 3 } }, 'missing_email'],
    ['an address without a domain', { claims: { email: 'nobody@' } }, 'missing_email'],
    ['a non-numeric exp', { claims: { exp: 'soon' } }, 'expired'],
    ['an unknown key id', { issuerHeader: { kid: 'other' } }, 'issuer_signature'],
  ] as const)('rejects %s', async (_label, over, reason) => {
    await expect(run(over)).resolves.toEqual({ ok: false, reason });
  });

  it('rejects a key binding with no holder key', async () => {
    await expect(run({ noCnf: true })).resolves.toEqual({ ok: false, reason: 'sd_hash_mismatch' });
  });
});
