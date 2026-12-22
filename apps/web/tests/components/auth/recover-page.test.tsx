/** Account recovery returns the person to the page that sent them to sign in. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { addPasskey, authFetch, push, verifyBackupCode } = vi.hoisted(() => ({
  addPasskey: vi.fn(),
  authFetch: vi.fn(),
  push: vi.fn(),
  verifyBackupCode: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

vi.mock('../../../src/lib/auth-client', () => ({
  authClient: { $fetch: authFetch },
  passkey: { addPasskey },
  twoFactor: { verifyBackupCode },
}));

vi.mock('../../../src/app/(auth)/_lib/webauthn', () => ({ isWebAuthnSupported: () => true }));

import RecoverPage from '../../../src/app/(auth)/recover/page';

/** Recover with a code, stopping at the offer to add a new passkey. */
async function recover(): Promise<HTMLElement> {
  render(<RecoverPage />);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } });
  fireEvent.change(screen.getByLabelText('Recovery code'), { target: { value: 'abcde12345' } });
  fireEvent.click(screen.getByRole('button', { name: 'Recover account' }));
  return screen.findByRole('button', { name: 'Add a new passkey' });
}

beforeEach(() => {
  push.mockReset();
  authFetch.mockResolvedValue({ data: {} });
  verifyBackupCode.mockResolvedValue({ error: null });
  addPasskey.mockResolvedValue({ error: null });
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('RecoverPage', () => {
  it('returns to the invitation, with or without a new passkey', async () => {
    window.history.replaceState(null, '', '/recover?callbackURL=%2Finvitations%2Ftok-abc');

    const add = await recover();
    expect(screen.getByRole('link', { name: 'Skip for now' })).toHaveAttribute(
      'href',
      '/invitations/tok-abc',
    );
    fireEvent.click(add);

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/invitations/tok-abc');
    });
  });

  it.each(['', '?callbackURL=%2F%2Fevil.example'])('opens Today for "%s"', async (search) => {
    window.history.replaceState(null, '', `/recover${search}`);

    fireEvent.click(await recover());

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/today');
    });
  });
});
