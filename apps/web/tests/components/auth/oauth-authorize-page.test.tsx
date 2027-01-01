/**
 * Behaviour contract for the OAuth consent screen.
 *
 * @remarks
 * Started as one regression test — an unauthenticated visitor must be sent to sign-in with the
 * consent params preserved via `?callbackURL=`, so a successful sign-in returns them to this exact
 * screen instead of falling back to the home destination and silently abandoning the third-party
 * app's authorization request.
 *
 * It now also covers what the screen SAYS, because this is the surface an outside developer relies
 * on to tell a person what their app will do with that person's work: every requested permission
 * renders as a plain-English label with a read/write qualifier and never as a raw identifier, the
 * two buttons explain themselves, and the request paints before the session read returns.
 */
import '@testing-library/jest-dom/vitest';

import { OAUTH_ISSUABLE_SCOPES } from '@docket/identity-access/oauth-scope-contract';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { signInReturnPath } from '@/lib/auth-navigation';
import { OAUTH_SCOPE_COPY } from '@/lib/oauth-scope-copy';

/**
 * The mock mirrors Better Auth's real `useSession` shape, `error` included. It is not decoration:
 * the page distinguishes "the server said you have no session" from "the server never answered", and
 * a mock that omitted `error` would let a regression in that distinction pass unnoticed.
 */
interface MockSessionUser {
  email: string;
  id: string;
}

interface MockSessionData {
  user: MockSessionUser;
}

interface MockSessionError {
  status: number;
}

interface MockSession {
  data: MockSessionData | null;
  isPending: boolean;
  error: MockSessionError | null;
}

const { fetchMock, metadataGet, replace, useSession, signOut } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  metadataGet: vi.fn(),
  replace: vi.fn(),
  useSession: vi.fn((): MockSession => ({ data: null, isPending: false, error: null })),
  signOut: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock('../../../src/lib/api', () => ({
  api: { v1: { oauth: { clients: { ':clientId': { metadata: { $get: metadataGet } } } } } },
}));

vi.mock('../../../src/lib/auth-client', () => ({
  useSession,
  signOut,
}));

import OAuthAuthorizePage from '../../../src/app/(auth)/oauth/authorize/page';

const CONSENT_QUERY =
  '?consent_code=abc123&client_id=https%3A%2F%2Fclient.example&scope=work%3Aread';

/**
 * A well-formed request: `sig` present (the marker the page gates on), plus the `redirect_uri`
 * the screen now discloses. `CONSENT_QUERY` above deliberately keeps the stale `consent_code`
 * shape, so the redirect tests exercise the malformed branch.
 */
const SIGNED_QUERY =
  '?sig=abc123&client_id=https%3A%2F%2Fclient.example%2Fmcp' +
  '&redirect_uri=https%3A%2F%2Fcallback.example%2Fdone' +
  '&scope=work%3Aread%20offline_access';

/** Point the page at a signed request and return an authenticated session. */
function renderSignedRequest(): void {
  window.history.replaceState(null, '', `/oauth/authorize${SIGNED_QUERY}`);
  useSession.mockReturnValue({
    data: { user: { email: 'ada@example.com', id: 'user_ada' } },
    isPending: false,
    error: null,
  });
  render(<OAuthAuthorizePage />);
}

const ORIGINAL_LOCATION_DESCRIPTOR = Object.getOwnPropertyDescriptor(window, 'location');

/**
 * Swap `window.location` for a plain object that records `href` assignments instead of letting
 * jsdom attempt a real (unsupported) navigation. Restored by `afterEach` below. Mirrors
 * `sign-in-page.test.tsx`'s helper of the same name.
 */
function mockLocationForHrefCapture(pathname: string, search: string): string[] {
  const assignments: string[] = [];
  const origin = window.location.origin;
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      origin,
      pathname,
      search,
      set href(value: string) {
        assignments.push(value);
      },
    },
  });
  return assignments;
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  metadataGet.mockReset();
  metadataGet.mockResolvedValue({ ok: false });
  replace.mockReset();
  useSession.mockReset();
  useSession.mockReturnValue({ data: null, isPending: false, error: null });
  signOut.mockReset();
  signOut.mockResolvedValue('signed-out');
  window.history.replaceState(null, '', `/oauth/authorize${CONSENT_QUERY}`);
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  if (ORIGINAL_LOCATION_DESCRIPTOR) {
    Object.defineProperty(window, 'location', ORIGINAL_LOCATION_DESCRIPTOR);
  }
});

describe('OAuthAuthorizePage', () => {
  it('sends an unauthenticated visitor to sign-in with the consent screen as ?callbackURL=', async () => {
    render(<OAuthAuthorizePage />);

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith(
        `/sign-in?callbackURL=${encodeURIComponent(`/oauth/authorize${CONSENT_QUERY}`)}`,
      );
    });
  });

  it('does not redirect while the session read is still pending', () => {
    useSession.mockReturnValue({ data: null, isPending: true, error: null });

    render(<OAuthAuthorizePage />);

    expect(replace).not.toHaveBeenCalled();
  });

  it('does not redirect an authenticated visitor', async () => {
    useSession.mockReturnValue({
      data: { user: { email: 'ada@example.com', id: 'user_ada' } },
      isPending: false,
      error: null,
    });

    render(<OAuthAuthorizePage />);

    await waitFor(() => {
      expect(metadataGet).toHaveBeenCalled();
    });
    expect(replace).not.toHaveBeenCalled();
  });

  it('does not abandon a consent grant because the session read failed', async () => {
    // Regression. This page used to gate on `!isPending && !session`, a boolean pair that cannot
    // tell "signed out" from "could not ask". A dropped connection or a 5xx on `/get-session` threw
    // an authenticated user out of a consent flow they were part-way through granting — and since
    // sign-in completes via fetch, the grant was simply lost. Only a server-confirmed sign-out may
    // redirect; an errored read keeps waiting.
    const failed: MockSession = { data: null, isPending: false, error: { status: 500 } };
    useSession.mockReturnValue(failed);

    render(<OAuthAuthorizePage />);

    await waitFor(() => {
      expect(useSession).toHaveBeenCalled();
    });
    expect(replace).not.toHaveBeenCalled();
  });

  it('offers a way out of the malformed-request state', () => {
    // The `sig`-less state used to render a title and description and nothing else, leaving the
    // reader on a screen with no control of any kind.
    useSession.mockReturnValue({
      data: { user: { email: 'ada@example.com', id: 'user_ada' } },
      isPending: false,
      error: null,
    });

    render(<OAuthAuthorizePage />);

    expect(screen.getByRole('heading', { name: 'Invalid request' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Docket' })).toHaveAttribute('href', '/');
  });

  describe('a well-formed request', () => {
    it('renders the requested scopes, the account, and where the browser will be returned', async () => {
      renderSignedRequest();

      expect(await screen.findByRole('button', { name: 'Allow access' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Deny access' })).toBeInTheDocument();

      // Scope labels, not raw scope strings.
      expect(screen.getByText('Read your work')).toBeInTheDocument();
      expect(screen.getByText('Stay connected')).toBeInTheDocument();

      expect(screen.getByText('ada@example.com')).toBeInTheDocument();
      // The disclosure this screen previously omitted entirely: `redirect_uri` was in the query
      // and never shown, so nobody approving could see where they were about to be sent.
      expect(screen.getByText('Returns to')).toBeInTheDocument();
      expect(screen.getByText('callback.example')).toBeInTheDocument();
    });

    it('shows an unrecognized permission in plain English, never its raw identifier', async () => {
      // The intent of the original test — an unrecognized permission must be SHOWN, because
      // silently hiding something the app asked for understates the grant — is unchanged. What
      // changed is the expectation: the row used to render the identifier itself, so a request
      // for `some:future` put a machine string in front of someone deciding whether to trust an
      // app. It now resolves through `describeScope`, which has no branch that can echo the input.
      window.history.replaceState(
        null,
        '',
        '/oauth/authorize?sig=abc123&client_id=https%3A%2F%2Fclient.example&scope=some%3Afuture',
      );
      useSession.mockReturnValue({
        data: { user: { email: 'ada@example.com', id: 'user_ada' } },
        isPending: false,
        error: null,
      });

      render(<OAuthAuthorizePage />);

      expect(await screen.findByText('A permission Docket does not offer')).toBeInTheDocument();
      // The claim the row makes is true because `OAUTH_ISSUABLE_SCOPES` is the authorization
      // server's hard ceiling: a permission outside it cannot be granted at all.
      expect(screen.getByText('Grants nothing')).toBeInTheDocument();
      expect(screen.queryByText('some:future')).toBeNull();
    });

    it('renders a readable label for every permission the server can issue', async () => {
      // The consent screen's half of the requirement that every issuable permission renders as a
      // human-readable label with a read/write qualifier, never a raw identifier: with every one
      // requested at once, each one resolves to a label and a qualifier, and none renders raw.
      // `oauth-scope-copy.test.ts` enumerates the copy map itself.
      window.history.replaceState(
        null,
        '',
        `/oauth/authorize?sig=abc123&client_id=https%3A%2F%2Fclient.example&scope=${encodeURIComponent(
          OAUTH_ISSUABLE_SCOPES.join(' '),
        )}`,
      );
      useSession.mockReturnValue({
        data: { user: { email: 'ada@example.com', id: 'user_ada' } },
        isPending: false,
        error: null,
      });

      render(<OAuthAuthorizePage />);

      await screen.findByRole('button', { name: 'Allow access' });
      for (const scope of OAUTH_ISSUABLE_SCOPES) {
        expect(screen.getByText(OAUTH_SCOPE_COPY[scope].label)).toBeInTheDocument();
        expect(screen.queryByText(scope)).toBeNull();
      }
      // The qualifier is unexpanded on every row: whether an app is about to read your work or
      // change it must not be hidden behind a disclosure the skimming reader never opens.
      expect(screen.getAllByText('Can make changes')).toHaveLength(3);
      expect(screen.getAllByText('View only')).toHaveLength(2);
      expect(screen.getByText('Ongoing access')).toBeInTheDocument();
    });

    it('does not repeat the decision below the controls', async () => {
      metadataGet.mockResolvedValue({
        ok: true,
        json: async () => ({ name: 'Client Example', icon: null }),
      });

      renderSignedRequest();

      await screen.findByRole('heading', {
        name: 'Client Example is requesting access to Docket',
      });
      expect(screen.queryByText(/can use only the access listed here/i)).toBeNull();
      expect(screen.queryByText(/Denying access returns you to/i)).toBeNull();
    });

    it('describes a loopback callback as this device', async () => {
      metadataGet.mockResolvedValue({
        ok: true,
        json: async () => ({ name: 'Codex', icon: null }),
      });
      window.history.replaceState(
        null,
        '',
        '/oauth/authorize?sig=abc123&client_id=GboxfbkXBGdnIaNfYNOiAAyNhERqLHJW' +
          '&redirect_uri=http%3A%2F%2F127.0.0.1%3A65056%2Fcallback&scope=work%3Aread',
      );
      useSession.mockReturnValue({
        data: { user: { email: 'ada@example.com', id: 'user_ada' } },
        isPending: false,
        error: null,
      });

      render(<OAuthAuthorizePage />);

      expect(await screen.findByText('Codex on this device')).toBeInTheDocument();
      expect(screen.queryByText('127.0.0.1')).toBeNull();
    });

    it.each([
      ['a host-bearing app scheme', 'raycast%3A%2F%2Fmcp-oauth-callback'],
      ['a reverse-domain app scheme', 'com.raycast%3A%2Foauth'],
    ])('names this device for %s', async (_label, redirectUri) => {
      metadataGet.mockResolvedValue({
        ok: true,
        json: async () => ({ name: 'Raycast', icon: null }),
      });
      window.history.replaceState(
        null,
        '',
        `/oauth/authorize?sig=abc123&client_id=raycast&redirect_uri=${redirectUri}&scope=work%3Aread`,
      );
      useSession.mockReturnValue({
        data: { user: { email: 'ada@example.com', id: 'user_ada' } },
        isPending: false,
        error: null,
      });

      render(<OAuthAuthorizePage />);

      expect(await screen.findByText('Raycast on this device')).toBeInTheDocument();
    });

    it('does not show an opaque client identifier while metadata loads', () => {
      metadataGet.mockImplementation(() => new Promise<never>(() => undefined));
      window.history.replaceState(
        null,
        '',
        '/oauth/authorize?sig=abc123&client_id=GboxfbkXBGdnIaNfYNOiAAyNhERqLHJW' +
          '&redirect_uri=http%3A%2F%2F127.0.0.1%3A65056%2Fcallback&scope=work%3Aread',
      );
      useSession.mockReturnValue({
        data: { user: { email: 'ada@example.com', id: 'user_ada' } },
        isPending: false,
        error: null,
      });

      render(<OAuthAuthorizePage />);

      expect(
        screen.getByRole('heading', { name: 'An app is requesting access to Docket' }),
      ).toBeInTheDocument();
      expect(screen.queryByText('GboxfbkXBGdnIaNfYNOiAAyNhERqLHJW')).toBeNull();
    });

    it('replaces an expired consent link with Codex recovery instructions', async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 400 });
      renderSignedRequest();

      fireEvent.click(await screen.findByRole('button', { name: 'Allow access' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Connection link expired');
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Return to Codex and start the connection again. No access was granted.',
      );
      expect(screen.queryByRole('button', { name: 'Allow access' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Deny access' })).toBeNull();
    });

    it('keeps the decision controls available after a temporary failure', async () => {
      fetchMock.mockRejectedValue(new Error('offline'));
      renderSignedRequest();

      fireEvent.click(await screen.findByRole('button', { name: 'Allow access' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Docket could not finish the connection',
      );
      expect(screen.getByRole('button', { name: 'Allow access' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Deny access' })).toBeEnabled();
    });

    it('paints the request before the session read answers', async () => {
      // The same principle that governs first paint elsewhere in the app, applied here: render
      // whatever is statically known rather than gating it behind a fetch. Who is asking and what
      // they are asking for come from the URL, so both are known on the first paint. This screen
      // used to throw all of it away for a bare "Loading…" until `/get-session` returned. Only the
      // account row and the two decision buttons may wait on the session.
      window.history.replaceState(null, '', `/oauth/authorize${SIGNED_QUERY}`);
      useSession.mockReturnValue({ data: null, isPending: true, error: null });

      render(<OAuthAuthorizePage />);

      expect(
        screen.getByRole('heading', { name: /is requesting access to Docket/ }),
      ).toBeInTheDocument();
      expect(screen.getByText('Read your work')).toBeInTheDocument();
      expect(screen.getByText('Stay connected')).toBeInTheDocument();
      expect(screen.getByText('callback.example')).toBeInTheDocument();

      // …and the two things that genuinely need the session are held back rather than guessed at.
      expect(screen.getByText('Checking your account…')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Allow access' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Deny access' })).toBeDisabled();
    });

    it('does not show an opaque OAuth client identifier before metadata resolves', () => {
      // A desktop client identifies itself with a registered opaque id. The metadata request
      // supplies its human name asynchronously, so the first consent paint must not briefly
      // expose that implementation identifier to the person deciding whether to grant access.
      const opaqueClientId = 'GboxfbkXBGdnIaNfYNOiAAyNhERqLHJW';
      window.history.replaceState(
        null,
        '',
        `/oauth/authorize?sig=abc123&client_id=${opaqueClientId}&scope=work%3Aread`,
      );
      useSession.mockReturnValue({ data: null, isPending: true, error: null });

      render(<OAuthAuthorizePage />);

      expect(
        screen.getByRole('heading', { name: 'An app is requesting access to Docket' }),
      ).toBeInTheDocument();
      expect(screen.queryByText(opaqueClientId)).toBeNull();
    });

    it('keeps the decision reachable when the session read fails outright', async () => {
      // `unreachable` shares the pending treatment: the read is still retrying, and abandoning a
      // consent grant over one failed request is exactly the wrong response.
      window.history.replaceState(null, '', `/oauth/authorize${SIGNED_QUERY}`);
      useSession.mockReturnValue({ data: null, isPending: false, error: { status: 500 } });

      render(<OAuthAuthorizePage />);

      expect(screen.getByText('Read your work')).toBeInTheDocument();
      expect(replace).not.toHaveBeenCalled();
    });

    it('withholds the verified-domain claim when the server returned no metadata', async () => {
      // `metadataGet` resolves `{ ok: false }` by default. Without server-validated metadata the
      // host is just an attacker-supplied string that happens to parse, and calling it verified
      // on a consent screen is precisely the wrong thing to do.
      renderSignedRequest();

      await screen.findByRole('button', { name: 'Allow access' });
      expect(screen.queryByText('Verified domain')).not.toBeInTheDocument();
    });

    it('shows the verified domain once the server validates the client', async () => {
      metadataGet.mockResolvedValue({
        ok: true,
        json: async () => ({ name: 'Client Example', icon: null }),
      });

      renderSignedRequest();

      expect(await screen.findByText('Verified domain')).toBeInTheDocument();
      expect(screen.getByText('client.example')).toBeInTheDocument();
    });
  });

  describe('switching accounts', () => {
    it('offers no way to switch accounts until the session settles', () => {
      window.history.replaceState(null, '', `/oauth/authorize${SIGNED_QUERY}`);
      useSession.mockReturnValue({ data: null, isPending: true, error: null });

      render(<OAuthAuthorizePage />);

      expect(screen.queryByRole('button', { name: 'Not you? Switch account' })).toBeNull();
    });

    it('signs out of the shown account by id when "Not you?" is clicked', async () => {
      renderSignedRequest();
      const assignments = mockLocationForHrefCapture('/oauth/authorize', window.location.search);

      fireEvent.click(await screen.findByRole('button', { name: 'Not you? Switch account' }));

      await waitFor(() => {
        expect(signOut).toHaveBeenCalledWith('user_ada');
      });
      // A hard navigation back to sign-in with this exact request preserved, not just a call to
      // signOut with no follow-through — the resume only works if the browser actually leaves.
      await waitFor(() => {
        expect(assignments).toContain(
          signInReturnPath(`/oauth/authorize${window.location.search}`),
        );
      });
    });

    it('resumes the same request after a switch triggered by another tab ("owner-changed")', async () => {
      // `signOut`'s outcome can be 'owner-changed' as well as 'signed-out' — Better Auth reports
      // that when the account changed out from under this tab rather than through this control.
      // Both are "this tab's session no longer matches what it just showed" and must resume the
      // same request the same way; only 'failed' takes the different, recoverable-error branch.
      signOut.mockResolvedValue('owner-changed');
      renderSignedRequest();
      const assignments = mockLocationForHrefCapture('/oauth/authorize', window.location.search);

      fireEvent.click(await screen.findByRole('button', { name: 'Not you? Switch account' }));

      await waitFor(() => {
        expect(assignments).toContain(
          signInReturnPath(`/oauth/authorize${window.location.search}`),
        );
      });
    });

    it('shows a recoverable error and re-enables the control when sign-out fails', async () => {
      signOut.mockResolvedValue('failed');
      renderSignedRequest();

      fireEvent.click(await screen.findByRole('button', { name: 'Not you? Switch account' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Could not sign out');
      expect(screen.getByRole('button', { name: 'Not you? Switch account' })).toBeEnabled();
    });

    it('does not disturb the request being decided while a switch is in flight', async () => {
      // A person clicking "not you?" should still be looking at the exact request they started
      // with while the sign-out is in flight, not a screen that dropped it the instant the click
      // landed. Asserting immediately after the click (no intervening `await`) catches the state
      // right after Radix's synchronous updates but before `signOut`'s promise settles — the
      // previous version of this test never clicked the control at all, so it passed regardless
      // of whether the switch-account feature disturbed anything.
      renderSignedRequest();
      const assignments = mockLocationForHrefCapture('/oauth/authorize', window.location.search);

      fireEvent.click(await screen.findByRole('button', { name: 'Not you? Switch account' }));

      expect(screen.getByText('Read your work')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Allow access' })).toBeInTheDocument();

      // Let the in-flight signOut settle so it doesn't fire mid-cleanup or leak into the next test.
      await waitFor(() => {
        expect(assignments).toContain(
          signInReturnPath(`/oauth/authorize${window.location.search}`),
        );
      });
    });
  });
});
