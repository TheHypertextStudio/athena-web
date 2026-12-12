/**
 * Behavior tests for signing in with, and linking, a Bluesky (ATProto) account.
 *
 * @remarks
 * Bluesky needs a handle before Docket can find the person's server, so the provider button opens
 * a handle field in place. What matters: the field posts the handle to the right endpoint, leaves
 * for the URL the server returns, and every failure shows application-owned copy, never server text.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));

vi.mock('../../../src/lib/auth-client', () => ({ authClient: { $fetch: authFetch } }));

import { AtprotoSignIn } from '../../../src/app/(auth)/_components/atproto-sign-in';
import { AtprotoLinkForm } from '../../../src/components/settings/atproto-link-form';
import {
  atprotoReturnError,
  claimAtprotoPending,
  fetchAtprotoPending,
} from '../../../src/lib/atproto-sign-in';

let assign = vi.fn();

/** Point `window.location` at `path` with a spy for navigation. */
function setLocation(path: string): void {
  const url = new URL(path, 'https://docket.test');
  assign = vi.fn();
  Object.defineProperty(window, 'location', {
    value: { assign, pathname: url.pathname, search: url.search, href: url.href },
    writable: true,
    configurable: true,
  });
}

beforeEach(() => {
  authFetch.mockReset();
  setLocation('/sign-in');
});

afterEach(cleanup);

/** Type a handle and submit the open form. */
function submitHandle(handle: string): void {
  fireEvent.change(screen.getByLabelText('Bluesky handle'), { target: { value: handle } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
}

describe('AtprotoSignIn', () => {
  it('opens a handle field in place and leaves for the authorization URL', async () => {
    authFetch.mockResolvedValue({ data: { url: 'https://bsky.social/oauth/authorize?x=1' } });
    const onPendingChange = vi.fn();
    render(
      <AtprotoSignIn callbackURL="/open" disabled={false} onPendingChange={onPendingChange} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Continue with Bluesky' }));
    submitHandle('@Ada.bsky.social');

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://bsky.social/oauth/authorize?x=1');
    });
    expect(authFetch).toHaveBeenCalledWith('/sign-in/atproto', {
      method: 'POST',
      body: { handle: '@Ada.bsky.social', callbackURL: '/open', errorCallbackURL: '/sign-in' },
    });
    expect(onPendingChange).toHaveBeenCalledWith(true);
  });

  it('says the handle was not found without echoing the server', async () => {
    authFetch.mockResolvedValue({
      error: { code: 'ATPROTO_ACCOUNT_NOT_FOUND', message: 'resolver said no' },
    });
    const onPendingChange = vi.fn();
    render(
      <AtprotoSignIn callbackURL="/open" disabled={false} onPendingChange={onPendingChange} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Continue with Bluesky' }));
    submitHandle('nobody.example');

    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t find that handle');
    expect(screen.queryByText('resolver said no')).toBeNull();
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it('treats any other failure as unreachable', async () => {
    authFetch.mockRejectedValue(new Error('offline'));
    render(<AtprotoSignIn callbackURL="/open" disabled={false} onPendingChange={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue with Bluesky' }));
    submitHandle('ada.bsky.social');

    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t reach Bluesky');
  });

  it('opens with the message a failed round trip returned', async () => {
    setLocation('/sign-in?error=atproto_account_in_use');
    render(<AtprotoSignIn callbackURL="/open" disabled={false} onPendingChange={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That Bluesky account is already linked to another Docket account.',
    );
    expect(screen.getByLabelText('Bluesky handle')).toBeInTheDocument();
  });
});

describe('AtprotoLinkForm', () => {
  it('starts a link that returns to the current page either way', async () => {
    setLocation('/settings/connected-accounts');
    authFetch.mockResolvedValue({ data: { url: 'https://pds.example/authorize' } });
    render(<AtprotoLinkForm initialError={null} onCancel={vi.fn()} />);

    submitHandle('ada.example');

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
    render(<AtprotoLinkForm initialError="Bluesky sign-in was canceled." onCancel={onCancel} />);

    expect(screen.getByRole('alert')).toHaveTextContent('Bluesky sign-in was canceled.');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
    expect(authFetch).not.toHaveBeenCalled();
  });
});

describe('atproto sign-in helpers', () => {
  it('maps only known return codes to copy', () => {
    expect(atprotoReturnError('atproto_denied')).toBe('Bluesky sign-in was canceled.');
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
