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

import { introduction } from '../../support/invitation';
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
      if (path === '/sign-up/email-proof/challenge')
        return Promise.resolve({ data: { nonce: 'n_1' } });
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

  it('keeps an invitation through sign-up and into setup', async () => {
    authFetch.mockImplementation((path: string) => {
      if (path === '/sign-up/request-code') return Promise.resolve({ data: { status: true } });
      if (path === '/sign-up/verify-code')
        return Promise.resolve({ data: { intent: 'signup-intent:tok' } });
      return Promise.resolve({ data: { nonce: 'n_1' } });
    });
    addPasskey.mockResolvedValue({ error: null });
    signInPasskey.mockResolvedValue({ error: null });

    render(<SignUpClient returnPath="/invitations/tok-abc" />);
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/sign-in?callbackURL=%2Finvitations%2Ftok-abc',
    );
    submitEmailStep();
    fireEvent.change(await screen.findByLabelText('Verification code'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create passkey' }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith(
        '/onboarding?stepOffset=3&callbackURL=%2Finvitations%2Ftok-abc',
      );
    });
  });

  it('names the workspace being joined and who invited you', () => {
    render(<SignUpClient returnPath="/invitations/tok-abc" invitation={introduction()} />);

    expect(screen.getByRole('heading', { name: 'Join Acme Corp' })).toBeInTheDocument();
    expect(screen.getByText(/^Maya Chen invited you\./)).toBeInTheDocument();
  });

  it('joins nothing when the invitation is closed', () => {
    render(
      <SignUpClient
        returnPath="/invitations/tok-abc"
        invitation={introduction({ status: 'expired' })}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Create your account' })).toBeInTheDocument();
    expect(screen.queryByText(/accept your invitation/)).not.toBeInTheDocument();
  });

  it('skips the 6-digit code step when Chrome EVP provides a verified token', async () => {
    authFetch.mockImplementation((path: string) => {
      if (path === '/sign-up/email-proof/challenge')
        return Promise.resolve({ data: { nonce: 'evp_nonce_1' } });
      if (path === '/sign-up/email-proof/verify')
        return Promise.resolve({ data: { status: true, intent: 'signup-intent:evp' } });
      return Promise.resolve({});
    });
    addPasskey.mockResolvedValue({ error: null });
    signInPasskey.mockResolvedValue({ error: null });

    const { container } = render(<SignUpClient />);

    // Chrome looks for this exact field shape and fills it with the proof on submit.
    await waitFor(() => {
      expect(
        container.querySelector('input[autocomplete="email-verification-token"]'),
      ).not.toBeNull();
    });
    const evpInput = container.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="token"][autocomplete="email-verification-token"]',
    );
    if (!evpInput) throw new Error('Expected the email verification token input');
    expect(evpInput.nonce || evpInput.getAttribute('nonce')).toBe('evp_nonce_1');
    evpInput.value = 'evp-sd-jwt~kb-jwt';

    submitEmailStep();

    const createPasskeyButton = await screen.findByRole('button', { name: 'Create passkey' });
    expect(screen.queryByLabelText('Verification code')).toBeNull();
    fireEvent.click(createPasskeyButton);

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/onboarding?stepOffset=2');
    });
    expect(authFetch).not.toHaveBeenCalledWith('/sign-up/request-code', expect.anything());
    expect(authFetch).toHaveBeenCalledWith('/sign-up/email-proof/challenge', {
      method: 'POST',
      body: { source: 'browser' },
    });
    expect(authFetch).toHaveBeenCalledWith('/sign-up/email-proof/verify', {
      method: 'POST',
      body: {
        source: 'browser',
        name: 'Ada Lovelace',
        email: 'ada@example.com',
        token: 'evp-sd-jwt~kb-jwt',
        nonce: 'evp_nonce_1',
      },
    });
  });

  it('falls back to the emailed code when the browser proof is rejected', async () => {
    authFetch.mockImplementation((path: string) => {
      if (path === '/sign-up/email-proof/challenge')
        return Promise.resolve({ data: { nonce: 'evp_nonce_1' } });
      if (path === '/sign-up/email-proof/verify')
        return Promise.resolve({ error: { status: 400, code: 'EMAIL_PROOF_REJECTED' } });
      if (path === '/sign-up/request-code') return Promise.resolve({ data: { status: true } });
      return Promise.resolve({});
    });

    const { container } = render(<SignUpClient />);
    await waitFor(() => {
      expect(
        container.querySelector('input[autocomplete="email-verification-token"]'),
      ).not.toBeNull();
    });
    const evpInput = container.querySelector<HTMLInputElement>('input[name="token"]');
    if (!evpInput) throw new Error('Expected the email verification token input');
    evpInput.value = 'stale~token';

    submitEmailStep();

    expect(await screen.findByLabelText('Verification code')).toBeInTheDocument();
    expect(authFetch).toHaveBeenCalledWith('/sign-up/request-code', expect.anything());
  });

  it('does not race the ceremony->onboarding push when useSession reports the just-minted session', async () => {
    authFetch.mockImplementation((path: string) => {
      if (path === '/sign-up/email-proof/challenge')
        return Promise.resolve({ data: { nonce: 'n_1' } });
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
      if (path === '/sign-up/email-proof/challenge')
        return Promise.resolve({ error: { status: 500 } });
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
      if (path === '/sign-up/email-proof/challenge')
        return Promise.resolve({ error: { status: 429 } });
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
      if (path === '/sign-up/email-proof/challenge')
        return Promise.resolve({ data: { nonce: 'n_1' } });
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
