import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

import { account, db, securityEventDedup, session, user } from '@docket/db';
import { env } from '@docket/env/api';
import { assertDefined } from '@docket/test-utils';
import { symmetricEncrypt } from 'better-auth/crypto';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  SECURITY_EVENTS_WEBHOOK_BASE_PATH,
  handleDocketSecurityEvent,
  type DocketSecurityEventStore,
} from '../src/security-events';
import {
  GOOGLE_RISC_EVENT_TYPES,
  SecurityEventTokenVerifier,
  createGoogleRiscProfile,
} from '../src/vendor/security-events';

const CLIENT_ID = '987654321-docket.apps.googleusercontent.com';

function base64Url(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  return Buffer.from(bytes).toString('base64url');
}

async function createRsaKeyPair(kid: string) {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return {
    kid,
    privateKey: pair.privateKey,
    publicJwk: { ...publicJwk, kid, alg: 'RS256', use: 'sig' },
  };
}

async function signSet(
  keyPair: Awaited<ReturnType<typeof createRsaKeyPair>>,
  payload: Record<string, unknown>,
): Promise<string> {
  const header = { alg: 'RS256', typ: 'secevent+jwt', kid: keyPair.kid };
  const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' },
    keyPair.privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64Url(new Uint8Array(sig))}`;
}

function makeGoogleVerifier(publicJwk: Record<string, unknown>) {
  return new SecurityEventTokenVerifier({
    profile: createGoogleRiscProfile(),
    audiences: [CLIENT_ID],
    fetchImpl: async (url) => {
      const target = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      if (target.includes('risc-configuration')) {
        return new Response(
          JSON.stringify({
            issuer: 'https://accounts.google.com',
            jwks_uri: 'https://www.googleapis.com/oauth2/v3/certs',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
}

function makeMemoryStore() {
  const seenKeys = new Set<string>();
  const revokedUsers: string[] = [];
  const clearedAccounts: string[] = [];
  const demoted: { providerId: string; userId: string; subject: string }[] = [];
  const disabledState = new Map<string, { disabled: boolean; reason: string | null }>();
  const refreshTokens = [
    {
      id: 'acc-1',
      userId: 'user-1',
      accountId: 'google-sub-1',
      refreshToken: '1//0gDocketRefreshTokenExample123456',
    },
  ];

  const store: DocketSecurityEventStore = {
    claimEvent: async ({ providerId, jti }) => {
      const key = `${providerId}:${jti}`;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    },
    releaseEvent: async (providerId, jti) => {
      seenKeys.delete(`${providerId}:${jti}`);
    },
    findProviderAccountsBySubject: async (providerId, subject) =>
      providerId === 'google' && subject === 'google-sub-1'
        ? [{ id: 'acc-1', userId: 'user-1' }]
        : [],
    listProviderRefreshTokens: async (providerId) => (providerId === 'google' ? refreshTokens : []),
    revokeUserSessions: async (userId) => {
      revokedUsers.push(userId);
    },
    clearProviderAccountTokens: async (accountRowId) => {
      clearedAccounts.push(accountRowId);
    },
    demoteProviderIntegrations: async (providerId, userId, subject) => {
      demoted.push({ providerId, userId, subject });
    },
    setProviderSignInDisabled: async (providerId, subject, disabled, reason) => {
      disabledState.set(`${providerId}:${subject}`, { disabled, reason });
    },
  };

  return { store, revokedUsers, clearedAccounts, demoted, disabledState };
}

describe('Docket provider-agnostic security events handler', () => {
  it('returns 404 for unknown providers and deduplicates Google RISC deliveries by (provider_id, jti)', async () => {
    const unknownRes = await handleDocketSecurityEvent(
      'unknown',
      new Request(`https://api.clearthedocket.com${SECURITY_EVENTS_WEBHOOK_BASE_PATH}/unknown`, {
        method: 'POST',
        body: 'ignored',
      }),
      { GOOGLE_CLIENT_ID: CLIENT_ID },
    );
    expect(unknownRes.status).toBe(404);

    const key = await createRsaKeyPair('docket-kid-1');
    const verifier = makeGoogleVerifier(key.publicJwk);
    const mem = makeMemoryStore();

    const jwt = await signSet(key, {
      iss: 'https://accounts.google.com/',
      aud: CLIENT_ID,
      iat: 1_500_000_000,
      exp: 1_500_000_001,
      jti: 'docket-jti-1',
      events: {
        [GOOGLE_RISC_EVENT_TYPES.TOKENS_REVOKED]: {
          subject: {
            subject_type: 'iss-sub',
            iss: 'https://accounts.google.com',
            sub: 'google-sub-1',
          },
        },
      },
    });

    const req = () =>
      new Request(`https://api.clearthedocket.com${SECURITY_EVENTS_WEBHOOK_BASE_PATH}/google`, {
        method: 'POST',
        headers: { 'content-type': 'application/secevent+jwt' },
        body: jwt,
      });

    const res1 = await handleDocketSecurityEvent(
      'google',
      req(),
      { GOOGLE_CLIENT_ID: CLIENT_ID },
      { verifier, store: mem.store },
    );
    expect(res1.status).toBe(202);
    expect(mem.revokedUsers).toEqual(['user-1']);
    expect(mem.clearedAccounts).toEqual(['acc-1']);
    expect(mem.demoted).toEqual([
      { providerId: 'google', userId: 'user-1', subject: 'google-sub-1' },
    ]);

    const res2 = await handleDocketSecurityEvent(
      'google',
      req(),
      { GOOGLE_CLIENT_ID: CLIENT_ID },
      { verifier, store: mem.store },
    );
    expect(res2.status).toBe(202);
    expect(mem.revokedUsers).toEqual(['user-1']);
  });

  it('handles provider-scoped account-disabled, account-enabled, and token-revoked', async () => {
    const key = await createRsaKeyPair('docket-kid-2');
    const verifier = makeGoogleVerifier(key.publicJwk);
    const mem = makeMemoryStore();

    const first = await crypto.subtle.digest(
      'SHA-512',
      new TextEncoder().encode('1//0gDocketRefreshTokenExample123456'),
    );
    const second = await crypto.subtle.digest('SHA-512', first);
    const doubleHash = Buffer.from(second).toString('base64');

    const tokenRevokedJwt = await signSet(key, {
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      iat: 1_700_000_000,
      jti: 'docket-jti-token',
      events: {
        [GOOGLE_RISC_EVENT_TYPES.TOKEN_REVOKED]: {
          subject: {
            token_type: 'refresh_token',
            token_identifier_alg: 'hash_base64_sha512_sha512',
            token: doubleHash,
          },
        },
      },
    });
    const r0 = await handleDocketSecurityEvent(
      'google',
      new Request(`https://api.clearthedocket.com${SECURITY_EVENTS_WEBHOOK_BASE_PATH}/google`, {
        method: 'POST',
        headers: { 'content-type': 'application/secevent+jwt' },
        body: tokenRevokedJwt,
      }),
      { GOOGLE_CLIENT_ID: CLIENT_ID },
      { verifier, store: mem.store },
    );
    expect(r0.status).toBe(202);
    expect(mem.clearedAccounts).toEqual(['acc-1']);

    const disableJwt = await signSet(key, {
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      iat: 1_700_000_010,
      jti: 'docket-jti-disable',
      events: {
        [GOOGLE_RISC_EVENT_TYPES.ACCOUNT_DISABLED]: {
          subject: {
            subject_type: 'iss-sub',
            iss: 'https://accounts.google.com',
            sub: 'google-sub-1',
          },
          reason: 'hijacking',
        },
      },
    });
    expect(
      (
        await handleDocketSecurityEvent(
          'google',
          new Request(`https://api.clearthedocket.com${SECURITY_EVENTS_WEBHOOK_BASE_PATH}/google`, {
            method: 'POST',
            headers: { 'content-type': 'application/secevent+jwt' },
            body: disableJwt,
          }),
          { GOOGLE_CLIENT_ID: CLIENT_ID },
          { verifier, store: mem.store },
        )
      ).status,
    ).toBe(202);
    expect(mem.disabledState.get('google:google-sub-1')).toEqual({
      disabled: true,
      reason: 'hijacking',
    });

    const enableJwt = await signSet(key, {
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      iat: 1_700_000_020,
      jti: 'docket-jti-enable',
      events: {
        [GOOGLE_RISC_EVENT_TYPES.ACCOUNT_ENABLED]: {
          subject: {
            subject_type: 'iss-sub',
            iss: 'https://accounts.google.com',
            sub: 'google-sub-1',
          },
        },
      },
    });
    expect(
      (
        await handleDocketSecurityEvent(
          'google',
          new Request(`https://api.clearthedocket.com${SECURITY_EVENTS_WEBHOOK_BASE_PATH}/google`, {
            method: 'POST',
            headers: { 'content-type': 'application/secevent+jwt' },
            body: enableJwt,
          }),
          { GOOGLE_CLIENT_ID: CLIENT_ID },
          { verifier, store: mem.store },
        )
      ).status,
    ).toBe(202);
    expect(mem.disabledState.get('google:google-sub-1')).toEqual({
      disabled: false,
      reason: null,
    });
  });
});

describe('Docket security events against the database', () => {
  beforeAll(async () => {
    await migrate(db as never, {
      migrationsFolder: resolve(import.meta.dirname, '../../db/drizzle'),
    });
  });

  /** Create a signed-in user whose Google refresh token is stored encrypted, as in production. */
  async function makeGoogleUser(refreshToken: string) {
    const [created] = await db
      .insert(user)
      .values({ name: 'Ada', email: `ada-${randomUUID()}@example.com` })
      .returning({ id: user.id });
    const userId = assertDefined(created).id;
    const subject = `google-${randomUUID()}`;
    await db.insert(account).values({
      userId,
      providerId: 'google',
      accountId: subject,
      refreshToken: await symmetricEncrypt({ key: env.BETTER_AUTH_SECRET, data: refreshToken }),
    });
    await db.insert(session).values({
      userId,
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    return { userId, subject };
  }

  async function deliver(jwt: string, verifier: SecurityEventTokenVerifier) {
    return handleDocketSecurityEvent(
      'google',
      new Request(`https://api.clearthedocket.com${SECURITY_EVENTS_WEBHOOK_BASE_PATH}/google`, {
        method: 'POST',
        headers: { 'content-type': 'application/secevent+jwt' },
        body: jwt,
      }),
      { GOOGLE_CLIENT_ID: CLIENT_ID },
      { verifier },
    );
  }

  it('clears only the encrypted refresh token that Google revoked', async () => {
    const revoked = await makeGoogleUser('1//0gRevokedRefreshTokenExample');
    const other = await makeGoogleUser('1//0gUnrelatedRefreshTokenExample');
    const key = await createRsaKeyPair('docket-kid-db-1');
    const jwt = await signSet(key, {
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      iat: 1_700_000_000,
      jti: randomUUID(),
      events: {
        [GOOGLE_RISC_EVENT_TYPES.TOKEN_REVOKED]: {
          subject: {
            token_type: 'refresh_token',
            token_identifier_alg: 'prefix',
            token: '1//0gRevokedRefr',
          },
        },
      },
    });

    expect((await deliver(jwt, makeGoogleVerifier(key.publicJwk))).status).toBe(202);

    const tokenOf = async (userId: string) =>
      assertDefined((await db.select().from(account).where(eq(account.userId, userId)))[0])
        .refreshToken;
    expect(await tokenOf(revoked.userId)).toBeNull();
    expect(await tokenOf(other.userId)).not.toBeNull();
  });

  it('signs the person out and records the event once', async () => {
    const { userId, subject } = await makeGoogleUser('1//0gSessionsRevokedExample');
    const key = await createRsaKeyPair('docket-kid-db-2');
    const jti = randomUUID();
    const jwt = await signSet(key, {
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      iat: 1_700_000_000,
      jti,
      events: {
        [GOOGLE_RISC_EVENT_TYPES.SESSIONS_REVOKED]: {
          subject: { subject_type: 'iss-sub', iss: 'https://accounts.google.com', sub: subject },
        },
      },
    });

    expect((await deliver(jwt, makeGoogleVerifier(key.publicJwk))).status).toBe(202);
    expect(await db.select().from(session).where(eq(session.userId, userId))).toHaveLength(0);
    expect(
      await db.select().from(securityEventDedup).where(eq(securityEventDedup.jti, jti)),
    ).toHaveLength(1);
  });
});

describe('a security event whose handling fails', () => {
  it('is processed when the provider sends it again', async () => {
    const key = await createRsaKeyPair('docket-kid-retry');
    const verifier = makeGoogleVerifier(key.publicJwk);
    const mem = makeMemoryStore();
    let failures = 1;
    const store: DocketSecurityEventStore = {
      ...mem.store,
      revokeUserSessions: async (userId, now) => {
        if (failures > 0) {
          failures -= 1;
          throw new Error('database unavailable');
        }
        await mem.store.revokeUserSessions(userId, now);
      },
    };
    const jwt = await signSet(key, {
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      iat: 1_700_000_000,
      jti: 'docket-jti-retry',
      events: {
        [GOOGLE_RISC_EVENT_TYPES.SESSIONS_REVOKED]: {
          subject: {
            subject_type: 'iss-sub',
            iss: 'https://accounts.google.com',
            sub: 'google-sub-1',
          },
        },
      },
    });
    const send = () =>
      handleDocketSecurityEvent(
        'google',
        new Request(`https://api.clearthedocket.com${SECURITY_EVENTS_WEBHOOK_BASE_PATH}/google`, {
          method: 'POST',
          headers: { 'content-type': 'application/secevent+jwt' },
          body: jwt,
        }),
        { GOOGLE_CLIENT_ID: CLIENT_ID },
        { verifier, store },
      );

    await expect(send()).rejects.toThrow('database unavailable');
    expect((await send()).status).toBe(202);
    expect(mem.revokedUsers).toEqual(['user-1']);
  });
});
