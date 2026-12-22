import { describe, expect, it, vi } from 'vitest';

import {
  requestLatticeFedCM,
  supportsActiveFedCMMode,
  type LatticeAuthorizationStart,
} from '../../src/app/(app)/settings/athena/lattice-fedcm';

const STARTED: LatticeAuthorizationStart = {
  attemptId: 'attempt_1',
  expiresAt: '2026-09-01T21:00:00.000Z',
  authorizationUrl: 'https://auth.uselovelace.com/oauth/authorize?state=signed',
  fedcm: {
    configUrl: 'https://auth.uselovelace.com/web-identity/config/v1.json',
    clientId: 'client_docket',
    params: {
      purpose: 'oauth_authorization',
      redirect_uri: 'https://api.docket.test/internal/integrations/lattice/callback',
      resource: 'https://lattice.test',
      scope: 'openid offline_access lattice:compute:inference lattice:compute:catalog:read',
      state: 'signed',
      code_challenge: 'challenge',
      code_challenge_method: 'S256',
    },
  },
};

describe('requestLatticeFedCM', () => {
  it('detects active mode only when the browser consumes the mode member', () => {
    const supportedGet = vi.fn((options: { identity: { mode?: unknown } }) => {
      void options.identity.mode;
      return Promise.reject(new TypeError('probe'));
    });
    const unsupportedGet = vi.fn(() => Promise.reject(new TypeError('probe')));

    expect(supportsActiveFedCMMode({ get: supportedGet })).toBe(true);
    expect(supportsActiveFedCMMode({ get: unsupportedGet })).toBe(false);
  });

  it('selects redirect without calling credentials when FedCM is absent', async () => {
    const get = vi.fn();

    await expect(
      requestLatticeFedCM(STARTED, { navigator: { credentials: { get } } }),
    ).resolves.toEqual({
      kind: 'redirect',
      authorizationUrl: STARTED.authorizationUrl,
    });
    expect(get).not.toHaveBeenCalled();
  });

  it('requests the OAuth code through an active native FedCM ceremony', async () => {
    const get = vi.fn().mockResolvedValue({ token: 'code_from_lovelace' });

    await expect(
      requestLatticeFedCM(STARTED, {
        IdentityCredential: {},
        activeFedCMModeSupported: true,
        navigator: { credentials: { get } },
      }),
    ).resolves.toEqual({ kind: 'code', authorizationCode: 'code_from_lovelace' });
    expect(get).toHaveBeenCalledWith({
      signal: expect.any(AbortSignal),
      identity: {
        mode: 'active',
        providers: [
          {
            configURL: STARTED.fedcm.configUrl,
            clientId: STARTED.fedcm.clientId,
            params: STARTED.fedcm.params,
          },
        ],
      },
    });
  });

  it('selects redirect when FedCM exists but active mode is unavailable', async () => {
    const get = vi.fn();

    await expect(
      requestLatticeFedCM(STARTED, {
        IdentityCredential: {},
        activeFedCMModeSupported: false,
        navigator: { credentials: { get } },
      }),
    ).resolves.toEqual({
      kind: 'redirect',
      authorizationUrl: STARTED.authorizationUrl,
    });
    expect(get).not.toHaveBeenCalled();
  });

  it('offers an explicit redirect after an invoked dialog is dismissed', async () => {
    const get = vi.fn().mockRejectedValue(new DOMException('Dismissed', 'AbortError'));

    await expect(
      requestLatticeFedCM(STARTED, {
        IdentityCredential: {},
        activeFedCMModeSupported: true,
        navigator: { credentials: { get } },
      }),
    ).resolves.toEqual({
      kind: 'fallback',
      authorizationUrl: STARTED.authorizationUrl,
    });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('continues on the redirect when Lovelace answers the dialog with an error', async () => {
    const refusal = Object.assign(new Error('Error retrieving a token.'), {
      name: 'IdentityCredentialError',
      error: 'temporarily_unavailable',
    });

    await expect(
      requestLatticeFedCM(STARTED, {
        IdentityCredential: {},
        activeFedCMModeSupported: true,
        navigator: { credentials: { get: vi.fn().mockRejectedValue(refusal) } },
      }),
    ).resolves.toEqual({
      kind: 'redirect',
      authorizationUrl: STARTED.authorizationUrl,
    });
  });

  it('offers the same explicit fallback when no OAuth code is returned', async () => {
    const get = vi.fn().mockResolvedValue({ token: '' });

    await expect(
      requestLatticeFedCM(STARTED, {
        IdentityCredential: {},
        activeFedCMModeSupported: true,
        navigator: { credentials: { get } },
      }),
    ).resolves.toEqual({
      kind: 'fallback',
      authorizationUrl: STARTED.authorizationUrl,
    });
  });

  it('closes a stalled native ceremony and offers the redirect', async () => {
    vi.useFakeTimers();
    try {
      const get = vi.fn().mockImplementation(() => new Promise(() => undefined));
      const result = requestLatticeFedCM(STARTED, {
        IdentityCredential: {},
        activeFedCMModeSupported: true,
        navigator: { credentials: { get } },
      });

      await vi.advanceTimersByTimeAsync(45_000);

      await expect(result).resolves.toEqual({
        kind: 'fallback',
        authorizationUrl: STARTED.authorizationUrl,
      });
      expect(get.mock.calls[0]?.[0].signal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
