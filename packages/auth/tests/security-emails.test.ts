import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { resolve } from 'node:path';

import type { Mailer, OutboundMessage } from '@docket/mail';
import { assertDefined } from '@docket/test-utils';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { betterAuth } from 'better-auth';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildAuthOptions, type AuthEnv } from '../src/auth-builder';
import { passkeyAddedEmail, recoveryCodeUsedEmail } from '../src/emails';

const ORIGIN = 'https://docket.localhost';
const RP_ID = 'docket.localhost';
const AUTH_ENV: AuthEnv = {
  APP_MODE: 'test',
  BETTER_AUTH_SECRET: 'security-emails-test-secret-at-least-32-chars',
  BETTER_AUTH_URL: 'http://localhost:4000',
  BETTER_AUTH_TRUSTED_ORIGINS: `http://localhost:4000,${ORIGIN}`,
  BETTER_AUTH_PASSKEY_RP_ID: RP_ID,
  BETTER_AUTH_PASSKEY_RP_NAME: 'Docket',
};

const signupEmails: OutboundMessage[] = [];
const signupMailer: Mailer = {
  send: async (message) => {
    signupEmails.push(message);
  },
};

function responseCookies(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
}

function virtualPasskey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credentialID = createHash('sha256').update(`passkey-${Math.random()}`).digest();
  const encodedCredentialID = credentialID.toString('base64url');
  const rpHash = createHash('sha256').update(RP_ID).digest();
  const counter = Buffer.alloc(4);

  function clientData(type: 'webauthn.create' | 'webauthn.get', challenge: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin: ORIGIN }));
  }

  return {
    credentialID: encodedCredentialID,
    registration(challenge: string) {
      const coseKey = isoCBOR.encode(
        new Map<number, number | Uint8Array>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, Buffer.from(assertDefined(jwk.x), 'base64url')],
          [-3, Buffer.from(assertDefined(jwk.y), 'base64url')],
        ]),
      );
      const credentialLength = Buffer.alloc(2);
      credentialLength.writeUInt16BE(credentialID.length);
      const authenticatorData = Buffer.concat([
        rpHash,
        Buffer.from([0x45]),
        counter,
        Buffer.alloc(16),
        credentialLength,
        credentialID,
        Buffer.from(coseKey),
      ]);
      const attestationObject = isoCBOR.encode(
        new Map<string, string | Map<string, never> | Uint8Array>([
          ['fmt', 'none'],
          ['attStmt', new Map<string, never>()],
          ['authData', authenticatorData],
        ]),
      );
      return {
        id: encodedCredentialID,
        rawId: encodedCredentialID,
        type: 'public-key',
        response: {
          clientDataJSON: clientData('webauthn.create', challenge).toString('base64url'),
          attestationObject: Buffer.from(attestationObject).toString('base64url'),
          transports: ['internal'],
        },
        clientExtensionResults: {},
        authenticatorAttachment: 'platform',
      };
    },
    assertion(challenge: string) {
      const data = clientData('webauthn.get', challenge);
      const authenticatorData = Buffer.concat([rpHash, Buffer.from([0x05]), counter]);
      const signed = Buffer.concat([authenticatorData, createHash('sha256').update(data).digest()]);
      return {
        id: encodedCredentialID,
        rawId: encodedCredentialID,
        type: 'public-key',
        response: {
          authenticatorData: authenticatorData.toString('base64url'),
          clientDataJSON: data.toString('base64url'),
          signature: sign('sha256', signed, privateKey).toString('base64url'),
          userHandle: null,
        },
      };
    },
  };
}

function createAuthRequester() {
  const options = buildAuthOptions(AUTH_ENV, { mailer: signupMailer });
  const instance = betterAuth({
    ...options,
    rateLimit: { ...options.rateLimit, enabled: false },
  });
  return (path: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (!headers.has('origin')) headers.set('origin', ORIGIN);
    return instance.handler(
      new Request(`http://localhost:4000/api/auth${path}`, { ...init, headers }),
    );
  };
}

async function signupIntentFor(
  request: ReturnType<typeof createAuthRequester>,
  name: string,
  email: string,
): Promise<string> {
  const reqRes = await request('/sign-up/request-code', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, email }),
  });
  expect(reqRes.status).toBe(200);
  const code = /\b(\d{6})\b/.exec(assertDefined(signupEmails.at(-1)).text ?? '')?.[1];
  expect(code).toBeDefined();

  const verRes = await request('/sign-up/verify-code', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, code }),
  });
  expect(verRes.status).toBe(200);
  const body = (await verRes.json()) as { intent: string };
  return body.intent;
}

describe('security email templates', () => {
  it('renders passkeyAddedEmail with Settings -> Security guidance and greeting fallback', () => {
    const named = passkeyAddedEmail({ name: 'Ada' });
    expect(named.subject).toBe('A new passkey was added to your Docket account');
    expect(named.text).toContain('Hi Ada,');
    expect(named.text).toContain('Settings → Security');
    expect(named.html).toContain('Settings &rarr; Security');

    const unnamed = passkeyAddedEmail({ name: null });
    expect(unnamed.text).toContain('Hi,');
    expect(unnamed.html).toContain('<p>Hi,</p>');
  });

  it('renders recoveryCodeUsedEmail with session revocation and Settings -> Security guidance', () => {
    const notice = recoveryCodeUsedEmail({ name: 'Grace' });
    expect(notice.subject).toBe('A recovery code was just used to sign in to Docket');
    expect(notice.text).toContain('Hi Grace,');
    expect(notice.text).toContain('All of your other active sessions have been signed out');
    expect(notice.text).toContain('Settings → Security');
    expect(notice.html).toContain('Settings &rarr; Security');
  });
});

describe('security notification hooks', () => {
  const dispatchedMail: OutboundMessage[] = [];

  beforeAll(async () => {
    const { db } = await import('@docket/db');
    await migrate(db as never, {
      migrationsFolder: resolve(import.meta.dirname, '../../db/drizzle'),
    });
  });

  beforeEach(async () => {
    signupEmails.length = 0;
    dispatchedMail.length = 0;
    const { configureNotificationTransports } = await import('@docket/notifications/dispatch');
    configureNotificationTransports({
      mailer: () => ({
        send: async (message) => {
          dispatchedMail.push(message);
        },
      }),
      sms: () => {
        throw new Error('not used');
      },
      push: () => {
        throw new Error('not used');
      },
    });
  });

  it('skips passkeyAddedEmail on sign-up and dispatches it when an authenticated user adds a passkey', async () => {
    const request = createAuthRequester();
    const email = `passkey-notice-${Math.random()}@example.com`;
    const firstKey = virtualPasskey();

    const intent = await signupIntentFor(request, 'Ada', email);
    const signupOpts = await request(
      `/passkey/generate-register-options?context=${encodeURIComponent(intent)}`,
    );
    expect(signupOpts.status).toBe(200);
    const signupBody = (await signupOpts.json()) as { challenge: string };
    const signupReg = await request('/passkey/verify-registration', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: responseCookies(signupOpts),
      },
      body: JSON.stringify({ response: firstKey.registration(signupBody.challenge) }),
    });
    expect(signupReg.status).toBe(200);
    expect(dispatchedMail).toHaveLength(0);

    const authOpts = await request('/passkey/generate-authenticate-options');
    expect(authOpts.status).toBe(200);
    const authBody = (await authOpts.json()) as { challenge: string };
    const signedIn = await request('/passkey/verify-authentication', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: responseCookies(authOpts),
      },
      body: JSON.stringify({ response: firstKey.assertion(authBody.challenge) }),
    });
    expect(signedIn.status).toBe(200);
    const sessionCookie = responseCookies(signedIn);

    const failedAdd = await request('/passkey/verify-registration', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: sessionCookie },
      body: JSON.stringify({ response: firstKey.registration('missing-challenge') }),
    });
    expect(failedAdd.status).toBe(400);
    expect(dispatchedMail).toHaveLength(0);

    const secondKey = virtualPasskey();
    const addOpts = await request('/passkey/generate-register-options', {
      headers: { cookie: sessionCookie },
    });
    expect(addOpts.status).toBe(200);
    const addBody = (await addOpts.json()) as { challenge: string };
    const addReg = await request('/passkey/verify-registration', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `${sessionCookie}; ${responseCookies(addOpts)}`,
      },
      body: JSON.stringify({ response: secondKey.registration(addBody.challenge) }),
    });
    expect(addReg.status).toBe(200);

    expect(dispatchedMail).toHaveLength(1);
    const expected = passkeyAddedEmail({ name: 'Ada' });
    expect(dispatchedMail[0]).toMatchObject({
      to: email,
      subject: expected.subject,
      text: expected.text,
      html: expected.html,
    });
  });

  it('dispatches recoveryCodeUsedEmail when a recovery code signs in', async () => {
    const { auth, generateRecoveryCodes } = await import('../src/index');
    const { db, user } = await import('@docket/db');

    const email = `recovery-notice-${Math.random()}@example.com`;
    const [created] = await db.insert(user).values({ name: 'Grace', email }).returning();
    const codes = await generateRecoveryCodes(assertDefined(created).id);

    const post = (path: string, body: unknown, cookie?: string): Promise<Response> =>
      auth.handler(
        new Request(`http://localhost:4000/api/auth${path}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'http://localhost:4000',
            ...(cookie ? { cookie } : {}),
          },
          body: JSON.stringify(body),
        }),
      );

    const armed = await post('/two-factor/recovery-challenge', { email });
    expect(armed.status).toBe(200);
    const verified = await post(
      '/two-factor/verify-backup-code',
      { code: assertDefined(codes[0]) },
      responseCookies(armed),
    );
    expect(verified.status).toBe(200);

    expect(dispatchedMail).toHaveLength(1);
    const expected = recoveryCodeUsedEmail({ name: 'Grace' });
    expect(dispatchedMail[0]).toMatchObject({
      to: email,
      subject: expected.subject,
      text: expected.text,
      html: expected.html,
    });
  });
});
