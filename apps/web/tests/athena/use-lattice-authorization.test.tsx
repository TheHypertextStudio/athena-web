import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeQueryWrapper, okResponse } from '../support/query';

const { authorizePost, requestLatticeFedCM } = vi.hoisted(() => ({
  authorizePost: vi.fn(),
  requestLatticeFedCM: vi.fn(),
}));

vi.mock('../../src/lib/api', () => ({
  api: { v1: { me: { athena: { lattice: { authorize: { $post: authorizePost } } } } } },
}));

vi.mock('../../src/components/authentication-interlock', () => ({
  useAuthenticationRecovery: () => (action: () => Promise<unknown>) => action(),
  useOptionalAuthenticationRecovery: () => (action: () => Promise<unknown>) => action(),
}));

vi.mock('../../src/app/(app)/settings/athena/lattice-fedcm', () => ({
  requestLatticeFedCM,
}));

import type { LatticeAuthorizationStart } from '../../src/app/(app)/settings/athena/lattice-fedcm';
import { useLatticeAuthorization } from '../../src/app/(app)/settings/athena/use-lattice-authorization';

const MINUTE = 60 * 1000;

/** One server-created attempt that expires ten minutes after `createdAt`. */
function attempt(name: string, createdAt: number): Record<string, unknown> {
  return {
    attemptId: name,
    expiresAt: new Date(createdAt + 10 * MINUTE).toISOString(),
    authorizationUrl: `https://auth.uselovelace.com/oauth/authorize?state=${name}`,
    fedcm: {},
  };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  authorizePost
    .mockReset()
    .mockResolvedValueOnce(okResponse(attempt('first', Date.now())))
    .mockImplementation(() => Promise.resolve(okResponse(attempt('second', Date.now()))));
  requestLatticeFedCM
    .mockReset()
    .mockImplementation((started: LatticeAuthorizationStart) =>
      Promise.resolve({ kind: 'fallback', authorizationUrl: started.authorizationUrl }),
    );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('useLatticeAuthorization', () => {
  it('renews the attempt, and the redirect it offered, before the server stops accepting it', async () => {
    const { result } = renderHook(() => useLatticeAuthorization(true), {
      wrapper: makeQueryWrapper().wrapper,
    });
    await waitFor(() => {
      expect(result.current.authorizationReady).toBe(true);
    });
    act(() => {
      result.current.startAuthorization();
    });
    expect(result.current.fallbackUrl).toContain('state=first');

    await act(() => vi.advanceTimersByTimeAsync(4 * MINUTE));
    expect(authorizePost).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(2 * MINUTE));
    expect(authorizePost).toHaveBeenCalledTimes(2);
    expect(result.current.fallbackUrl).toContain('state=second');
  });

  it('leaves a hidden page alone and renews as soon as it is shown again', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const { result } = renderHook(() => useLatticeAuthorization(true), {
      wrapper: makeQueryWrapper().wrapper,
    });
    await waitFor(() => {
      expect(result.current.authorizationReady).toBe(true);
    });

    await act(() => vi.advanceTimersByTimeAsync(30 * MINUTE));
    expect(authorizePost).toHaveBeenCalledTimes(1);

    visibility.mockReturnValue('visible');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => {
      expect(authorizePost).toHaveBeenCalledTimes(2);
    });
  });
});
