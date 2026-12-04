import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

process.env['AGENT_MAX_TURNS'] = '8';
process.env['ATHENA_ASYNC_RUNNER_ENABLED'] = 'false';
process.env['LINEAR_AGENT_ENABLED'] = 'false';

function b64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function signEs256Jwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKeyPem: string,
): string {
  const input = `${b64urlJson(header)}.${b64urlJson(payload)}`;
  const sig = sign('sha256', Buffer.from(input, 'utf8'), {
    key: privateKeyPem,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  return `${input}.${sig}`;
}

interface StoredVerification {
  identifier: string;
  value: string;
  expiresAt: Date;
}

function makeMemoryCtx(secret = 'test-secret') {
  const store = new Map<string, StoredVerification>();
  return {
    store,
    context: {
      secret,
      baseURL: 'https://docket.app/api/auth',
      internalAdapter: {
        findVerificationValue: async (id: string) => store.get(id) ?? null,
        deleteVerificationByIdentifier: async (id: string) => {
          store.delete(id);
        },
        createVerificationValue: async (row: StoredVerification) => {
          store.set(row.identifier, row);
          return row;
        },
        updateVerificationByIdentifier: async (id: string, data: Partial<StoredVerification>) => {
          const existing = store.get(id);
          if (existing) store.set(id, { ...existing, ...data });
        },
      },
    },
  };
}

interface VerifyEvpInput {
  expectedEmail: string;
}

describe('Chrome Email Verification Protocol (EVP)', () => {
  const noopMailer = { send: vi.fn(async () => undefined) };

  it('verifies a valid ES256 SD-JWT+KB token against .well-known JWKS', async () => {
    const { verifyEvpToken } = await import('../../src/evp');
    const issuerKeys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const holderKeys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const issuerJwk = {
      ...(issuerKeys.publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
      kid: 'issuer-1',
    };
    const holderJwk = holderKeys.publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
    const issuerPriv = issuerKeys.privateKey.export({ format: 'pem', type: 'pkcs8' });
    const holderPriv = holderKeys.privateKey.export({ format: 'pem', type: 'pkcs8' });

    const issuerJwt = signEs256Jwt(
      { alg: 'ES256', typ: 'sd+jwt', kid: 'issuer-1' },
      { iss: 'example.com', email: 'Ada@Example.com', cnf: { jwk: holderJwk } },
      issuerPriv,
    );
    const prefix = `${issuerJwt}~`;
    const sdHash = createHash('sha256').update(prefix).digest('base64url');
    const kbJwt = signEs256Jwt(
      { alg: 'ES256', typ: 'kb+jwt' },
      {
        nonce: 'nonce-123',
        aud: 'https://docket.app',
        iat: Math.floor(Date.now() / 1000),
        sd_hash: sdHash,
      },
      holderPriv,
    );

    const fetchImpl: typeof fetch = vi.fn(async (url) => {
      const target = String(url);
      if (target === 'https://example.com/.well-known/email-verification') {
        return new Response(
          JSON.stringify({ jwks_uri: 'https://example.com/.well-known/jwks.json' }),
          { status: 200 },
        );
      }
      if (target === 'https://example.com/.well-known/jwks.json') {
        return new Response(JSON.stringify({ keys: [issuerJwk] }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    });

    const ok = await verifyEvpToken({
      token: `${prefix}${kbJwt}`,
      expectedEmail: 'ada@example.com',
      expectedNonce: 'nonce-123',
      expectedOrigin: 'https://docket.app',
      fetchImpl,
    });
    expect(ok).toEqual({ ok: true, email: 'ada@example.com' });

    const wrongNonce = await verifyEvpToken({
      token: `${prefix}${kbJwt}`,
      expectedEmail: 'ada@example.com',
      expectedNonce: 'wrong',
      expectedOrigin: 'https://docket.app',
      fetchImpl,
    });
    expect(wrongNonce).toEqual({ ok: false, reason: 'nonce_mismatch' });
  });

  it('mints a single-use nonce and exchanges a valid EVP token for a registration intent', async () => {
    const { signupChallenge } = await import('../../src/signup-challenge');
    const { INTENT_IDENTIFIER_PREFIX } = await import('../../src/signup-intent');
    const mem = makeMemoryCtx();
    const verifyEvp = vi.fn(async ({ expectedEmail }: VerifyEvpInput) => ({
      ok: true as const,
      email: expectedEmail,
    }));

    const plugin = signupChallenge({ mailer: noopMailer, verifyEvp });
    const endpoints = plugin.endpoints as Record<
      string,
      (
        ctx: Record<string, unknown>,
      ) => Promise<{ nonce?: string; status?: boolean; intent?: string }>
    >;

    const nonceRes = await endpoints['signUpEvpNonce']?.({
      context: mem.context,
    });
    expect(nonceRes?.nonce).toBeTypeOf('string');
    const nonce = nonceRes?.nonce ?? '';

    const verified = await endpoints['signUpVerifyEvp']?.({
      body: {
        name: 'Ada Lovelace',
        email: 'Ada@Example.com',
        token: 'sd.jwt~kb.jwt',
        nonce,
      },
      context: mem.context,
      json: (v: unknown) => v,
    });
    expect(verified?.status).toBe(true);
    expect(verified?.intent?.startsWith(INTENT_IDENTIFIER_PREFIX)).toBe(true);
    expect(verifyEvp).toHaveBeenCalledTimes(1);

    // Replaying the same nonce fails because single-use deletion removed it.
    await expect(
      endpoints['signUpVerifyEvp']?.({
        body: {
          name: 'Ada Lovelace',
          email: 'Ada@Example.com',
          token: 'sd.jwt~kb.jwt',
          nonce,
        },
        context: mem.context,
        json: (v: unknown) => v,
      }),
    ).rejects.toMatchObject({ status: 'BAD_REQUEST' });
  });

  it('rejects EVP verification when the verifier returns failure', async () => {
    const { signupChallenge } = await import('../../src/signup-challenge');
    const mem = makeMemoryCtx();
    const verifyEvp = vi.fn(async () => ({ ok: false as const, reason: 'email_mismatch' }));
    const plugin = signupChallenge({ mailer: noopMailer, verifyEvp });
    const endpoints = plugin.endpoints as Record<
      string,
      (ctx: Record<string, unknown>) => Promise<{ nonce?: string }>
    >;

    const nonceRes = await endpoints['signUpEvpNonce']?.({ context: mem.context });
    const nonce = nonceRes?.nonce ?? '';

    await expect(
      endpoints['signUpVerifyEvp']?.({
        body: {
          name: 'Ada Lovelace',
          email: 'ada@example.com',
          token: 'bad~token',
          nonce,
        },
        context: mem.context,
        json: (v: unknown) => v,
      }),
    ).rejects.toMatchObject({ status: 'BAD_REQUEST' });
  });
});
