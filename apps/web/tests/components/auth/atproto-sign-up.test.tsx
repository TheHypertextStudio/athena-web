import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { authFetch, push } = vi.hoisted(() => ({ authFetch: vi.fn(), push: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('../../../src/lib/auth-client', () => ({ authClient: { $fetch: authFetch } }));

import { AtprotoSignUp } from '../../../src/app/(auth)/sign-up/atproto-sign-up';

/** Answer the two calls the screen makes: the parked identity, then the sign-up. */
function server(pending: unknown, signUp: () => Promise<unknown>): void {
  authFetch.mockImplementation((path: string) => {
    if (path === '/atproto/pending') return Promise.resolve(pending);
    if (path === '/atproto/sign-up') return signUp();
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

const ADA = { data: { handle: 'ada.bsky.social', displayName: 'Ada L', emailHint: null } };

beforeEach(() => {
  authFetch.mockReset();
  push.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('AtprotoSignUp', () => {
  it('asks only for a name, then creates the account and enters onboarding', async () => {
    server(ADA, () => Promise.resolve({ data: { handle: 'ada.bsky.social' } }));
    render(<AtprotoSignUp />);

    expect(await screen.findByText('You’ll sign in as @ada.bsky.social.')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText('Name')).toHaveValue('Ada L');
    });
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/onboarding?stepOffset=1');
    });
    expect(authFetch).toHaveBeenCalledWith('/atproto/sign-up', {
      method: 'POST',
      body: { name: 'Ada L' },
    });
  });

  it('offers people with an account to sign in there and attach it afterwards', async () => {
    server(ADA, () => Promise.resolve({}));
    render(<AtprotoSignUp />);
    expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/sign-in?callbackURL=%2Fsettings%2Fprofile%3Fatproto%3Dadopt',
    );
  });

  it('sends people back to sign in with ATProto when their sign-in expired', async () => {
    server({ error: { code: 'ATPROTO_PENDING_NOT_FOUND' } }, () => Promise.resolve({}));
    render(<AtprotoSignUp />);
    expect(await screen.findByText(/Your ATProto sign-in expired/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in with ATProto' })).toHaveAttribute(
      'href',
      '/sign-in/atproto',
    );
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
  });

  it('keeps the person on the form when creating the account fails', async () => {
    server(ADA, () => Promise.resolve({ error: { code: 'SOMETHING_ELSE' } }));
    render(<AtprotoSignUp />);
    await waitFor(() => {
      expect(screen.getByLabelText('Name')).toHaveValue('Ada L');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText(/couldn’t create your account/)).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeEnabled();
  });
});
