/**
 * Behavior tests for signing in with an ATProto account, signing up as one, and adopting one.
 *
 * @remarks
 * ATProto accounts live on many servers, so the person names theirs by handle or by server
 * address. What matters: each path posts the right value to the right endpoint, leaves for the URL
 * the server returns, returns failures to the step that caused them, and every failure shows
 * application-owned copy, never server text.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));

vi.mock('../../../src/lib/auth-client', () => ({ authClient: { $fetch: authFetch } }));

import { AtprotoSignInStep } from '../../../src/app/(auth)/sign-in/atproto/atproto-sign-in-step';
import { AtprotoLinkForm } from '../../../src/components/settings/atproto-link-form';
import {
  adoptAtprotoPending,
  atprotoReturnError,
  atprotoSignInHref,
  fetchAtprotoPending,
  signUpWithAtproto,
} from '../../../src/lib/atproto-sign-in';

let assign = vi.fn();

/** Point `window.location` at `path` with a spy for navigation. */
function setLocation(path: string): void {
  const url = new URL(path, 'https://docket.test');
  assign = vi.fn();
  Object.defineProperty(window, 'location', {
    value: {
      assign,
      pathname: url.pathname,
      search: url.search,
      href: url.href,
      origin: url.origin,
    },
    writable: true,
    configurable: true,
  });
}

beforeEach(() => {
  authFetch.mockReset();
  setLocation('/sign-in/atproto');
});

afterEach(cleanup);

/** Fill the visible field and submit. */
function submit(value: string): void {
  fireEvent.change(screen.getByLabelText('Handle or server'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
}

describe('AtprotoSignInStep', () => {
  it('signs in by handle and returns failures to this step', async () => {
    setLocation('/sign-in/atproto?callbackURL=%2Ftasks');
    authFetch.mockResolvedValue({ data: { url: 'https://bsky.social/oauth/authorize?x=1' } });
    render(<AtprotoSignInStep />);

    submit('@Ada.bsky.social');

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://bsky.social/oauth/authorize?x=1');
    });
    expect(authFetch).toHaveBeenCalledWith('/sign-in/atproto', {
      method: 'POST',
      body: {
        handle: '@Ada.bsky.social',
        callbackURL: '/tasks',
        errorCallbackURL: '/sign-in/atproto?callbackURL=%2Ftasks',
      },
    });
  });

  it('takes a server address in the same field, unchanged', async () => {
    authFetch.mockResolvedValue({ data: { url: 'https://pds.example.com/oauth/authorize' } });
    render(<AtprotoSignInStep />);

    await screen.findByLabelText('Handle or server');
    expect(screen.queryByRole('radio')).toBeNull();
    submit(' pds.example.com ');

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://pds.example.com/oauth/authorize');
    });
    expect(authFetch).toHaveBeenCalledWith(
      '/sign-in/atproto',
      expect.objectContaining({
        body: expect.objectContaining({ handle: 'pds.example.com', callbackURL: '/open' }),
      }),
    );
  });

  it('says the value could not be found, without echoing the server', async () => {
    authFetch.mockResolvedValue({
      error: { code: 'ATPROTO_ACCOUNT_NOT_FOUND', message: 'resolver said no' },
    });
    render(<AtprotoSignInStep />);

    submit('nobody.example');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We couldn’t find that handle or server.',
    );
    expect(screen.queryByText('resolver said no')).toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });

  it('treats any other failure as unreachable', async () => {
    authFetch.mockRejectedValue(new Error('offline'));
    render(<AtprotoSignInStep />);
    submit('ada.bsky.social');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'couldn’t reach your account’s server',
    );
  });

  it('opens with the message a failed round trip returned', async () => {
    setLocation('/sign-in/atproto?error=atproto_account_in_use');
    render(<AtprotoSignInStep />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That ATProto account already has its own Docket account.',
    );
  });

  it('goes Back to the other sign-in methods, keeping the return path', async () => {
    setLocation('/sign-in/atproto?callbackURL=%2Ftasks');
    render(<AtprotoSignInStep />);
    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute(
        'href',
        '/sign-in?callbackURL=%2Ftasks',
      );
    });
  });
});

describe('AtprotoLinkForm', () => {
  it('starts a link that returns to the current page either way', async () => {
    setLocation('/settings/profile');
    authFetch.mockResolvedValue({ data: { url: 'https://pds.example/authorize' } });
    render(<AtprotoLinkForm initialError={null} onCancel={vi.fn()} />);

    submit('ada.example');

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://pds.example/authorize');
    });
    expect(authFetch).toHaveBeenCalledWith('/atproto/link', {
      method: 'POST',
      body: {
        handle: 'ada.example',
        callbackURL: '/settings/profile',
        errorCallbackURL: '/settings/profile',
      },
    });
  });

  it('shows the returned error and cancels without a request', () => {
    const onCancel = vi.fn();
    render(
      <AtprotoLinkForm initialError="Sign-in was canceled on your server." onCancel={onCancel} />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Sign-in was canceled on your server.');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
    expect(authFetch).not.toHaveBeenCalled();
  });
});

describe('atproto sign-in helpers', () => {
  it('builds the step address with or without a return path', () => {
    expect(atprotoSignInHref(null)).toBe('/sign-in/atproto');
    expect(atprotoSignInHref('/tasks?x=1')).toBe('/sign-in/atproto?callbackURL=%2Ftasks%3Fx%3D1');
  });

  it('maps only known return codes to copy', () => {
    expect(atprotoReturnError('atproto_denied')).toBe('Sign-in was canceled on your server.');
    expect(atprotoReturnError('something_else')).toBeNull();
    expect(atprotoReturnError(null)).toBeNull();
  });

  it('reads the pending identity, or null when there is none or the call fails', async () => {
    const pending = { handle: 'ada.bsky.social', displayName: 'Ada', emailHint: null };
    authFetch.mockResolvedValueOnce({ data: pending });
    expect(await fetchAtprotoPending()).toEqual(pending);
    authFetch.mockResolvedValueOnce({ error: { code: 'ATPROTO_PENDING_NOT_FOUND' } });
    expect(await fetchAtprotoPending()).toBeNull();
    authFetch.mockRejectedValueOnce(new Error('offline'));
    expect(await fetchAtprotoPending()).toBeNull();
  });

  it('creates the account from a name alone and maps each failure to an action', async () => {
    authFetch.mockResolvedValueOnce({ data: { handle: 'ada.bsky.social' } });
    expect(await signUpWithAtproto('Ada')).toEqual({ kind: 'created' });
    expect(authFetch).toHaveBeenLastCalledWith('/atproto/sign-up', {
      method: 'POST',
      body: { name: 'Ada' },
    });
    authFetch.mockResolvedValueOnce({ error: { code: 'ATPROTO_PENDING_NOT_FOUND' } });
    expect(await signUpWithAtproto('Ada')).toEqual({ kind: 'restart' });
    authFetch.mockResolvedValueOnce({ error: { code: 'ATPROTO_ACCOUNT_IN_USE' } });
    expect(await signUpWithAtproto('Ada')).toEqual({ kind: 'restart' });
    authFetch.mockResolvedValueOnce({ error: { code: 'SOMETHING_ELSE' } });
    expect(await signUpWithAtproto('Ada')).toEqual({ kind: 'error' });
    authFetch.mockRejectedValueOnce(new Error('offline'));
    expect(await signUpWithAtproto('Ada')).toEqual({ kind: 'error' });
  });

  it('attaches the parked ATProto account to the signed-in account', async () => {
    authFetch.mockResolvedValueOnce({ data: { handle: 'ada.bsky.social' } });
    expect(await adoptAtprotoPending()).toBeNull();
    expect(authFetch).toHaveBeenLastCalledWith('/atproto/pending/adopt', {
      method: 'POST',
      body: {},
    });
    authFetch.mockResolvedValueOnce({ error: { code: 'ATPROTO_PENDING_NOT_FOUND' } });
    expect(await adoptAtprotoPending()).toBeNull();
    authFetch.mockResolvedValueOnce({ error: { code: 'ATPROTO_ACCOUNT_IN_USE' } });
    expect(await adoptAtprotoPending()).toBe('atproto_account_in_use');
    authFetch.mockResolvedValueOnce({ error: { code: 'ATPROTO_IDENTITY_SET' } });
    expect(await adoptAtprotoPending()).toBe('atproto_identity_set');
    authFetch.mockResolvedValueOnce({ error: { code: 'OTHER' } });
    expect(await adoptAtprotoPending()).toBe('atproto_failed');
    authFetch.mockRejectedValueOnce(new Error('offline'));
    expect(await adoptAtprotoPending()).toBe('atproto_failed');
  });
});
