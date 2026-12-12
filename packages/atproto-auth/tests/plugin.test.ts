/**
 * The plugin mounted on a real Better Auth instance over the memory adapter, with a fake ATProto
 * server. Each test drives the HTTP round trip a browser would make.
 */
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { beforeEach, describe, expect, it } from 'vitest';

import { ATPROTO_PROVIDER_ID, atprotoAuth } from '../src/plugin';
import { fakeClient, type FakeAccount } from './helpers';

const BASE = 'https://app.example';
const ALICE: FakeAccount = {
  did: 'did:plc:alice',
  handle: 'alice.test',
  email: 'alice@example.com',
};
const BOB: FakeAccount = { did: 'did:plc:bob', handle: 'bob.test' };

type Db = Record<string, Record<string, unknown>[]>;

function setup(signUpURL?: string) {
  const db: Db = { user: [], session: [], account: [], verification: [] };
  const client = fakeClient([ALICE, BOB]);
  const auth = betterAuth({
    baseURL: BASE,
    secret: 'a-better-auth-secret-of-sufficient-length-for-tests',
    database: memoryAdapter(db),
    trustedOrigins: [BASE],
    rateLimit: { enabled: false },
    plugins: [
      atprotoAuth({
        client: { authBaseURL: `${BASE}/api/auth`, clientName: 'Example', clientUri: BASE },
        privateJwk: '{}',
        defaultCallbackURL: '/home',
        ...(signUpURL ? { signUpURL } : {}),
        createClient: () => Promise.resolve(client),
      }),
    ],
  });
  return { auth, db, client };
}

type Auth = ReturnType<typeof setup>['auth'];

async function post(auth: Auth, path: string, body: unknown, cookie?: string): Promise<Response> {
  return auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );
}

/** Start a flow, then follow the fake server straight back to the callback. */
async function roundTrip(
  auth: Auth,
  path: string,
  body: Record<string, unknown>,
  cookie?: string,
  extra?: Record<string, string>,
): Promise<Response> {
  const started = await post(auth, path, body, cookie);
  expect(started.status).toBe(200);
  const { url } = (await started.json()) as { url: string };
  const authorize = new URL(url);
  const callback = new URL(`${BASE}/api/auth/atproto/callback`);
  callback.searchParams.set('did', authorize.searchParams.get('did') ?? '');
  callback.searchParams.set('state', authorize.searchParams.get('state') ?? '');
  for (const [k, v] of Object.entries(extra ?? {})) callback.searchParams.set(k, v);
  return auth.handler(
    new Request(callback, { headers: { origin: BASE, ...(cookie ? { cookie } : {}) } }),
  );
}

function cookie(response: Response, name: string): string {
  const header = response.headers.get('set-cookie') ?? '';
  const match = new RegExp(`(?:__Secure-)?better-auth\\.${name}=[^;]+`).exec(header);
  expect(match).not.toBeNull();
  return match?.[0] ?? '';
}

/** Sign a raw session token the way Better Auth's cookie does. */
async function signedSessionCookie(auth: Auth, token: string): Promise<string> {
  const ctx = await auth.$context;
  const { makeSignature } = await import('better-auth/crypto');
  const signature = await makeSignature(token, ctx.secret);
  return `${ctx.authCookies.sessionToken.name}=${encodeURIComponent(`${token}.${signature}`)}`;
}

function sessionCookie(response: Response): string {
  const header = response.headers.get('set-cookie') ?? '';
  const match = /(?:__Secure-)?better-auth\.session_token=[^;]+/.exec(header);
  expect(match).not.toBeNull();
  return match?.[0] ?? '';
}

async function seedUser(auth: Auth, email: string, did?: string): Promise<string> {
  const ctx = await auth.$context;
  const user = await ctx.internalAdapter.createUser({ name: email, email, emailVerified: true });
  if (did) {
    await ctx.internalAdapter.linkAccount({
      userId: user.id,
      providerId: ATPROTO_PROVIDER_ID,
      accountId: did,
    });
  }
  return user.id;
}

describe('atprotoAuth plugin', () => {
  let env: ReturnType<typeof setup>;
  beforeEach(() => {
    env = setup();
  });

  it('serves its client metadata and public keys', async () => {
    const metadata = await env.auth.handler(
      new Request(`${BASE}/api/auth/atproto/client-metadata.json`),
    );
    expect(await metadata.json()).toMatchObject({
      client_id: `${BASE}/api/auth/atproto/client-metadata.json`,
    });
    const jwks = await env.auth.handler(new Request(`${BASE}/api/auth/atproto/jwks.json`));
    expect(await jwks.json()).toEqual({ keys: [{ kty: 'EC', kid: 'test' }] });
  });

  it('signs in a linked account and revokes the ATProto tokens', async () => {
    const userId = await seedUser(env.auth, 'alice@example.com', ALICE.did);
    const response = await roundTrip(env.auth, '/sign-in/atproto', {
      handle: '@Alice.Test',
      callbackURL: '/open',
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/open');
    sessionCookie(response);
    expect(env.db['session']?.[0]?.['userId']).toBe(userId);
    expect(env.client.sessions.get(ALICE.did)?.mocks.signOut).toHaveBeenCalled();
  });

  it('falls back to the default destination for an untrusted callback', async () => {
    await seedUser(env.auth, 'alice@example.com', ALICE.did);
    const response = await roundTrip(env.auth, '/sign-in/atproto', {
      handle: 'alice.test',
      callbackURL: 'https://evil.example/steal',
    });
    expect(response.headers.get('location')).toBe('/home');
    const protocolRelative = await roundTrip(env.auth, '/sign-in/atproto', {
      handle: 'alice.test',
      callbackURL: '//evil.example',
    });
    expect(protocolRelative.headers.get('location')).toBe('/home');
  });

  it('never matches an unknown DID to an existing user by email', async () => {
    await seedUser(env.auth, 'alice@example.com');
    const response = await roundTrip(env.auth, '/sign-in/atproto', {
      handle: 'alice.test',
      errorCallbackURL: '/sign-in',
    });
    expect(response.headers.get('location')).toBe('/sign-in?error=atproto_account_not_linked');
    expect(env.db['session']).toHaveLength(0);
    expect(env.db['account']).toHaveLength(0);
  });

  it('parks an unknown DID for sign-up, bound to this browser by cookie', async () => {
    env = setup('/sign-up?from=atproto');
    const response = await roundTrip(env.auth, '/sign-in/atproto', { handle: 'alice.test' });
    expect(response.headers.get('location')).toBe('/sign-up?from=atproto');
    const pending = cookie(response, 'atproto_pending');
    expect(pending).not.toContain('did:plc');

    const preview = await env.auth.handler(
      new Request(`${BASE}/api/auth/atproto/pending`, { headers: { cookie: pending } }),
    );
    expect(await preview.json()).toEqual({
      handle: 'alice.test',
      displayName: null,
      emailHint: 'alice@example.com',
    });
    const otherBrowser = await env.auth.handler(new Request(`${BASE}/api/auth/atproto/pending`));
    expect(otherBrowser.status).toBe(404);

    // Sign-up finishes with a session; the claim links the parked DID to it, once.
    const userId = await seedUser(env.auth, 'alice@example.com');
    const ctx = await env.auth.$context;
    const created = await ctx.internalAdapter.createSession(userId);
    const signed = await signedSessionCookie(env.auth, created.token);
    const unauthenticated = await post(env.auth, '/atproto/claim', {}, pending);
    expect(unauthenticated.status).toBe(401);
    const claim = await post(env.auth, '/atproto/claim', {}, `${pending}; ${signed}`);
    expect(await claim.json()).toEqual({ linked: true, handle: 'alice.test' });
    expect(env.db['account']).toMatchObject([
      { userId, providerId: 'atproto', accountId: ALICE.did },
    ]);
    const replay = await post(env.auth, '/atproto/claim', {}, `${pending}; ${signed}`);
    expect(replay.status).toBe(404);
  });

  it('refuses to claim a DID another account already linked', async () => {
    env = setup('/sign-up');
    const response = await roundTrip(env.auth, '/sign-in/atproto', { handle: 'alice.test' });
    const pending = cookie(response, 'atproto_pending');
    await seedUser(env.auth, 'first@example.com', ALICE.did);
    const userId = await seedUser(env.auth, 'second@example.com');
    const ctx = await env.auth.$context;
    const created = await ctx.internalAdapter.createSession(userId);
    const signed = await signedSessionCookie(env.auth, created.token);
    const claim = await post(env.auth, '/atproto/claim', {}, `${pending}; ${signed}`);
    expect(claim.status).toBe(409);
  });

  it('lets a person abandon a parked identity', async () => {
    env = setup('/sign-up');
    const response = await roundTrip(env.auth, '/sign-in/atproto', { handle: 'alice.test' });
    const pending = cookie(response, 'atproto_pending');
    const discard = await post(env.auth, '/atproto/pending/discard', {}, pending);
    expect(await discard.json()).toEqual({ discarded: true });
    expect(
      env.db['verification']?.some((v) => String(v['identifier']).startsWith('atproto-pending:')),
    ).toBe(false);
    const empty = await post(env.auth, '/atproto/pending/discard', {});
    expect(empty.status).toBe(200);
  });

  it('reports an unreachable handle without leaving the page', async () => {
    const response = await post(env.auth, '/sign-in/atproto', { handle: 'nobody.test' });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'ATPROTO_ACCOUNT_NOT_FOUND' });
  });

  it('treats a bare host that is no handle as a server address', async () => {
    const response = await post(env.auth, '/sign-in/atproto', { handle: 'pds.example' });
    expect(response.status).toBe(200);
    const { url } = (await response.json()) as { url: string };
    expect(new URL(url).searchParams.get('did')).toBe(ALICE.did);
  });

  it('sends a declined consent back to the error page', async () => {
    const response = await roundTrip(
      env.auth,
      '/sign-in/atproto',
      { handle: 'alice.test', errorCallbackURL: '/sign-in' },
      undefined,
      { error: 'access_denied' },
    );
    expect(response.headers.get('location')).toBe('/sign-in?error=atproto_denied');
  });

  it('fails closed on a callback with no usable state', async () => {
    const response = await env.auth.handler(
      new Request(`${BASE}/api/auth/atproto/callback?did=${ALICE.did}&state=garbage`),
    );
    expect(response.headers.get('location')).toBe('/sign-in?error=atproto_failed');
  });

  describe('linking', () => {
    async function signedInAs(did: string): Promise<{ cookie: string; userId: string }> {
      const userId = await seedUser(env.auth, `${did}@example.com`, did);
      const response = await roundTrip(env.auth, '/sign-in/atproto', { handle: did });
      return { cookie: sessionCookie(response), userId };
    }

    it('requires a session to start', async () => {
      const response = await post(env.auth, '/atproto/link', { handle: 'bob.test' });
      expect(response.status).toBe(401);
    });

    it("replaces the person's ATProto account when they link a different one", async () => {
      const { cookie, userId } = await signedInAs(ALICE.did);
      const response = await roundTrip(
        env.auth,
        '/atproto/link',
        { handle: 'bob.test', callbackURL: '/settings/accounts' },
        cookie,
      );
      expect(response.headers.get('location')).toBe('/settings/accounts');
      const linked = env.db['account']?.find((a) => a['accountId'] === BOB.did);
      expect(linked).toMatchObject({
        userId,
        providerId: 'atproto',
        scope: 'atproto account:email',
      });
      // One ATProto account per person: its handle is their username.
      expect(env.db['account']?.some((a) => a['accountId'] === ALICE.did)).toBe(false);

      const again = await roundTrip(env.auth, '/atproto/link', { handle: 'bob.test' }, cookie);
      expect(again.headers.get('location')).toBe('/home');
      expect(env.db['account']?.filter((a) => a['accountId'] === BOB.did)).toHaveLength(1);
    });

    it('refuses a DID that belongs to someone else', async () => {
      await seedUser(env.auth, 'bob@example.com', BOB.did);
      const { cookie } = await signedInAs(ALICE.did);
      const response = await roundTrip(
        env.auth,
        '/atproto/link',
        { handle: 'bob.test', callbackURL: '/settings' },
        cookie,
      );
      expect(response.headers.get('location')).toBe('/settings?error=atproto_account_in_use');
    });

    it('refuses to finish a link in a different session', async () => {
      const { cookie } = await signedInAs(ALICE.did);
      const started = await post(
        env.auth,
        '/atproto/link',
        { handle: 'bob.test', callbackURL: '/s' },
        cookie,
      );
      const { url } = (await started.json()) as { url: string };
      const authorize = new URL(url);
      const callback = new URL(`${BASE}/api/auth/atproto/callback`);
      callback.searchParams.set('did', BOB.did);
      callback.searchParams.set('state', authorize.searchParams.get('state') ?? '');
      const response = await env.auth.handler(new Request(callback));
      expect(response.headers.get('location')).toBe('/s?error=atproto_session_changed');
      expect(env.db['account']?.some((a) => a['accountId'] === BOB.did)).toBe(false);
    });
  });
});
