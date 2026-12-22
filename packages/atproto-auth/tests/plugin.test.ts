/**
 * The plugin mounted on a real Better Auth instance over the memory adapter, with a fake ATProto
 * server. Each test drives the HTTP round trip a browser would make.
 */
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { beforeEach, describe, expect, it } from 'vitest';

import { NO_EMAIL_DOMAIN } from '../src/accounts';
import { atprotoAuth } from '../src/plugin';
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
        allowSignUp: true,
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
  const user = await ctx.internalAdapter.createUser(
    { name: email, email, emailVerified: true, ...(did ? { did } : {}) },
    { method: 'test' },
  );
  return user.id;
}

/** The DID stored on a user row. */
function didOf(env: ReturnType<typeof setup>, userId: string): unknown {
  return env.db['user']?.find((u) => u['id'] === userId)?.['did'] ?? null;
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

  it('signs in the account whose DID it is and revokes the ATProto tokens', async () => {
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
    expect(env.db['user']?.every((u) => !u['did'])).toBe(true);
  });

  it('tells sign-up where the person was headed', async () => {
    env = setup('/sign-up?from=atproto');
    const response = await roundTrip(env.auth, '/sign-in/atproto', {
      handle: 'alice.test',
      callbackURL: '/invitations/tok-abc',
    });
    expect(response.headers.get('location')).toBe(
      '/sign-up?from=atproto&callbackURL=%2Finvitations%2Ftok-abc',
    );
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
  });

  describe('sign-up', () => {
    /** Finish consent for Alice and return this browser's parked-identity cookie. */
    async function parked(): Promise<string> {
      env = setup('/sign-up');
      const response = await roundTrip(env.auth, '/sign-in/atproto', { handle: 'alice.test' });
      return cookie(response, 'atproto_pending');
    }

    it('creates the account with the DID as its identity, without an email, and signs it in', async () => {
      const pending = await parked();
      const response = await post(env.auth, '/atproto/sign-up', { name: 'Alice' }, pending);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ handle: 'alice.test' });
      sessionCookie(response);
      const [created] = env.db['user'] ?? [];
      expect(created).toMatchObject({ name: 'Alice', emailVerified: false, did: ALICE.did });
      // Never the address the server reported: an undeliverable placeholder until they add one.
      expect(String(created?.['email'])).toMatch(new RegExp(`^[0-9a-f]{32}@${NO_EMAIL_DOMAIN}$`));
      expect(env.db['account']).toHaveLength(0);
      // Single use: the parked identity is gone.
      const replay = await post(env.auth, '/atproto/sign-up', { name: 'A' }, pending);
      expect(replay.status).toBe(404);
    });

    it('refuses a DID another account already has, and keeps the parked identity', async () => {
      const pending = await parked();
      await seedUser(env.auth, 'first@example.com', ALICE.did);
      const response = await post(env.auth, '/atproto/sign-up', { name: 'A' }, pending);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'ATPROTO_ACCOUNT_IN_USE' });
      const preview = await env.auth.handler(
        new Request(`${BASE}/api/auth/atproto/pending`, { headers: { cookie: pending } }),
      );
      expect(preview.status).toBe(200);
    });
  });

  describe('adopting a parked identity after signing in', () => {
    /** Finish consent for Alice, sign in to an existing account, and return both cookies. */
    async function parkedAndSignedIn(did?: string): Promise<{ cookies: string; userId: string }> {
      env = setup('/sign-up');
      const response = await roundTrip(env.auth, '/sign-in/atproto', { handle: 'alice.test' });
      const pending = cookie(response, 'atproto_pending');
      const userId = await seedUser(env.auth, 'alice@example.com', did);
      const ctx = await env.auth.$context;
      const session = await ctx.internalAdapter.createSession(userId);
      const signed = await signedSessionCookie(env.auth, session.token);
      return { cookies: `${pending}; ${signed}`, userId };
    }

    it('makes the DID the identity of the account signed in now', async () => {
      const { cookies, userId } = await parkedAndSignedIn();
      const response = await post(env.auth, '/atproto/pending/adopt', {}, cookies);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ handle: 'alice.test' });
      expect(didOf(env, userId)).toBe(ALICE.did);
      const again = await post(env.auth, '/atproto/pending/adopt', {}, cookies);
      expect(again.status).toBe(404);
    });

    it('never replaces a DID the account already has', async () => {
      const { cookies, userId } = await parkedAndSignedIn(BOB.did);
      const response = await post(env.auth, '/atproto/pending/adopt', {}, cookies);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'ATPROTO_IDENTITY_SET' });
      expect(didOf(env, userId)).toBe(BOB.did);
    });

    it('refuses a DID another account has', async () => {
      const { cookies } = await parkedAndSignedIn();
      await seedUser(env.auth, 'other@example.com', ALICE.did);
      const response = await post(env.auth, '/atproto/pending/adopt', {}, cookies);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'ATPROTO_ACCOUNT_IN_USE' });
    });

    it('needs a session and a parked identity', async () => {
      env = setup('/sign-up');
      expect((await post(env.auth, '/atproto/pending/adopt', {})).status).toBe(401);
      const userId = await seedUser(env.auth, 'alice@example.com');
      const ctx = await env.auth.$context;
      const session = await ctx.internalAdapter.createSession(userId);
      const signed = await signedSessionCookie(env.auth, session.token);
      expect((await post(env.auth, '/atproto/pending/adopt', {}, signed)).status).toBe(404);
    });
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

    it('gives an account without a DID this one', async () => {
      const userId = await seedUser(env.auth, 'carol@example.com');
      const ctx = await env.auth.$context;
      const created = await ctx.internalAdapter.createSession(userId);
      const signed = await signedSessionCookie(env.auth, created.token);
      const response = await roundTrip(
        env.auth,
        '/atproto/link',
        { handle: 'bob.test', callbackURL: '/settings/profile' },
        signed,
      );
      expect(response.headers.get('location')).toBe('/settings/profile');
      expect(didOf(env, userId)).toBe(BOB.did);
      expect(env.db['account']).toHaveLength(0);

      const again = await roundTrip(env.auth, '/atproto/link', { handle: 'bob.test' }, signed);
      expect(again.headers.get('location')).toBe('/home');
      expect(didOf(env, userId)).toBe(BOB.did);
    });

    it('never swaps the DID an account already has', async () => {
      const { cookie, userId } = await signedInAs(ALICE.did);
      const response = await roundTrip(
        env.auth,
        '/atproto/link',
        { handle: 'bob.test', callbackURL: '/settings' },
        cookie,
      );
      expect(response.headers.get('location')).toBe('/settings?error=atproto_identity_set');
      expect(didOf(env, userId)).toBe(ALICE.did);
    });

    it('refuses a DID that belongs to someone else', async () => {
      await seedUser(env.auth, 'bob@example.com', BOB.did);
      const userId = await seedUser(env.auth, 'carol@example.com');
      const ctx = await env.auth.$context;
      const created = await ctx.internalAdapter.createSession(userId);
      const cookie = await signedSessionCookie(env.auth, created.token);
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
      expect(env.db['user']?.some((u) => u['did'] === BOB.did)).toBe(false);
    });
  });

  describe('confirming a sensitive action', () => {
    async function sessionFor(userId: string): Promise<{ cookie: string; token: string }> {
      const ctx = await env.auth.$context;
      const created = await ctx.internalAdapter.createSession(userId);
      return { cookie: await signedSessionCookie(env.auth, created.token), token: created.token };
    }

    it('requires a session to start', async () => {
      const response = await post(env.auth, '/atproto/confirm', {});
      expect(response.status).toBe(401);
    });

    it('refuses an account without a DID', async () => {
      const userId = await seedUser(env.auth, 'carol@example.com');
      const { cookie } = await sessionFor(userId);
      const response = await post(env.auth, '/atproto/confirm', {}, cookie);
      expect(response.status).toBe(400);
      expect(((await response.json()) as { code: string }).code).toBe('ATPROTO_NO_IDENTITY');
    });

    it('asks the account’s own server to sign the person in again', async () => {
      const userId = await seedUser(env.auth, 'alice@example.com', ALICE.did);
      const { cookie } = await sessionFor(userId);
      const response = await post(env.auth, '/atproto/confirm', {}, cookie);
      const body = (await response.json()) as { url: string; redirect?: boolean };
      // The confirm window opens it; the client must not send this tab there.
      expect(body.redirect).toBeUndefined();
      const authorize = new URL(body.url);
      expect(authorize.searchParams.get('did')).toBe(ALICE.did);
      expect(authorize.searchParams.get('prompt')).toBe('login');
    });

    it('mints a fresh session for the same account', async () => {
      const userId = await seedUser(env.auth, 'alice@example.com', ALICE.did);
      const { cookie, token } = await sessionFor(userId);
      const response = await roundTrip(
        env.auth,
        '/atproto/confirm',
        { callbackURL: '/auth/confirmed' },
        cookie,
      );
      expect(response.headers.get('location')).toBe('/auth/confirmed');
      const fresh = sessionCookie(response);
      expect(fresh).not.toContain(token);
      const sessions = env.db['session']?.filter((row) => row['userId'] === userId) ?? [];
      expect(sessions).toHaveLength(2);
    });

    it('refuses a different ATProto account and keeps the session as it was', async () => {
      const userId = await seedUser(env.auth, 'alice@example.com', ALICE.did);
      const { cookie } = await sessionFor(userId);
      const started = await post(
        env.auth,
        '/atproto/confirm',
        { callbackURL: '/c', errorCallbackURL: '/e' },
        cookie,
      );
      const { url } = (await started.json()) as { url: string };
      const callback = new URL(`${BASE}/api/auth/atproto/callback`);
      callback.searchParams.set('did', BOB.did);
      callback.searchParams.set('state', new URL(url).searchParams.get('state') ?? '');
      const response = await env.auth.handler(
        new Request(callback, { headers: { origin: BASE, cookie } }),
      );
      expect(response.headers.get('location')).toBe('/e?error=atproto_wrong_account');
      expect(response.headers.get('set-cookie') ?? '').not.toMatch(/session_token=[^;]/);
      expect(env.db['session']?.filter((row) => row['userId'] === userId)).toHaveLength(1);
    });

    it('refuses to finish in a different session', async () => {
      const userId = await seedUser(env.auth, 'alice@example.com', ALICE.did);
      const { cookie } = await sessionFor(userId);
      const started = await post(env.auth, '/atproto/confirm', { callbackURL: '/c' }, cookie);
      const { url } = (await started.json()) as { url: string };
      const callback = new URL(`${BASE}/api/auth/atproto/callback`);
      callback.searchParams.set('did', ALICE.did);
      callback.searchParams.set('state', new URL(url).searchParams.get('state') ?? '');
      const response = await env.auth.handler(new Request(callback));
      expect(response.headers.get('location')).toBe('/c?error=atproto_session_changed');
    });
  });
});
