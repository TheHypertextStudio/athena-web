import { describe, expect, it } from 'vitest';

import {
  SECURITY_EVENTS_WEBHOOK_BASE_PATH,
  handleDocketSecurityEvent,
  signInProviderOf,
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
      id: 'acc-unreadable',
      userId: 'user-2',
      accountId: 'google-sub-2',
      refreshToken: 'unreadable',
    },
    {
      id: 'acc-1',
      userId: 'user-1',
      accountId: 'google-sub-1',
      refreshToken: 'stored:1//0gDocketRefreshTokenExample123456',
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

/** Stands in for Better Auth's decryption of a stored token, which rejects one it can't decrypt. */
const readStoredToken = async (stored: string): Promise<string> => {
  if (!stored.startsWith('stored:')) throw new Error('cannot decrypt');
  return stored.slice('stored:'.length);
};

describe('Docket provider-agnostic security events handler', () => {
  it('returns 404 for unknown providers and deduplicates Google RISC deliveries by (provider_id, jti)', async () => {
    const unknownRes = await handleDocketSecurityEvent(
      'unknown',
      new Request(`https://api.clearthedocket.com${SECURITY_EVENTS_WEBHOOK_BASE_PATH}/unknown`, {
        method: 'POST',
        body: 'ignored',
      }),
      { GOOGLE_CLIENT_ID: CLIENT_ID },
      { readStoredToken },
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
      { verifier, store: mem.store, readStoredToken },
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
      { verifier, store: mem.store, readStoredToken },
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
      { verifier, store: mem.store, readStoredToken },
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
          { verifier, store: mem.store, readStoredToken },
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
          { verifier, store: mem.store, readStoredToken },
        )
      ).status,
    ).toBe(202);
    expect(mem.disabledState.get('google:google-sub-1')).toEqual({
      disabled: false,
      reason: null,
    });
  });

  it('processes a redelivery after an attempt that failed part way', async () => {
    const key = await createRsaKeyPair('docket-kid-3');
    const mem = makeMemoryStore();
    let failing = true;
    const store: DocketSecurityEventStore = {
      ...mem.store,
      revokeUserSessions: async (userId, now) => {
        if (failing) throw new Error('database unavailable');
        await mem.store.revokeUserSessions(userId, now);
      },
    };
    const jwt = await signSet(key, {
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      iat: 1_700_000_030,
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
    const deliver = () =>
      handleDocketSecurityEvent(
        'google',
        new Request(`https://api.clearthedocket.com${SECURITY_EVENTS_WEBHOOK_BASE_PATH}/google`, {
          method: 'POST',
          headers: { 'content-type': 'application/secevent+jwt' },
          body: jwt,
        }),
        { GOOGLE_CLIENT_ID: CLIENT_ID },
        { verifier: makeGoogleVerifier(key.publicJwk), store, readStoredToken },
      );

    await expect(deliver()).rejects.toThrow('database unavailable');
    failing = false;
    expect((await deliver()).status).toBe(202);
    expect(mem.revokedUsers).toEqual(['user-1']);
  });
});

describe('signInProviderOf', () => {
  it.each([
    [{ path: '/callback/:id', params: { id: 'google' } }, 'google'],
    [{ path: '/sign-in/social', body: { provider: 'google' } }, 'google'],
    [{ path: '/passkey/verify-authentication', body: {} }, null],
    [null, null],
  ])('names the provider behind %o', (context, provider) => {
    expect(signInProviderOf(context)).toBe(provider);
  });
});
