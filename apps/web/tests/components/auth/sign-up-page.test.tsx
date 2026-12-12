import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { addPasskey, authFetch, push, signInPasskey, useSession } = vi.hoisted(() => ({
  addPasskey: vi.fn(),
  authFetch: vi.fn(),
  push: vi.fn(),
  signInPasskey: vi.fn(),
  useSession: vi.fn((): { data: { user: { id: string } } | null; isPending: boolean } => ({
    data: null,
    isPending: false,
  })),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}));

vi.mock('../../../src/lib/auth-client', () => ({
  authClient: {
    $fetch: authFetch,
    useSession,
  },
  passkey: { addPasskey },
  signIn: { passkey: signInPasskey },
}));

vi.mock('../../../src/app/(auth)/_lib/webauthn', () => ({
  isWebAuthnSupported: () => true,
}));

import { SignUpClient } from '../../../src/app/(auth)/sign-up/sign-up-client';

function submitEmailStep(): void {
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ada Lovelace' } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue with email' }));
}

beforeEach(() => {
  addPasskey.mockReset();
  authFetch.mockReset();
  push.mockReset();
  signInPasskey.mockReset();
  useSession.mockReset();
  useSession.mockReturnValue({ data: null, isPending: false });
});

afterEach(() => {
  cleanup();
});

describe('SignUpClient', () => {
  it('redirects an already-authenticated browser away from the account-creation form', async () => {
    useSession.mockReturnValue({ data: { user: { id: 'user_1' } }, isPending: false });

    render(<SignUpClient />);

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/today');
    });
    expect(authFetch).not.toHaveBeenCalled();
  });

  it('verifies the email via fallback code, then registers a passkey and enters onboarding', async () => {
    authFetch.mockImplementation((path: string) => {
      if (path === '/sign-up/evp-nonce') return Promise.resolve({ data: { nonce: 'n_1' } });
      if (path === '/sign-up/request-code') return Promise.resolve({ data: { status: true } });
      if (path === '/sign-up/verify-code')
        return Promise.resolve({ data: { intent: 'signup-intent:tok' } });
      return Promise.resolve({});
    });
    addPasskey.mockResolvedValue({ error: null });
    signInPasskey.mockResolvedValue({ error: null });

    render(<SignUpClient />);

    submitEmailStep();

    const codeInput = await screen.findByLabelText('Verification code');
    fireEvent.change(codeInput, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));

    const createPasskeyButton = await screen.findByRole('button', { name: 'Create passkey' });
    fireEvent.click(createPasskeyButton);

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/onboarding?stepOffset=3');
    });

    expect(authFetch).toHaveBeenCalledWith('/sign-up/request-code', expect.anything());
    expect(authFetch).toHaveBeenCalledWith('/sign-up/verify-code', expect.anything());
    expect(addPasskey).toHaveBeenCalledWith({
      name: 'ada@example.com',
      context: 'signup-intent:tok',
    });
    expect(signInPasskey).toHaveBeenCalledTimes(1);
  });

  /** Route the auth calls an ATProto sign-up makes; `signUp` answers `/atproto/sign-up`. */
  function atprotoServer(signUp: () => Promise<unknown>): void {
    authFetch.mockImplementation((path: string) => {
      if (path === '/atproto/pending')
        return Promise.resolve({
          data: { handle: 'ada.bsky.social', displayName: 'Ada L', emailHint: 'ada@pds.test' },
        });
      if (path === '/sign-up/evp-nonce') return Promise.resolve({ data: { nonce: 'n_1' } });
      if (path === '/sign-up/request-code') return Promise.resolve({ data: { status: true } });
      if (path === '/sign-up/verify-code')
        return Promise.resolve({ data: { intent: 'signup-intent:tok' } });
      if (path === '/atproto/sign-up') return signUp();
      return Promise.resolve({});
    });
  }

  /** Go from the prefilled form to a submitted code. */
  async function verifyAtprotoEmail(): Promise<void> {
    await waitFor(() => {
      expect(screen.getByLabelText('Name')).toHaveValue('Ada L');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue with email' }));
    const codeInput = await screen.findByLabelText('Verification code');
    fireEvent.change(codeInput, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
  }

  it('creates an ATProto account once the email is verified, with no passkey step', async () => {
    window.history.replaceState(null, '', '/sign-up?with=atproto');
    atprotoServer(() => Promise.resolve({ data: { handle: 'ada.bsky.social' } }));
    try {
      render(<SignUpClient />);
      await waitFor(() => {
        expect(screen.getByLabelText('Name')).toHaveValue('Ada L');
      });
      // The reported email is only a suggestion: it still goes through code verification.
      expect(screen.getByLabelText('Email')).toHaveValue('ada@pds.test');
      expect(screen.getByText(/sign in as @ada\.bsky\.social/)).toBeInTheDocument();
      await verifyAtprotoEmail();

      await waitFor(() => {
        expect(push).toHaveBeenCalledWith('/onboarding?stepOffset=2');
      });
      expect(authFetch).toHaveBeenCalledWith('/atproto/sign-up', {
        method: 'POST',
        body: { name: 'Ada L', proof: 'signup-intent:tok' },
      });
      expect(addPasskey).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, '', '/sign-up');
    }
  });

  it('sends a person whose email already has an account to sign in there', async () => {
    window.history.replaceState(null, '', '/sign-up?with=atproto');
    atprotoServer(() => Promise.resolve({ error: { status: 409, code: 'ATPROTO_EMAIL_IN_USE' } }));
    try {
      render(<SignUpClient />);
      await verifyAtprotoEmail();

      expect(
        await screen.findByText(/This email already has a Docket account/),
      ).toBeInTheDocument();
      expect(screen.getAllByRole('link', { name: 'Sign in' })[0]).toHaveAttribute(
        'href',
        '/sign-in?callbackURL=%2Fsettings%2Fprofile',
      );
      expect(push).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, '', '/sign-up');
    }
  });

  it('starts over at the ATProto step when the parked identity expired', async () => {
    window.history.replaceState(null, '', '/sign-up?with=atproto');
    atprotoServer(() =>
      Promise.resolve({ error: { status: 404, code: 'ATPROTO_PENDING_NOT_FOUND' } }),
    );
    try {
      render(<SignUpClient />);
      await verifyAtprotoEmail();

      expect(await screen.findByRole('link', { name: 'Sign in with ATProto' })).toHaveAttribute(
        'href',
        '/sign-in/atproto',
      );
    } finally {
      window.history.replaceState(null, '', '/sign-up');
    }
  });

  it('skips the 6-digit code step when Chrome EVP provides a verified token', async () => {
    authFetch.mockImplementation((path: string) => {
      if (path === '/sign-up/evp-nonce') return Promise.resolve({ data: { nonce: 'evp_nonce_1' } });
      if (path === '/sign-up/verify-evp')
        return Promise.resolve({ data: { status: true, intent: 'signup-intent:evp' } });
      return Promise.resolve({});
    });
    addPasskey.mockResolvedValue({ error: null });
    signInPasskey.mockResolvedValue({ error: null });

    const { container } = render(<SignUpClient />);

    await waitFor(() => {
      expect(container.querySelector('input[name="evpNonce"]')).not.toBeNull();
    });

    const evpInput = container.querySelector<HTMLInputElement>('input[name="evpToken"]');
    if (!evpInput) throw new Error('Expected evpToken input');
    evpInput.value = 'evp-sd-jwt~kb-jwt';

    submitEmailStep();

    const createPasskeyButton = await screen.findByRole('button', { name: 'Create passkey' });
    expect(screen.queryByLabelText('Verification code')).toBeNull();
    fireEvent.click(createPasskeyButton);

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/onboarding?stepOffset=2');
    });
    expect(authFetch).not.toHaveBeenCalledWith('/sign-up/request-code', expect.anything());
  });

  it('does not race the ceremony->onboarding push when useSession reports the just-minted session', async () => {
    authFetch.mockImplementation((path: string) => {
      if (path === '/sign-up/evp-nonce') return Promise.resolve({ data: { nonce: 'n_1' } });
      if (path === '/sign-up/request-code') return Promise.resolve({ data: { status: true } });
      if (path === '/sign-up/verify-code')
        return Promise.resolve({ data: { intent: 'signup-intent:tok' } });
      return Promise.resolve({});
    });
    addPasskey.mockResolvedValue({ error: null });
    signInPasskey.mockResolvedValue({ error: null });

    const { rerender } = render(<SignUpClient />);
    submitEmailStep();

    const codeInput = await screen.findByLabelText('Verification code');
    fireEvent.change(codeInput, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));

    const createPasskeyButton = await screen.findByRole('button', { name: 'Create passkey' });
    fireEvent.click(createPasskeyButton);

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/onboarding?stepOffset=3');
    });
    push.mockClear();

    useSession.mockReturnValue({ data: { user: { id: 'user_1' } }, isPending: false });
    rerender(<SignUpClient />);

    expect(push).not.toHaveBeenCalled();
  });

  it('does not claim an email was sent when the request-code endpoint fails', async () => {
    authFetch.mockImplementation((path: string) => {
      if (path === '/sign-up/evp-nonce') return Promise.resolve({ error: { status: 500 } });
      return Promise.resolve({ error: { status: 508, message: 'Infinite loop detected' } });
    });

    render(<SignUpClient />);
    submitEmailStep();

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe(
        'We could not send your verification code. Please try again in a few moments.',
      );
    });
    expect(screen.queryByLabelText('Verification code')).toBeNull();
    expect(addPasskey).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('keeps the user on the email step when request-code is rate-limited', async () => {
    authFetch.mockImplementation((path: string) => {
      if (path === '/sign-up/evp-nonce') return Promise.resolve({ error: { status: 429 } });
      return Promise.resolve({ error: { status: 429, message: 'Too many requests' } });
    });

    render(<SignUpClient />);
    submitEmailStep();

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe(
        'Too many attempts. Please wait a minute and try again.',
      );
    });
    expect(screen.queryByLabelText('Verification code')).toBeNull();
  });

  it('surfaces safe bad-code copy and stays on the code verification step', async () => {
    authFetch.mockImplementation((path: string) => {
      if (path === '/sign-up/evp-nonce') return Promise.resolve({ data: { nonce: 'n_1' } });
      if (path === '/sign-up/request-code') return Promise.resolve({ data: { status: true } });
      if (path === '/sign-up/verify-code')
        return Promise.resolve({ error: { status: 400, message: 'That code is incorrect.' } });
      return Promise.resolve({});
    });

    render(<SignUpClient />);
    submitEmailStep();

    const codeInput = await screen.findByLabelText('Verification code');
    fireEvent.change(codeInput, { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('That code is invalid or has expired.');
    });
    expect(addPasskey).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
});
