/**
 * Behavior tests for step-up re-authentication: passkey first, the person's ATProto server for an
 * account without one, and a clear message for anyone else.
 */
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { passkeys, profile, signInPasskey, confirm } = vi.hoisted(() => ({
  passkeys: vi.fn(),
  profile: vi.fn(),
  signInPasskey: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  api: { v1: { me: { passkeys: { $get: passkeys }, account: { profile: { $get: profile } } } } },
}));
vi.mock('@/lib/query', () => ({ unwrap: (call: () => Promise<unknown>) => call() }));
vi.mock('@/lib/auth-client', () => ({ signIn: { passkey: signInPasskey } }));
vi.mock('@/lib/atproto-confirm', () => ({ confirmWithAtproto: confirm }));

import { useReauth } from '../../../src/components/settings/use-reauth';

function reauth(): () => Promise<void> {
  return renderHook(() => useReauth()).result.current;
}

beforeEach(() => {
  vi.clearAllMocks();
  signInPasskey.mockResolvedValue({ error: null });
  confirm.mockResolvedValue(undefined);
});

describe('useReauth', () => {
  it('uses a passkey when the account has one', async () => {
    passkeys.mockResolvedValue({ items: [{ id: 'pk' }] });
    await reauth()();
    expect(signInPasskey).toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('confirms through the ATProto server when the account has a DID and no passkey', async () => {
    passkeys.mockResolvedValue({ items: [] });
    profile.mockResolvedValue({ did: 'did:plc:ada' });
    await reauth()();
    expect(confirm).toHaveBeenCalled();
    expect(signInPasskey).not.toHaveBeenCalled();
  });

  it('points anyone else to add a passkey', async () => {
    passkeys.mockResolvedValue({ items: [] });
    profile.mockResolvedValue({ did: null });
    await expect(reauth()()).rejects.toThrow(
      'Add a passkey under Settings → Security to confirm sensitive changes like this.',
    );
    expect(confirm).not.toHaveBeenCalled();
  });
});
