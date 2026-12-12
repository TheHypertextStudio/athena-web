import { describe, expect, it } from 'vitest';

import { hasNoEmail, noEmailAddress } from '../src/accounts';
import { buildClientMetadata, importClientKey } from '../src/client';
import {
  claimedHandle,
  readIdentity,
  resolveVerifiedAccount,
  resolveVerifiedHandle,
  serverHost,
  signInHost,
} from '../src/identity';
import {
  consumeParkedIdentity,
  isPendingToken,
  parkIdentity,
  peekParkedIdentity,
} from '../src/pending';
import { normalizeAccountInput, serverAddressFallback, withErrorCode } from '../src/plugin';
import { resolveAccounts } from '../src/resolver';
import { createEncryptedStore, STATE_PREFIX } from '../src/stores';
import { fakeResolver, fakeSession, memoryVerification } from './helpers';

const SECRET = 'a-better-auth-secret-of-sufficient-length-for-tests';
const ALICE = {
  did: 'did:plc:alice',
  handle: 'alice.test',
  email: 'Alice@Example.com',
  displayName: 'Alice',
};

describe('client metadata', () => {
  it('describes a confidential web client under the auth mount', () => {
    const metadata = buildClientMetadata({
      authBaseURL: 'https://app.example/api/auth/',
      clientName: 'Example',
      clientUri: 'https://app.example',
      policyUri: 'https://app.example/privacy',
    });
    expect(metadata).toMatchObject({
      client_id: 'https://app.example/api/auth/atproto/client-metadata.json',
      redirect_uris: ['https://app.example/api/auth/atproto/callback'],
      jwks_uri: 'https://app.example/api/auth/atproto/jwks.json',
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_signing_alg: 'ES256',
      dpop_bound_access_tokens: true,
      scope: 'atproto account:email',
      policy_uri: 'https://app.example/privacy',
    });
    expect(metadata).not.toHaveProperty('logo_uri');
  });

  it('imports a private key with a kid and rejects public or kid-less keys', async () => {
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const priv = { ...privateKey.export({ format: 'jwk' }), kid: 'k1', alg: 'ES256' };
    const key = await importClientKey(JSON.stringify(priv));
    expect(key.kid).toBe('k1');
    expect((key.publicJwk as { d?: string } | undefined)?.d).toBeUndefined();

    const pub = { ...publicKey.export({ format: 'jwk' }), kid: 'k2', alg: 'ES256' };
    await expect(importClientKey(JSON.stringify(pub))).rejects.toThrow(/private/);
    const noKid = { ...privateKey.export({ format: 'jwk' }), alg: 'ES256' };
    await expect(importClientKey(JSON.stringify(noKid))).rejects.toThrow();
  });
});

describe('input helpers', () => {
  it('normalizes handles and leaves DIDs and server URLs alone', () => {
    expect(normalizeAccountInput('  @Alice.Bsky.Social ')).toBe('alice.bsky.social');
    expect(normalizeAccountInput('did:plc:AbC')).toBe('did:plc:AbC');
    expect(normalizeAccountInput('https://Bsky.Social')).toBe('https://Bsky.Social');
  });

  it('reads a bare host as a possible server address, and nothing else', () => {
    expect(serverAddressFallback(' Bsky.Social ')).toBe('https://bsky.social');
    expect(serverAddressFallback('pds.example.org')).toBe('https://pds.example.org');
    expect(serverAddressFallback('@ada.bsky.social')).toBeNull();
    expect(serverAddressFallback('did:plc:abc')).toBeNull();
    expect(serverAddressFallback('https://pds.example.org')).toBeNull();
    expect(serverAddressFallback('localhost')).toBeNull();
  });

  it('adds an error code to relative and absolute targets', () => {
    expect(withErrorCode('/sign-in?callbackURL=%2Fx', 'atproto_failed')).toBe(
      '/sign-in?callbackURL=%2Fx&error=atproto_failed',
    );
    expect(withErrorCode('https://app.example/settings#a', 'x')).toBe(
      'https://app.example/settings?error=x#a',
    );
  });
});

describe('encrypted store', () => {
  it('round-trips values without storing plaintext and expires old rows', async () => {
    const adapter = memoryVerification();
    const store = createEncryptedStore<{ secret: string }>(adapter, SECRET, STATE_PREFIX, 1000);
    await store.set('k', { secret: 'dpop-private-key' });
    const row = adapter.rows.get(`${STATE_PREFIX}k`);
    expect(row?.value).not.toContain('dpop-private-key');
    expect(await store.get('k')).toEqual({ secret: 'dpop-private-key' });

    await store.set('k', { secret: 'replaced' });
    expect(await store.get('k')).toEqual({ secret: 'replaced' });

    adapter.rows.set(`${STATE_PREFIX}k`, { value: row?.value ?? '', expiresAt: new Date(0) });
    expect(await store.get('k')).toBeUndefined();
    expect(adapter.rows.has(`${STATE_PREFIX}k`)).toBe(false);

    await store.set('gone', { secret: 'x' });
    await store.del('gone');
    expect(await store.get('gone')).toBeUndefined();
  });
});

describe('identity', () => {
  it('reads the DID, verified handle, name and email hint', async () => {
    const identity = await readIdentity(fakeSession(ALICE), fakeResolver([ALICE]));
    expect(identity).toEqual({
      did: 'did:plc:alice',
      handle: 'alice.test',
      displayName: 'Alice',
      emailHint: 'alice@example.com',
      scopes: ['atproto', 'account:email'],
    });
  });

  it('drops hints it cannot verify or read', async () => {
    const bob = { did: 'did:plc:bob', handle: null };
    const session = fakeSession(bob);
    session.mocks.getTokenInfo.mockRejectedValueOnce(new Error('expired'));
    const identity = await readIdentity(session, fakeResolver([bob]));
    expect(identity).toEqual({
      did: 'did:plc:bob',
      handle: null,
      displayName: null,
      emailHint: null,
      scopes: [],
    });
  });

  it('treats a network failure as no hint', async () => {
    const session = fakeSession(ALICE);
    session.mocks.fetchHandler.mockRejectedValue(new Error('offline'));
    const identity = await readIdentity(session, fakeResolver([]));
    expect(identity.handle).toBeNull();
    expect(identity.emailHint).toBeNull();
  });

  it('rejects a handle that resolves to another DID', async () => {
    const resolver = {
      resolve: () => Promise.resolve({ did: 'did:plc:mallory', handle: 'alice.test' }),
    } as never;
    expect(await resolveVerifiedHandle(resolver, 'did:plc:alice')).toBeNull();
  });

  it('maps DIDs to their handle and server, and leaves out what does not verify', async () => {
    const offline = () => Promise.reject(new Error('offline'));
    const map = await resolveAccounts(
      ['did:plc:alice', 'did:plc:alice', 'did:plc:nobody'],
      fakeResolver([ALICE]),
      offline,
    );
    expect([...map]).toEqual([
      [
        'did:plc:alice',
        { handle: 'alice.test', claimedHandle: 'alice.test', server: 'pds.example' },
      ],
      ['did:plc:nobody', { handle: null, claimedHandle: null, server: null }],
    ]);
  });

  it('names the server people sign in at, falling back to the repository server', async () => {
    const pds = new URL('https://morel.us-east.host.bsky.network');
    const answer =
      (body: unknown, status = 200) =>
      () =>
        Promise.resolve(new Response(JSON.stringify(body), { status }));
    expect(await signInHost(pds, answer({ authorization_servers: ['https://bsky.social'] }))).toBe(
      'bsky.social',
    );
    expect(await signInHost(pds, answer({}))).toBeNull();
    expect(await signInHost(pds, answer({ authorization_servers: [42] }))).toBeNull();
    expect(await signInHost(pds, answer({}, 404))).toBeNull();
    expect(await signInHost(pds, () => Promise.reject(new Error('offline')))).toBeNull();

    const resolver = fakeResolver([ALICE]);
    const viaEntryway = await resolveVerifiedAccount(
      resolver,
      ALICE.did,
      answer({ authorization_servers: ['https://entryway.example'] }),
    );
    expect(viaEntryway).toEqual({
      handle: 'alice.test',
      claimedHandle: 'alice.test',
      server: 'entryway.example',
    });
    expect(await resolveVerifiedAccount(resolver, ALICE.did, answer({}, 500))).toEqual({
      handle: 'alice.test',
      claimedHandle: 'alice.test',
      server: 'pds.example',
    });
  });

  it('still names the handle a DID claims when it does not verify', async () => {
    const resolver = {
      resolve: () =>
        Promise.resolve({
          did: 'did:plc:alice',
          handle: 'handle.invalid',
          didDoc: { alsoKnownAs: ['https://elsewhere.test', 'at://Alice.Test'] },
        }),
    } as never;
    expect(
      await resolveVerifiedAccount(resolver, 'did:plc:alice', () => Promise.reject(new Error('x'))),
    ).toEqual({
      handle: null,
      claimedHandle: 'alice.test',
      server: null,
    });
  });

  it('reads the claimed handle from the DID document', () => {
    expect(claimedHandle({ alsoKnownAs: ['at://ada.example'] })).toBe('ada.example');
    expect(claimedHandle({ alsoKnownAs: ['at://handle.invalid', 'at://a/b', 42] })).toBeNull();
    expect(claimedHandle({ alsoKnownAs: 'at://ada.example' })).toBeNull();
    expect(claimedHandle(null)).toBeNull();
  });

  it('gives an account without an email a unique, undeliverable address', async () => {
    const first = await noEmailAddress('did:plc:alice');
    expect(first).toMatch(/^[0-9a-f]{32}@atproto\.invalid$/);
    expect(await noEmailAddress('did:plc:alice')).toBe(first);
    expect(await noEmailAddress('did:plc:bob')).not.toBe(first);
    expect(hasNoEmail(first.toUpperCase())).toBe(true);
    expect(hasNoEmail('alice@example.com')).toBe(false);
  });

  it('reads the server host from the DID document', () => {
    const service = (id: string, serviceEndpoint: unknown) => ({
      service: [{ id, serviceEndpoint }],
    });
    expect(serverHost(service('#atproto_pds', 'https://pds.example.org'))).toBe('pds.example.org');
    expect(serverHost(service('did:plc:x#atproto_pds', 'https://a.test:8443/'))).toBe(
      'a.test:8443',
    );
    expect(serverHost(service('#other', 'https://pds.example.org'))).toBeNull();
    expect(serverHost(service('#atproto_pds', 'not a url'))).toBeNull();
    expect(serverHost(service('#atproto_pds', 42))).toBeNull();
    expect(serverHost({ service: 'nope' })).toBeNull();
    expect(serverHost(null)).toBeNull();
  });
});

describe('parked identities', () => {
  it('parks, previews and consumes an identity once', async () => {
    const adapter = memoryVerification();
    const identity = {
      did: 'did:plc:alice',
      handle: 'alice.test',
      displayName: null,
      emailHint: null,
      scopes: [],
    };
    const token = await parkIdentity(adapter, identity);
    expect(isPendingToken(token)).toBe(true);
    expect(await peekParkedIdentity(adapter, token)).toEqual(identity);
    expect(await consumeParkedIdentity(adapter, token)).toEqual(identity);
    expect(await consumeParkedIdentity(adapter, token)).toBeNull();
    expect(await peekParkedIdentity(adapter, token)).toBeNull();
  });

  it('ignores foreign tokens, expired rows and corrupt values', async () => {
    const adapter = memoryVerification();
    expect(await peekParkedIdentity(adapter, 'signup-intent:abc')).toBeNull();
    expect(await consumeParkedIdentity(adapter, 'nope')).toBeNull();
    const token = `atproto-pending:${'x'.repeat(32)}`;
    adapter.rows.set(token, { value: '{"did":"did:plc:a"}', expiresAt: new Date(0) });
    expect(await peekParkedIdentity(adapter, token)).toBeNull();
    adapter.rows.set(token, { value: 'not json', expiresAt: new Date(Date.now() + 1000) });
    expect(await peekParkedIdentity(adapter, token)).toBeNull();
    adapter.rows.set(token, {
      value: '{"did":"mailto:x"}',
      expiresAt: new Date(Date.now() + 1000),
    });
    expect(await consumeParkedIdentity(adapter, token)).toBeNull();
  });
});
