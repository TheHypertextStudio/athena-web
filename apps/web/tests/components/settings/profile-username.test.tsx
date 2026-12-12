import '@testing-library/jest-dom/vitest';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getProfile, getConfig } = vi.hoisted(() => ({
  getProfile: vi.fn(),
  getConfig: vi.fn(),
}));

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
  readonly server: string | null;
  readonly atprotoOn: boolean;
}

function setup({ did, handle, server, atprotoOn }: Setup): void {
  getProfile.mockResolvedValue(
    json({
      name: 'Ada',
      email: 'ada@docket.test',
      image: null,
      memberSince: '2026-01-01T00:00:00Z',
      handle,
      did,
      server,
    }),
  );
  getConfig.mockResolvedValue(json({ oauthProviders: atprotoOn ? ['atproto'] : [] }));
}

function wrapper(): ({ children }: { children: ReactNode }) => JSX.Element {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  getProfile.mockReset();
  getConfig.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('ProfileUsername', () => {
  it('shows the handle with its @ and the server that signs the person in, and nothing to change', async () => {
    setup({
      did: 'did:plc:ada',
      handle: 'ada.example.com',
      server: 'pds.example.org',
      atprotoOn: true,
    });
    render(<ProfileUsername />, { wrapper: wrapper() });

    expect(
      await screen.findByRole('button', { name: 'Copy username @ada.example.com' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'pds.example.org' })).toHaveAttribute(
      'href',
      'https://pds.example.org',
    );
    // The DID is the account itself: it is never swapped from here and never shown.
    expect(
      screen.queryByRole('button', { name: /Change|Use your ATProto/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/did:plc/)).not.toBeInTheDocument();
  });

  it('says when the handle stops verifying and points to the server to fix it', async () => {
    setup({ did: 'did:plc:ada', handle: null, server: 'pds.example.org', atprotoOn: true });
    render(<ProfileUsername />, { wrapper: wrapper() });

    expect(
      await screen.findByText(
        'Your handle no longer points to this account. Fix it on your server.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'pds.example.org' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows the identity even where ATProto sign-in is off', async () => {
    setup({ did: 'did:plc:ada', handle: 'ada.example.com', server: null, atprotoOn: false });
    render(<ProfileUsername />, { wrapper: wrapper() });

    expect(
      await screen.findByRole('button', { name: 'Copy username @ada.example.com' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Signs in through/)).not.toBeInTheDocument();
  });

  it('lets an account without a DID use its ATProto account, in place, after saying it is permanent', async () => {
    setup({ did: null, handle: null, server: null, atprotoOn: true });
    render(<ProfileUsername />, { wrapper: wrapper() });

    fireEvent.click(await screen.findByRole('button', { name: 'Use your ATProto account' }));
    expect(screen.getByRole('form', { name: 'Use your ATProto account' })).toBeInTheDocument();
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
    expect(screen.getByText(/can’t be changed later/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByRole('form', { name: 'Use your ATProto account' }),
    ).not.toBeInTheDocument();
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
