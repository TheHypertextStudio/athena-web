import '@testing-library/jest-dom/vitest';

import { TooltipProvider } from '@docket/ui/primitives';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getProfile, getConfig, authFetch } = vi.hoisted(() => ({
  getProfile: vi.fn(),
  getConfig: vi.fn(),
  authFetch: vi.fn(),
}));

vi.mock('../../../src/lib/auth-client', () => ({ authClient: { $fetch: authFetch } }));

vi.mock('../../../src/lib/api', () => ({
  api: {
    v1: {
      config: { $get: getConfig },
      me: { account: { profile: { $get: getProfile } } },
    },
  },
}));

import { ProfileUsername } from '../../../src/components/settings/profile-username';

/** A JSON response like the API's. */
function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
}

interface Setup {
  readonly did: string | null;
  readonly handle: string | null;
  readonly claimedHandle?: string | null;
  readonly server: string | null;
  readonly atprotoOn: boolean;
}

function setup({ did, handle, claimedHandle = handle, server, atprotoOn }: Setup): void {
  getProfile.mockResolvedValue(
    json({
      name: 'Ada',
      email: 'ada@docket.test',
      image: null,
      memberSince: '2026-01-01T00:00:00Z',
      handle,
      claimedHandle,
      did,
      server,
    }),
  );
  getConfig.mockResolvedValue(json({ oauthProviders: atprotoOn ? ['atproto'] : [] }));
}

function wrapper(): ({ children }: { children: ReactNode }) => JSX.Element {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>{children}</TooltipProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  getProfile.mockReset();
  getConfig.mockReset();
  authFetch.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('ProfileUsername', () => {
  it('shows the username in a read-only field with Copy, and the server they sign in through', async () => {
    setup({
      did: 'did:plc:ada',
      handle: 'ada.example.com',
      server: 'pds.example.org',
      atprotoOn: true,
    });
    render(<ProfileUsername />, { wrapper: wrapper() });

    const field = await screen.findByDisplayValue('@ada.example.com');
    expect(field).toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: 'Copy username' })).toBeInTheDocument();
    expect(screen.getByText(/Signs in through/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'pds.example.org' })).toHaveAttribute(
      'href',
      'https://pds.example.org',
    );
    // The DID is the account itself: it is never swapped from here and never shown.
    expect(screen.queryByRole('button', { name: /Use your ATProto/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/did:plc/)).not.toBeInTheDocument();
  });

  it('still shows the username when it stops pointing back, says so plainly, and links the fix', async () => {
    setup({
      did: 'did:plc:ada',
      handle: null,
      claimedHandle: 'ada.example.com',
      server: 'pds.example.org',
      atprotoOn: true,
    });
    render(<ProfileUsername />, { wrapper: wrapper() });

    expect(await screen.findByDisplayValue('@ada.example.com')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This username no longer points to your account, so people can’t find you by it.',
    );
    expect(screen.getByDisplayValue('@ada.example.com')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('link', { name: 'Fix it on pds.example.org' })).toHaveAttribute(
      'href',
      'https://pds.example.org',
    );
  });

  it('points an account with no handle at all to its server to choose one', async () => {
    setup({ did: 'did:plc:ada', handle: null, server: 'pds.example.org', atprotoOn: true });
    render(<ProfileUsername />, { wrapper: wrapper() });

    expect(await screen.findByText(/Choose a username/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('No username')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Copy username' })).not.toBeInTheDocument();
  });

  it('shows the identity even where ATProto sign-in is off', async () => {
    setup({ did: 'did:plc:ada', handle: 'ada.example.com', server: null, atprotoOn: false });
    render(<ProfileUsername />, { wrapper: wrapper() });

    expect(await screen.findByDisplayValue('@ada.example.com')).toBeInTheDocument();
    expect(screen.queryByText(/Signs in through/)).not.toBeInTheDocument();
  });

  it('explains ATProto accounts in a tooltip that links to the help article', async () => {
    setup({ did: 'did:plc:ada', handle: 'ada.example.com', server: null, atprotoOn: true });
    render(<ProfileUsername />, { wrapper: wrapper() });

    fireEvent.click(await screen.findByRole('button', { name: 'About ATProto accounts' }));
    expect(await screen.findByRole('link', { name: 'Learn more' })).toHaveAttribute(
      'href',
      'https://clearthedocket.com/docs/guides/manage/atproto-accounts',
    );
  });

  it('lets an account without a DID use its ATProto account, in place', async () => {
    setup({ did: null, handle: null, server: null, atprotoOn: true });
    render(<ProfileUsername />, { wrapper: wrapper() });

    fireEvent.click(await screen.findByRole('button', { name: 'Use your ATProto account' }));
    expect(screen.getByRole('form', { name: 'Use your ATProto account' })).toBeInTheDocument();
    expect(screen.getByText('Like you.bsky.social')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByRole('form', { name: 'Use your ATProto account' }),
    ).not.toBeInTheDocument();
  });

  it('attaches the ATProto account on arrival from sign-in, and says why when it cannot', async () => {
    window.history.replaceState(null, '', '/settings/profile?atproto=adopt');
    authFetch.mockResolvedValue({ error: { code: 'ATPROTO_ACCOUNT_IN_USE' } });
    setup({ did: null, handle: null, server: null, atprotoOn: true });
    try {
      render(<ProfileUsername />, { wrapper: wrapper() });
      expect(
        await screen.findByText('That ATProto account already has its own Docket account.'),
      ).toBeInTheDocument();
      expect(authFetch).toHaveBeenCalledWith('/atproto/pending/adopt', {
        method: 'POST',
        body: {},
      });
      expect(window.location.search).toBe('');
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('is absent when ATProto sign-in is off and the account has no DID', async () => {
    setup({ did: null, handle: null, server: null, atprotoOn: false });
    const { container } = render(<ProfileUsername />, { wrapper: wrapper() });

    await vi.waitFor(() => {
      expect(getProfile).toHaveBeenCalled();
      expect(getConfig).toHaveBeenCalled();
      expect(container.querySelector('[data-testid="profile-username"]')).toBeNull();
      expect(container.querySelector('.animate-pulse, [data-slot="skeleton"]')).toBeNull();
    });
  });
});
