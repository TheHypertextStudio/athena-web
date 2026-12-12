/**
 * Edges the main flow tests do not reach: building the real client, the shared resolver, the
 * plugin's rate limits, and callbacks or sign-ups that arrive in unusual states.
 */
import { generateKeyPairSync } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { describe, expect, it } from 'vitest';

import { createAtprotoClient } from '../src/client';
import { atprotoAuth } from '../src/plugin';
import { atprotoIdentityResolver } from '../src/resolver';
import { createClientStores } from '../src/stores';
import { fakeClient, memoryVerification, type FakeAccount } from './helpers';

const BASE = 'https://app.example';
const SECRET = 'a-better-auth-secret-of-sufficient-length-for-tests';
const ALICE: FakeAccount = { did: 'did:plc:alice', handle: 'alice.test' };

/** A one-line private JWK like the generator script prints. */
function privateJwk(): string {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return JSON.stringify({ ...privateKey.export({ format: 'jwk' }), kid: 'edge', alg: 'ES256' });
}

describe('createAtprotoClient', () => {
  it('builds a client that publishes only the public half of its key', async () => {
    const client = await createAtprotoClient({
      identity: { authBaseURL: `${BASE}/api/auth`, clientName: 'Example', clientUri: BASE },
      privateJwk: privateJwk(),
      stores: createClientStores(memoryVerification(), SECRET),
    });
    const keys = client.jwks.keys;
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ kid: 'edge', kty: 'EC' });
    expect(JSON.parse(JSON.stringify(keys[0]))).not.toHaveProperty('d');
    expect(client.clientMetadata.client_id).toBe(`${BASE}/api/auth/atproto/client-metadata.json`);
  });
});

describe('atprotoIdentityResolver', () => {
  it('is created once and shared', () => {
    expect(atprotoIdentityResolver()).toBe(atprotoIdentityResolver());
  });
});

describe('plugin rate limits', () => {
  it('covers starting, the callback, pending identities and sign-up, and nothing else', () => {
    const plugin = atprotoAuth({
      client: { authBaseURL: `${BASE}/api/auth`, clientName: 'Example', clientUri: BASE },
      privateJwk: '{}',
    });
    const limited = (path: string): boolean =>
      (plugin.rateLimit ?? []).some((rule) => rule.pathMatcher(path));
    for (const path of [
      '/sign-in/atproto',
      '/atproto/link',
      '/atproto/callback',
      '/atproto/pending',
      '/atproto/pending/discard',
      '/atproto/sign-up',
    ]) {
      expect(limited(path)).toBe(true);
    }
    expect(limited('/atproto/client-metadata.json')).toBe(false);
  });
});

/** A Better Auth instance with the plugin and the given options. */
function setup(extra: Partial<Parameters<typeof atprotoAuth>[0]> = {}) {
  const db: Record<string, Record<string, unknown>[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  const client = fakeClient([ALICE]);
  const auth = betterAuth({
    baseURL: BASE,
    secret: SECRET,
    database: memoryAdapter(db),
    trustedOrigins: [BASE],
    rateLimit: { enabled: false },
    plugins: [
      atprotoAuth({
        client: { authBaseURL: `${BASE}/api/auth`, clientName: 'Example', clientUri: BASE },
        privateJwk: '{}',
        createClient: () => Promise.resolve(client),
        ...extra,
      }),
    ],
  });
  return { auth, db, client };
}

type Auth = ReturnType<typeof setup>['auth'];

/** Start a sign-in and return the callback URL the fake server would send the browser to. */
async function callbackFor(auth: Auth, body: Record<string, unknown>): Promise<URL> {
  const started = await auth.handler(
    new Request(`${BASE}/api/auth/sign-in/atproto`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify(body),
    }),
  );
  const { url } = (await started.json()) as { url: string };
  const authorize = new URL(url);
  const callback = new URL(`${BASE}/api/auth/atproto/callback`);
  callback.searchParams.set('did', authorize.searchParams.get('did') ?? '');
  callback.searchParams.set('state', authorize.searchParams.get('state') ?? '');
  return callback;
}

describe('callback edges', () => {
  it('uses the default destinations when the caller names none', async () => {
    const { auth } = setup();
    const callback = await callbackFor(auth, { handle: 'alice.test' });
    const response = await auth.handler(new Request(callback));
    // No account, no sign-up page: the default error page explains it.
    expect(response.headers.get('location')).toBe('/sign-in?error=atproto_account_not_linked');
  });

  it('treats a callback the server rejects without state as a plain failure', async () => {
    const { auth } = setup();
    const response = await auth.handler(
      new Request(`${BASE}/api/auth/atproto/callback?error=server_error`),
    );
    expect(response.headers.get('location')).toBe('/sign-in?error=atproto_failed');
  });

  it('recovers the caller’s error page from the state of a failed callback', async () => {
    const { auth } = setup();
    const callback = await callbackFor(auth, { handle: 'alice.test', errorCallbackURL: '/back' });
    callback.searchParams.set('error', 'server_error');
    const response = await auth.handler(new Request(callback));
    expect(response.headers.get('location')).toBe('/back?error=atproto_failed');
  });
});

describe('sign-up edges', () => {
  /** POST to the sign-up endpoint with no cookies. */
  async function signUp(auth: Auth): Promise<Response> {
    return auth.handler(
      new Request(`${BASE}/api/auth/atproto/sign-up`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: BASE },
        body: JSON.stringify({ name: 'Alice', proof: 'proof' }),
      }),
    );
  }

  it('is not mounted unless the app can verify a sign-up', async () => {
    const { auth } = setup({ signUpURL: '/sign-up' });
    expect((await signUp(auth)).status).toBe(404);
  });

  it('needs a parked identity in this browser', async () => {
    const { auth } = setup({
      signUpURL: '/sign-up',
      verifySignUp: () => Promise.resolve({ name: 'Alice', email: 'alice@example.com' }),
    });
    const response = await signUp(auth);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'ATPROTO_PENDING_NOT_FOUND' });
  });
});
