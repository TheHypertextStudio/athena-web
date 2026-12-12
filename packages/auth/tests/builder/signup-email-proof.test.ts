/**
 * Sign-up through a device email proof: challenge binding, single use, audiences, and the intent.
 */
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { describe, expect, it, vi } from 'vitest';

import type { VerifyEmailProofInput, VerifyEmailProofResult } from '@docket/email-proof';

import { signupChallenge } from '../../src/signup-challenge';
import { INTENT_IDENTIFIER_PREFIX } from '../../src/signup-intent';

const BASE = 'https://app.example';
const ANDROID = 'android:apk-key-hash:abc';

type Verifier = (input: VerifyEmailProofInput) => Promise<VerifyEmailProofResult>;

function setup(result: VerifyEmailProofResult = okResult('ada@example.com')) {
  const db: Record<string, Record<string, unknown>[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  const verify = vi.fn<Verifier>(() => Promise.resolve(result));
  const auth = betterAuth({
    baseURL: BASE,
    secret: 'a-better-auth-secret-of-sufficient-length-for-tests',
    database: memoryAdapter(db),
    trustedOrigins: [BASE],
    rateLimit: { enabled: false },
    plugins: [
      signupChallenge({
        mailer: { send: vi.fn(() => Promise.resolve()) },
        nativeOrigins: [ANDROID],
        verifyEmailProof: verify,
      }),
    ],
  });
  return { auth, db, verify };
}

function okResult(email: string): VerifyEmailProofResult {
  return { ok: true, email, issuer: 'https://issuer.example', source: 'browser' };
}

type Auth = ReturnType<typeof setup>['auth'];

interface PostOptions {
  readonly cookie?: string | undefined;
  readonly origin?: string | undefined;
}

function post(auth: Auth, path: string, body: unknown, opts: PostOptions = {}): Promise<Response> {
  return auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(opts.origin === undefined
          ? { origin: BASE }
          : opts.origin
            ? { origin: opts.origin }
            : {}),
        ...(opts.cookie ? { cookie: opts.cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .join('; ');
}

async function browserChallenge(auth: Auth): Promise<{ nonce: string; cookie: string }> {
  const res = await post(auth, '/sign-up/email-proof/challenge', { source: 'browser' });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { nonce: string; binding?: string };
  expect(body.binding).toBeUndefined();
  return { nonce: body.nonce, cookie: cookieFrom(res) };
}

const proof = (nonce: string) => ({
  source: 'browser',
  name: ' Ada ',
  email: 'Ada@Example.com',
  token: 'evt~kb',
  nonce,
});

describe('browser email proofs', () => {
  it('exchanges a proof for a registration intent bound to the proven email', async () => {
    const { auth, db, verify } = setup();
    const { nonce, cookie } = await browserChallenge(auth);
    const res = await post(auth, '/sign-up/email-proof/verify', proof(nonce), { cookie });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { intent: string; email: string };
    expect(body.email).toBe('ada@example.com');
    expect(body.intent.startsWith(INTENT_IDENTIFIER_PREFIX)).toBe(true);
    expect(verify).toHaveBeenCalledWith({
      source: 'browser',
      token: 'evt~kb',
      nonce,
      audiences: [BASE],
      expectedEmail: 'Ada@Example.com',
    });
    const intentRow = db['verification']?.find((r) => r['identifier'] === body.intent);
    expect(JSON.parse(String(intentRow?.['value']))).toEqual({
      name: 'Ada',
      email: 'ada@example.com',
    });
  });

  it('refuses a nonce redeemed without the browser binding cookie', async () => {
    const { auth, verify } = setup();
    const { nonce } = await browserChallenge(auth);
    const res = await post(auth, '/sign-up/email-proof/verify', proof(nonce));
    expect(res.status).toBe(400);
    expect(verify).not.toHaveBeenCalled();
  });

  it('refuses a replayed nonce', async () => {
    const { auth } = setup();
    const { nonce, cookie } = await browserChallenge(auth);
    expect((await post(auth, '/sign-up/email-proof/verify', proof(nonce), { cookie })).status).toBe(
      200,
    );
    expect((await post(auth, '/sign-up/email-proof/verify', proof(nonce), { cookie })).status).toBe(
      400,
    );
  });

  it('refuses a nonce minted for the other source', async () => {
    const { auth } = setup();
    const res = await post(auth, '/sign-up/email-proof/challenge', { source: 'android' });
    const { nonce, binding } = (await res.json()) as { nonce: string; binding: string };
    const verify = await post(auth, '/sign-up/email-proof/verify', { ...proof(nonce), binding });
    expect(verify.status).toBe(400);
  });

  it('reports a rejected proof with a stable code so the client falls back', async () => {
    const { auth } = setup({ ok: false, reason: 'aud_mismatch' });
    const { nonce, cookie } = await browserChallenge(auth);
    const res = await post(auth, '/sign-up/email-proof/verify', proof(nonce), { cookie });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'EMAIL_PROOF_REJECTED' });
  });
});

describe('android email proofs', () => {
  it('returns the binding in the body and checks the app origins', async () => {
    const { auth, verify } = setup(okResult('ada@gmail.com'));
    const res = await post(
      auth,
      '/sign-up/email-proof/challenge',
      { source: 'android' },
      { origin: '' },
    );
    const { nonce, binding } = (await res.json()) as { nonce: string; binding: string };
    expect(binding).toBeTypeOf('string');
    const ok = await post(
      auth,
      '/sign-up/email-proof/verify',
      { source: 'android', name: 'Ada', token: 't~k', nonce, binding },
      { origin: '' },
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ email: 'ada@gmail.com' });
    expect(verify).toHaveBeenCalledWith(expect.objectContaining({ audiences: [ANDROID] }));
  });

  it('refuses a wrong binding', async () => {
    const { auth, verify } = setup();
    const res = await post(
      auth,
      '/sign-up/email-proof/challenge',
      { source: 'android' },
      { origin: '' },
    );
    const { nonce } = (await res.json()) as { nonce: string };
    const bad = await post(
      auth,
      '/sign-up/email-proof/verify',
      { source: 'android', name: 'Ada', token: 't~k', nonce, binding: 'guess' },
      { origin: '' },
    );
    expect(bad.status).toBe(400);
    expect(verify).not.toHaveBeenCalled();
  });
});
