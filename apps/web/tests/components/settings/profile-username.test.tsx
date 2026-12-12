import '@testing-library/jest-dom/vitest';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getProfile, getIdentities, getConfig } = vi.hoisted(() => ({
  getProfile: vi.fn(),
  getIdentities: vi.fn(),
  getConfig: vi.fn(),
}));

vi.mock('../../../src/lib/api', () => ({
  api: {
    v1: {
      config: { $get: getConfig },
      me: { account: { profile: { $get: getProfile } }, identities: { $get: getIdentities } },
    },
  },
}));

import { ProfileUsername } from '../../../src/components/settings/profile-username';

/** A JSON response like the API's. */
function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
}

interface Setup {
  readonly handle: string | null;
  readonly linked: boolean;
  readonly atprotoOn: boolean;
}

function setup({ handle, linked, atprotoOn }: Setup): void {
  getProfile.mockResolvedValue(
    json({
      name: 'Ada',
      email: 'ada@example.com',
      image: null,
      memberSince: '2026-01-01T00:00:00Z',
      handle,
    }),
  );
  getIdentities.mockResolvedValue(
    json({
      items: linked
        ? [
            {
              accountId: 'did:plc:ada',
              provider: 'atproto',
              email: null,
              name: handle,
              picture: null,
              scopes: [],
              reauthorizationRequired: false,
              linkedAt: '2026-01-01T00:00:00Z',
              connectionCount: 0,
            },
          ]
        : [],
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
  getIdentities.mockReset();
  getConfig.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('ProfileUsername', () => {
  it('shows the verified handle with its @, and Change edits the row in place', async () => {
    setup({ handle: 'ada.example.com', linked: true, atprotoOn: true });
    render(<ProfileUsername />, { wrapper: wrapper() });

    expect(
      await screen.findByRole('button', { name: 'Copy username @ada.example.com' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    // The field takes the handle's place under the same label: no second label, note, or hint.
    expect(screen.getByRole('form', { name: 'Link an ATProto account' })).toBeInTheDocument();
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
    expect(screen.queryByText('@ada.example.com')).not.toBeInTheDocument();
    expect(screen.queryByText(/This replaces|Handle or server|Like you/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Link an ATProto account' })).not.toBeInTheDocument();
  });

  it('offers to add a username when nothing is linked', async () => {
    setup({ handle: null, linked: false, atprotoOn: true });
    render(<ProfileUsername />, { wrapper: wrapper() });

    fireEvent.click(await screen.findByRole('button', { name: 'Add a username' }));
    expect(screen.queryByText(/This replaces/)).not.toBeInTheDocument();
  });

  it('says when a linked handle stops verifying, and offers to link again', async () => {
    setup({ handle: null, linked: true, atprotoOn: true });
    render(<ProfileUsername />, { wrapper: wrapper() });

    expect(
      await screen.findByText('Your ATProto handle no longer points to this account.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Link again' }));
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
  });

  it('is absent when ATProto sign-in is off and nothing is linked', async () => {
    setup({ handle: null, linked: false, atprotoOn: false });
    const { container } = render(<ProfileUsername />, { wrapper: wrapper() });

    await vi.waitFor(() => {
      expect(getIdentities).toHaveBeenCalled();
      expect(container.querySelector('[data-testid="profile-username"]')).toBeNull();
      expect(container.querySelector('.animate-pulse, [data-slot="skeleton"]')).toBeNull();
    });
  });
});
