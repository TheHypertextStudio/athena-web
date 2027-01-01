/**
 * Behavior tests for confirming a sensitive action through the person's ATProto server.
 *
 * @remarks
 * What matters: the confirm window opens on the server's URL, success and failure come back from
 * that window only, closing it cancels, a blocked window confirms in this tab instead, and every
 * failure shows application-owned copy.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));

vi.mock('../../../src/lib/auth-client', () => ({ authClient: { $fetch: authFetch } }));

import { AtprotoConfirmed } from '../../../src/app/(auth)/sign-in/atproto/confirmed/atproto-confirmed';
import {
  ATPROTO_CONFIRM_MESSAGE,
  ATPROTO_CONFIRMED_PATH,
  atprotoConfirmError,
  confirmWithAtproto,
} from '../../../src/lib/atproto-confirm';

const ORIGIN = 'https://docket.test';
const SERVER_URL = 'https://bsky.social/oauth/authorize?x=1';

interface FakePopupLocation {
  href: string;
}

interface FakePopup {
  closed: boolean;
  location: FakePopupLocation;
  close: () => void;
}

let assign = vi.fn();

function setLocation(path: string): void {
  const url = new URL(path, ORIGIN);
  assign = vi.fn();
  Object.defineProperty(window, 'location', {
    value: { assign, pathname: url.pathname, search: url.search, href: url.href, origin: ORIGIN },
    configurable: true,
    writable: true,
  });
}

function fakePopup(): FakePopup {
  const popup: FakePopup = {
    closed: false,
    location: { href: '' },
    close: () => {
      popup.closed = true;
    },
  };
  return popup;
}

function report(popup: FakePopup, error: string | null, origin = ORIGIN): void {
  window.dispatchEvent(
    new MessageEvent('message', {
      origin,
      source: popup as unknown as Window,
      data: { type: ATPROTO_CONFIRM_MESSAGE, error },
    }),
  );
}

beforeEach(() => {
  setLocation('/settings/data');
  authFetch.mockReset();
  authFetch.mockResolvedValue({ data: { url: SERVER_URL }, error: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('confirmWithAtproto', () => {
  it('opens the server in a window and resolves when the window reports success', async () => {
    const popup = fakePopup();
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);

    const confirming = confirmWithAtproto();
    await vi.waitFor(() => {
      expect(popup.location.href).toBe(SERVER_URL);
    });
    expect(authFetch).toHaveBeenCalledWith('/atproto/confirm', {
      method: 'POST',
      body: { callbackURL: ATPROTO_CONFIRMED_PATH, errorCallbackURL: ATPROTO_CONFIRMED_PATH },
    });

    report(popup, null, 'https://evil.test');
    report(popup, null);
    await expect(confirming).resolves.toBeUndefined();
  });

  it('rejects with owned copy when the window reports a different account', async () => {
    const popup = fakePopup();
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);

    const confirming = confirmWithAtproto();
    await vi.waitFor(() => {
      expect(popup.location.href).toBe(SERVER_URL);
    });
    report(popup, 'atproto_wrong_account');
    await expect(confirming).rejects.toThrow(
      'That’s a different ATProto account. Use the one this account signs in with.',
    );
  });

  it('treats a closed window as canceled', async () => {
    vi.useFakeTimers();
    const popup = fakePopup();
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);

    const confirming = confirmWithAtproto();
    const settled = expect(confirming).rejects.toThrow('Confirmation was canceled.');
    await vi.waitFor(() => {
      expect(popup.location.href).toBe(SERVER_URL);
    });
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(600);
    await settled;
  });

  it('closes the window and explains when the server cannot be reached', async () => {
    const popup = fakePopup();
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    authFetch.mockResolvedValue({ data: null, error: { code: 'X', message: 'server text' } });

    await expect(confirmWithAtproto()).rejects.toThrow(
      'We couldn’t reach your account’s server. Please try again.',
    );
    expect(popup.closed).toBe(true);
  });

  it('confirms in this tab, returning here, when the window is blocked', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    setLocation('/settings/data?tab=export');

    void confirmWithAtproto();
    await vi.waitFor(() => {
      expect(assign).toHaveBeenCalledWith(SERVER_URL);
    });
    expect(authFetch).toHaveBeenCalledWith('/atproto/confirm', {
      method: 'POST',
      body: {
        callbackURL: '/settings/data?tab=export',
        errorCallbackURL: '/settings/data?tab=export',
      },
    });
  });

  it('owns the copy for every code', () => {
    expect(atprotoConfirmError('atproto_denied')).toBe('Confirmation was canceled on your server.');
    expect(atprotoConfirmError('something_else')).toBe(
      'We couldn’t verify your identity. Please try again.',
    );
  });
});

describe('the confirm window', () => {
  it('reports the result to its opener and closes', () => {
    const postMessage = vi.fn();
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    Object.defineProperty(window, 'opener', { value: { postMessage }, configurable: true });
    setLocation(`${ATPROTO_CONFIRMED_PATH}?error=atproto_denied`);

    render(<AtprotoConfirmed />);

    expect(postMessage).toHaveBeenCalledWith(
      { type: ATPROTO_CONFIRM_MESSAGE, error: 'atproto_denied' },
      ORIGIN,
    );
    expect(close).toHaveBeenCalled();
  });
});
