/**
 * Behavior tests for signing in with, and linking, an ATProto account.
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
  atprotoReturnError,
  atprotoSignInHref,
  claimAtprotoPending,
  fetchAtprotoPending,
  normalizeServerAddress,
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
function submit(label: 'Handle' | 'Server address', value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
}

describe('AtprotoSignInStep', () => {
  it('signs in by handle and returns failures to this step', async () => {
    setLocation('/sign-in/atproto?callbackURL=%2Ftasks');
    authFetch.mockResolvedValue({ data: { url: 'https://bsky.social/oauth/authorize?x=1' } });
    render(<AtprotoSignInStep />);

    submit('Handle', '@Ada.bsky.social');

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

  it('signs in through a server address, adding https', async () => {
    authFetch.mockResolvedValue({ data: { url: 'https://pds.example.com/oauth/authorize' } });
    render(<AtprotoSignInStep />);

    fireEvent.click(await screen.findByRole('radio', { name: 'Server' }));
    submit('Server address', 'pds.example.com/');

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://pds.example.com/oauth/authorize');
    });
    expect(authFetch).toHaveBeenCalledWith(
      '/sign-in/atproto',
      expect.objectContaining({
        body: expect.objectContaining({ handle: 'https://pds.example.com', callbackURL: '/open' }),
      }),
    );
  });

  it('refuses an address that is not a server without a request', async () => {
    render(<AtprotoSignInStep />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Server' }));
    submit('Server address', 'http://insecure.example');

    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a server address');
    expect(authFetch).not.toHaveBeenCalled();
  });

  it('says which input could not be found, without echoing the server', async () => {
    authFetch.mockResolvedValue({
      error: { code: 'ATPROTO_ACCOUNT_NOT_FOUND', message: 'resolver said no' },
    });
    render(<AtprotoSignInStep />);

    submit('Handle', 'nobody.example');
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t find that handle');
    expect(screen.queryByText('resolver said no')).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: 'Server' }));
    submit('Server address', 'nowhere.example');
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t reach that server');
    expect(assign).not.toHaveBeenCalled();
  });

  it('treats any other failure as unreachable', async () => {
    authFetch.mockRejectedValue(new Error('offline'));
    render(<AtprotoSignInStep />);
    submit('Handle', 'ada.bsky.social');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'couldn’t reach your account’s server',
    );
  });

  it('opens with the message a failed round trip returned', async () => {
    setLocation('/sign-in/atproto?error=atproto_account_in_use');
    render(<AtprotoSignInStep />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That account is already linked to another Docket account.',
    );
  });

  it('links back to the other sign-in methods, keeping the return path', async () => {
    setLocation('/sign-in/atproto?callbackURL=%2Ftasks');
    render(<AtprotoSignInStep />);
    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Other ways to sign in' })).toHaveAttribute(
        'href',
        '/sign-in?callbackURL=%2Ftasks',
      );
    });
  });
});

describe('AtprotoLinkForm', () => {
  it('starts a link that returns to the current page either way', async () => {
    setLocation('/settings/connected-accounts');
    authFetch.mockResolvedValue({ data: { url: 'https://pds.example/authorize' } });
    render(<AtprotoLinkForm initialError={null} onCancel={vi.fn()} />);

    submit('Handle', 'ada.example');

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://pds.example/authorize');
    });
    expect(authFetch).toHaveBeenCalledWith('/atproto/link', {
      method: 'POST',
      body: {
        handle: 'ada.example',
        callbackURL: '/settings/connected-accounts',
        errorCallbackURL: '/settings/connected-accounts',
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
  it('normalizes server addresses to https origins', () => {
    expect(normalizeServerAddress('bsky.social')).toBe('https://bsky.social');
    expect(normalizeServerAddress(' https://pds.example.com/xrpc ')).toBe(
      'https://pds.example.com',
    );
    expect(normalizeServerAddress('http://pds.example.com')).toBeNull();
    expect(normalizeServerAddress('localhost')).toBeNull();
    expect(normalizeServerAddress('')).toBeNull();
    expect(normalizeServerAddress('https://')).toBeNull();
  });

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

  it('claims the pending identity and reports whether it linked', async () => {
    authFetch.mockResolvedValueOnce({ data: { status: true } });
    expect(await claimAtprotoPending()).toBe(true);
    expect(authFetch).toHaveBeenLastCalledWith('/atproto/claim', { method: 'POST', body: {} });
    authFetch.mockResolvedValueOnce({ error: { code: 'ATPROTO_ACCOUNT_IN_USE' } });
    expect(await claimAtprotoPending()).toBe(false);
    authFetch.mockRejectedValueOnce(new Error('offline'));
    expect(await claimAtprotoPending()).toBe(false);
  });
});
