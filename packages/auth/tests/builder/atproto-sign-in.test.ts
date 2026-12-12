/**
 * ATProto (Bluesky) sign-in gating: the plugin mounts only with a signing key and an `https` auth
 * URL, and then describes Docket on the consent screen from the product origin.
 */
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';

process.env['AGENT_MAX_TURNS'] = '8';
process.env['ATHENA_ASYNC_RUNNER_ENABLED'] = 'false';
process.env['LINEAR_AGENT_ENABLED'] = 'false';

const MAILER_DEPS = { mailer: { send: async () => undefined } } as const;

/** A real one-line P-256 private JWK, shaped like `scripts/generate-atproto-oauth-key.mjs` output. */
function privateJwk(): string {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return JSON.stringify({
    ...privateKey.export({ format: 'jwk' }),
    kid: 'atproto-test',
    alg: 'ES256',
  });
}

const httpsEnv = {
  BETTER_AUTH_SECRET: 'test-secret-at-least-32-characters-long',
  BETTER_AUTH_URL: 'https://app.example.test',
  BETTER_AUTH_PASSKEY_RP_ID: 'app.example.test',
  BETTER_AUTH_PASSKEY_RP_NAME: 'Docket',
} as const;

describe('atprotoSignInConfigured', () => {
  it('needs both a real key and an https auth URL', async () => {
    const { atprotoSignInConfigured } = await import('../../src/index');
    const key = privateJwk();
    expect(atprotoSignInConfigured({ ...httpsEnv, ATPROTO_OAUTH_PRIVATE_JWK: key })).toBe(true);
    expect(atprotoSignInConfigured(httpsEnv)).toBe(false);
    expect(
      atprotoSignInConfigured({
        ...httpsEnv,
        BETTER_AUTH_URL: 'http://localhost:3000',
        ATPROTO_OAUTH_PRIVATE_JWK: key,
      }),
    ).toBe(false);
  });
});

describe('buildAuthOptions with ATProto', () => {
  it('leaves the plugin out when unconfigured', async () => {
    const { buildAuthOptions } = await import('../../src/index');
    const ids = (buildAuthOptions(httpsEnv, MAILER_DEPS).plugins ?? []).map((p) => p.id);
    expect(ids).not.toContain('atproto-auth');
  });

  it('mounts the plugin and serves client metadata from the product origin', async () => {
    const { buildAuthOptions } = await import('../../src/index');
    const { configuredAtprotoPlugin } = await import('../../src/atproto-sign-in');
    const env = {
      ...httpsEnv,
      ATPROTO_OAUTH_PRIVATE_JWK: privateJwk(),
      OIDC_LOGIN_PAGE_URL: 'https://docket.example.test/sign-in',
    };
    const ids = (buildAuthOptions(env, MAILER_DEPS).plugins ?? []).map((p) => p.id);
    expect(ids).toContain('atproto-auth');

    const [plugin] = configuredAtprotoPlugin(env);
    const endpoint = plugin?.endpoints?.['atprotoClientMetadata'] as
      ((ctx: Record<string, never>) => Promise<Record<string, unknown>>) | undefined;
    const metadata = await endpoint?.({});
    expect(metadata).toMatchObject({
      client_id: 'https://app.example.test/api/auth/atproto/client-metadata.json',
      client_name: 'Docket',
      client_uri: 'https://docket.example.test',
      logo_uri: 'https://docket.example.test/icons/icon-512.png',
      tos_uri: 'https://docket.example.test/terms',
      policy_uri: 'https://docket.example.test/privacy',
      redirect_uris: ['https://app.example.test/api/auth/atproto/callback'],
    });
  });
});

describe('verifyAtprotoSignUp', () => {
  const ADDRESS = 'ada@docket.test';

  /** A context whose verification storage holds the given rows. */
  function ctxWith(rows: Record<string, { value: string; expiresAt: Date }>) {
    const store = new Map(Object.entries(rows));
    return {
      store,
      ctx: {
        context: {
          internalAdapter: {
            findVerificationValue: async (id: string) => store.get(id) ?? null,
            deleteVerificationByIdentifier: async (id: string) => {
              store.delete(id);
            },
          },
        },
      } as never,
    };
  }

  it('accepts a verified intent once, keeping the name the person typed', async () => {
    const { verifyAtprotoSignUp } = await import('../../src/atproto-sign-in');
    const { ctx, store } = ctxWith({
      'signup-intent:ok': {
        value: JSON.stringify({ name: 'Old', email: ADDRESS }),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    expect(await verifyAtprotoSignUp(ctx, { name: 'Ada', proof: 'signup-intent:ok' })).toEqual({
      name: 'Ada',
      email: ADDRESS,
    });
    expect(store.size).toBe(0);
    expect(await verifyAtprotoSignUp(ctx, { name: 'Ada', proof: 'signup-intent:ok' })).toBeNull();
  });

  it('refuses expired intents and any other kind of verification row', async () => {
    const { verifyAtprotoSignUp } = await import('../../src/atproto-sign-in');
    const { ctx, store } = ctxWith({
      'signup-intent:old': {
        value: JSON.stringify({ name: 'Ada', email: ADDRESS }),
        expiresAt: new Date(Date.now() - 1000),
      },
      [`signup-code:${ADDRESS}`]: { value: '{}', expiresAt: new Date(Date.now() + 60_000) },
    });
    expect(await verifyAtprotoSignUp(ctx, { name: 'A', proof: 'signup-intent:old' })).toBeNull();
    expect(store.has('signup-intent:old')).toBe(false);
    expect(
      await verifyAtprotoSignUp(ctx, { name: 'A', proof: `signup-code:${ADDRESS}` }),
    ).toBeNull();
    expect(store.has(`signup-code:${ADDRESS}`)).toBe(true);
  });
});
