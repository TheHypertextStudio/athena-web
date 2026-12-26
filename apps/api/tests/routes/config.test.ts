import { beforeAll, describe, expect, it, vi } from 'vitest';

import { PublicConfigOut } from '@docket/identity-access/public-config-contract';

import type configRouter from '../../src/routes/config';
import { appWithSession } from '../support/routes-harness';

let config!: typeof configRouter;

beforeAll(async () => {
  config = (await import('../../src/routes/config')).default;
});

describe('GET /config', () => {
  it.each(['false', 'true', ''])(
    'returns a boolean for an unparsed OAuth flag %j',
    async (flag) => {
      vi.stubEnv('GOOGLE_OAUTH_PUBLIC', flag);
      vi.stubEnv('SKIP_ENV_VALIDATION', '1');
      vi.resetModules();
      try {
        const freshConfig = (await import('../../src/routes/config')).default;
        const response = await appWithSession(freshConfig, null).request('/');
        expect(response.status).toBe(200);
        expect(PublicConfigOut.parse(await response.json()).googleOAuthPublic).toBe(
          flag === 'true',
        );
      } finally {
        vi.unstubAllEnvs();
        vi.resetModules();
      }
    },
  );
  it('offers Bluesky sign-in only with a signing key and an https auth URL', async () => {
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = JSON.stringify({ ...privateKey.export({ format: 'jwk' }), kid: 'k', alg: 'ES256' });
    vi.stubEnv('SKIP_ENV_VALIDATION', '1');
    vi.stubEnv('ATPROTO_OAUTH_PRIVATE_JWK', jwk);
    vi.stubEnv('BETTER_AUTH_URL', 'https://app.example.test');
    vi.resetModules();
    try {
      const freshConfig = (await import('../../src/routes/config')).default;
      const response = await appWithSession(freshConfig, null).request('/');
      const body = PublicConfigOut.parse(await response.json());
      expect(body.oauthProviders).toEqual(['atproto']);
      // Bluesky is sign-in only: it funds no connector.
      expect(body.connectors).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('is public (no session) and returns a valid, env-derived PublicConfig', async () => {
    const app = appWithSession(config, null);
    const res = await app.request('/', { method: 'GET' });
    expect(res.status).toBe(200);

    const body = PublicConfigOut.parse(await res.json());
    // The test env configures no OAuth credentials, so nothing is offered — and crucially there is
    // no fabricated availability: the list reflects only real, configured providers.
    expect(body.appMode).toBe('test');
    expect(body.oauthProviders).toEqual([]);
    expect(body.appleAppClientId).toBeNull();
    expect(body.passkeyRpId).toBe('docket.localhost');
    expect(body.legacyPasskeyRpId).toBeNull();
    expect(body.googleServerClientId).toBeNull();
    expect(body.connectors).toEqual([]);
    expect(body.stripePublishableKey).toBeNull();
  });

  it('exposes the native Apple app id only when Apple sign-in is configured', async () => {
    const { resolveAppleAppClientId } = await import('../../src/routes/config');

    expect(
      resolveAppleAppClientId({ APPLE_APP_CLIENT_ID: 'studio.hypertext.docket' }, ['apple']),
    ).toBe('studio.hypertext.docket');
    expect(
      resolveAppleAppClientId({ APPLE_APP_CLIENT_ID: 'studio.hypertext.docket' }, []),
    ).toBeNull();
  });

  it('exposes a distinct configured legacy passkey RP and hides every inactive value', async () => {
    const { resolveLegacyPasskeyRpId } = await import('../../src/routes/config');

    expect(
      resolveLegacyPasskeyRpId({
        BETTER_AUTH_PASSKEY_RP_ID: 'clearthedocket.com',
        BETTER_AUTH_PASSKEY_LEGACY_RP_ID: 'docket.hypertext.studio',
      }),
    ).toBe('docket.hypertext.studio');
    expect(
      resolveLegacyPasskeyRpId({
        BETTER_AUTH_PASSKEY_RP_ID: 'clearthedocket.com',
        BETTER_AUTH_PASSKEY_LEGACY_RP_ID: 'clearthedocket.com',
      }),
    ).toBeNull();
    expect(
      resolveLegacyPasskeyRpId({
        BETTER_AUTH_PASSKEY_RP_ID: 'clearthedocket.com',
      }),
    ).toBeNull();
  });

  it('exposes the Google server client ID when native Google sign-in is offerable', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'native-client.apps.googleusercontent.com');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'configured-secret');
    vi.resetModules();
    try {
      const freshConfig = (await import('../../src/routes/config')).default;
      const app = appWithSession(freshConfig, null);
      const res = await app.request('/', { method: 'GET' });
      const body = PublicConfigOut.parse(await res.json());

      expect(body.googleServerClientId).toBe('native-client.apps.googleusercontent.com');
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('withholds the Google server client ID behind the production-public gate', async () => {
    const { resolveGoogleServerClientId } = await import('../../src/routes/config');

    expect(
      resolveGoogleServerClientId(
        {
          APP_MODE: 'production',
          GOOGLE_CLIENT_ID: 'native-client.apps.googleusercontent.com',
          GOOGLE_OAUTH_PUBLIC: false,
        },
        ['google'],
      ),
    ).toBeNull();
  });

  it('returns the browser-safe Stripe key from runtime API configuration', async () => {
    vi.stubEnv('STRIPE_PUBLISHABLE_KEY', 'pk_test_runtime');
    vi.resetModules();
    try {
      const freshConfig = (await import('../../src/routes/config')).default;
      const app = appWithSession(freshConfig, null);
      const res = await app.request('/', { method: 'GET' });
      const body = PublicConfigOut.parse(await res.json());
      expect(body.stripePublishableKey).toBe('pk_test_runtime');
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('advertises Microsoft sign-in only when both client ID and secret are configured', async () => {
    vi.stubEnv('MICROSOFT_CLIENT_ID', 'ms-client-id');
    vi.stubEnv('MICROSOFT_CLIENT_SECRET', 'ms-client-secret');
    vi.resetModules();
    try {
      const freshConfig = (await import('../../src/routes/config')).default;
      const res = await appWithSession(freshConfig, null).request('/');
      const body = PublicConfigOut.parse(await res.json());
      expect(body.oauthProviders).toEqual(['microsoft']);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe('withheld connectors', () => {
  /** The connectors the config route offers when Google is configured. */
  async function offeredWith(withheld: string): Promise<readonly string[]> {
    vi.stubEnv('SKIP_ENV_VALIDATION', '1');
    vi.stubEnv('GOOGLE_CLIENT_ID', 'google-client');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'google-secret');
    vi.stubEnv('CONNECTORS_WITHHELD', withheld);
    vi.resetModules();
    try {
      const freshConfig = (await import('../../src/routes/config')).default;
      const response = await appWithSession(freshConfig, null).request('/');
      return PublicConfigOut.parse(await response.json()).connectors;
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  }

  it('leaves the withheld ids out and keeps the rest of the Google grant', async () => {
    expect(await offeredWith('')).toEqual(['gmail', 'gtasks', 'calendar', 'drive']);
    expect(await offeredWith('gmail,drive')).toEqual(['gtasks', 'calendar']);
  });

  it('refuses to start on an id the catalog does not have', async () => {
    await expect(offeredWith('gmial')).rejects.toThrow('unknown connector: gmial');
  });

  it('offers only Calendar and Tasks with the production setting', async () => {
    const { productionVars } = await import('../../cloudflare.config');
    expect(await offeredWith(productionVars.CONNECTORS_WITHHELD)).toEqual(['gtasks', 'calendar']);
  });
});
