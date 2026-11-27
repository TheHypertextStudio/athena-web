import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env['AGENT_MAX_TURNS'] = '8';
process.env['ATHENA_ASYNC_RUNNER_ENABLED'] = 'false';
process.env['LINEAR_AGENT_ENABLED'] = 'false';

const SECRET = 'test-secret-at-least-32-characters-long';

interface StoredRow {
  identifier: string;
  value: string;
  expiresAt: Date;
}

function makeFakeContext() {
  const rows = new Map<string, StoredRow>();
  return {
    rows,
    context: {
      secret: SECRET,
      internalAdapter: {
        createVerificationValue: async (row: StoredRow) => {
          rows.set(row.identifier, row);
          return row;
        },
        findVerificationValue: async (id: string) => rows.get(id) ?? null,
        deleteVerificationByIdentifier: async (id: string) => {
          rows.delete(id);
        },
        updateVerificationByIdentifier: async (id: string, patch: { value: string }) => {
          const cur = rows.get(id);
          if (cur) rows.set(id, { ...cur, ...patch });
        },
      },
    },
  };
}

describe('signupChallenge EVP endpoints', () => {
  const noopMailer = { send: vi.fn(async () => undefined) };

  beforeEach(() => {
    noopMailer.send.mockClear();
  });

  it('issues a single-use nonce, verifies EVP token, and mints a passkey registration intent', async () => {
    const { signupChallenge } = await import('../../src/signup-challenge');
    const verifyEvp = vi.fn(async ({ expectedEmail }: { expectedEmail: string }) => ({
      ok: true as const,
      email: expectedEmail,
    }));
    const plugin = signupChallenge({ mailer: noopMailer, verifyEvp });
    const { context, rows } = makeFakeContext();

    const nonceRes = (await plugin.endpoints.signUpEvpNonce({
      context,
    } as never)) as { nonce: string };
    expect(nonceRes.nonce).toBeTruthy();
    expect(rows.has(`signup-evp-nonce:${nonceRes.nonce}`)).toBe(true);

    const verifyRes = (await plugin.endpoints.signUpVerifyEvp({
      context,
      body: {
        name: 'Ada Lovelace',
        email: 'Ada@gmail.com',
        token: 'evp.jwt.token',
        nonce: nonceRes.nonce,
      },
      headers: new Headers({ origin: 'http://localhost:3000' }),
    } as never)) as { status: boolean; intent: string };

    expect(verifyRes.status).toBe(true);
    expect(verifyRes.intent.startsWith('signup-intent:')).toBe(true);
    expect(verifyEvp).toHaveBeenCalledWith({
      token: 'evp.jwt.token',
      expectedEmail: 'ada@gmail.com',
      expectedNonce: nonceRes.nonce,
      expectedOrigin: 'http://localhost:3000',
    });
    // Nonce is single-use: replaying it fails.
    expect(rows.has(`signup-evp-nonce:${nonceRes.nonce}`)).toBe(false);
    await expect(
      plugin.endpoints.signUpVerifyEvp({
        context,
        body: {
          name: 'Ada Lovelace',
          email: 'ada@gmail.com',
          token: 'evp.jwt.token',
          nonce: nonceRes.nonce,
        },
        headers: new Headers(),
      } as never),
    ).rejects.toThrow(/expired/i);
    expect(noopMailer.send).not.toHaveBeenCalled();
  });

  it('rejects an invalid EVP token without minting an intent', async () => {
    const { signupChallenge } = await import('../../src/signup-challenge');
    const verifyEvp = vi.fn(async () => ({ ok: false as const, reason: 'Bad signature' }));
    const plugin = signupChallenge({ mailer: noopMailer, verifyEvp });
    const { context, rows } = makeFakeContext();

    const nonceRes = (await plugin.endpoints.signUpEvpNonce({
      context,
    } as never)) as { nonce: string };

    await expect(
      plugin.endpoints.signUpVerifyEvp({
        context,
        body: {
          name: 'Ada Lovelace',
          email: 'ada@gmail.com',
          token: 'bad.jwt.token',
          nonce: nonceRes.nonce,
        },
        headers: new Headers(),
      } as never),
    ).rejects.toThrow(/Automatic email verification failed/i);

    const intents = [...rows.keys()].filter((k) => k.startsWith('signup-intent:'));
    expect(intents).toHaveLength(0);
  });
});
