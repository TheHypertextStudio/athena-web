import '@testing-library/jest-dom/vitest';

import { Toaster, dismissAllNotices } from '@docket/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { problemResponse } from '../../support/query';

const { invitationGet, acceptancePost, routerPush, appParams } = vi.hoisted(() => ({
  invitationGet: vi.fn(),
  acceptancePost: vi.fn(),
  routerPush: vi.fn(),
  appParams: { token: 'tok-abc' },
}));

vi.mock('../../../src/lib/api', () => ({
  api: {
    v1: {
      invitations: {
        ':token': {
          $get: invitationGet,
          acceptance: { $post: acceptancePost },
        },
      },
    },
  },
}));

vi.mock('../../../src/lib/app-location', () => ({
  useAppLocation: () => ({
    pathname: `/invitations/${appParams.token}`,
    params: { token: appParams.token },
    searchParams: new URLSearchParams(),
  }),
}));

vi.mock('../../../src/lib/interactions/navigation', () => ({
  useAppRouter: () => ({ push: routerPush, replace: vi.fn(), back: vi.fn(), requestedHref: null }),
}));

import InvitationAcceptClient from '../../../src/app/(app)/invitations/[token]/invitation-accept-client';

function okResponse<T>(body: T) {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

function wrapper(): ({ children }: { children: ReactNode }) => JSX.Element {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }) => (
    <QueryClientProvider client={client}>
      {children}
      <Toaster />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  appParams.token = 'tok-abc';
  invitationGet.mockReset();
  acceptancePost.mockReset();
  routerPush.mockReset();
});

afterEach(() => {
  dismissAllNotices();
  cleanup();
});

describe('InvitationAcceptClient', () => {
  it('previews a pending invitation and navigates to the workspace after acceptance', async () => {
    invitationGet.mockResolvedValue(
      okResponse({
        id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
        organizationId: '01ARZ3NDEKTSV4RRFFQ69G5FAW',
        organizationName: 'Acme Corp',
        email: 'invitee@acme.test',
        roleId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
        roleName: 'Member',
        asGuest: true,
        status: 'pending',
        expiresAt: '2030-01-01T00:00:00.000Z',
      }),
    );
    acceptancePost.mockResolvedValue(
      okResponse({
        actorId: '01ARZ3NDEKTSV4RRFFQ69G5FAY',
        organizationId: '01ARZ3NDEKTSV4RRFFQ69G5FAW',
        displayName: 'Invitee',
        avatar: null,
        status: 'active',
        roleId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
        userId: 'user-1',
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
    );

    render(<InvitationAcceptClient />, { wrapper: wrapper() });

    expect(await screen.findByText('Acme Corp')).toBeInTheDocument();
    expect(screen.getByText('Guest')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));

    await waitFor(() => {
      expect(acceptancePost).toHaveBeenCalledWith({ param: { token: 'tok-abc' } });
      expect(routerPush).toHaveBeenCalledWith('/orgs/01ARZ3NDEKTSV4RRFFQ69G5FAW/my-work');
    });
  });

  it('shows expired notice and hides the accept button when the invite expired', async () => {
    invitationGet.mockResolvedValue(
      okResponse({
        id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
        organizationId: '01ARZ3NDEKTSV4RRFFQ69G5FAW',
        organizationName: 'Acme Corp',
        email: 'invitee@acme.test',
        roleId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
        roleName: 'Member',
        asGuest: false,
        status: 'expired',
        expiresAt: '2020-01-01T00:00:00.000Z',
      }),
    );

    render(<InvitationAcceptClient />, { wrapper: wrapper() });

    expect(await screen.findByText('Invitation expired')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept invitation' })).not.toBeInTheDocument();
  });

  it('surfaces app-owned failure copy if acceptance fails', async () => {
    invitationGet.mockResolvedValue(
      okResponse({
        id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
        organizationId: '01ARZ3NDEKTSV4RRFFQ69G5FAW',
        organizationName: 'Acme Corp',
        email: 'invitee@acme.test',
        roleId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
        roleName: 'Member',
        asGuest: false,
        status: 'pending',
        expiresAt: '2030-01-01T00:00:00.000Z',
      }),
    );
    acceptancePost.mockResolvedValue(problemResponse('raw secret db failure', 409, 'conflict'));

    render(<InvitationAcceptClient />, { wrapper: wrapper() });
    fireEvent.click(await screen.findByRole('button', { name: 'Accept invitation' }));

    const alert = await screen.findByRole('alert');
    expect(alert).not.toHaveTextContent(/raw secret db failure/);
  });
});
