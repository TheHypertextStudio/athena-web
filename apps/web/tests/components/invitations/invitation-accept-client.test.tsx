import '@testing-library/jest-dom/vitest';

import { Toaster, dismissAllNotices } from '@docket/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { problemResponse } from '../../support/query';

const {
  invitationGet,
  acceptancePost,
  fetchOrgs,
  routerPush,
  signOutAndPurge,
  sessionUser,
  appParams,
} = vi.hoisted(() => ({
  fetchOrgs: vi.fn(),
  signOutAndPurge: vi.fn(),
  sessionUser: { id: 'user-1', name: 'Invitee', email: 'Invitee@acme.test' },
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

vi.mock('../../../src/lib/org-collection-pages', () => ({ fetchAllOrganizations: fetchOrgs }));

vi.mock('../../../src/lib/auth-client', () => ({
  useSession: () => ({ data: { user: sessionUser } }),
}));

vi.mock('../../../src/lib/sign-out', () => ({
  SignOutCleanupError: class extends Error {},
  signOutAndPurge,
}));

vi.mock('../../../src/app/(app)/today/page', () => ({ default: () => <p>Today page</p> }));

import { AuthenticationInterlockProvider } from '../../../src/components/authentication-interlock';
import InvitationAcceptClient from '../../../src/app/(app)/invitations/[token]/invitation-accept-client';

function okResponse<T>(body: T) {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

const ORG_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAW';

/** A pending invitation to Acme Corp for the signed-in person, with any fields replaced. */
function preview(overrides: Record<string, unknown> = {}) {
  return okResponse({
    id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
    organizationId: ORG_ID,
    organizationName: 'Acme Corp',
    organizationAvatar: null,
    organizationPurpose: 'Build better anvils',
    invitedBy: { displayName: 'Maya Chen', avatar: null },
    people: [
      { displayName: 'Maya Chen', avatar: null },
      { displayName: 'Theo Park', avatar: null },
    ],
    peopleCount: 6,
    email: 'invitee@acme.test',
    roleId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
    roleName: 'Member',
    asGuest: false,
    status: 'pending',
    expiresAt: '2030-01-01T00:00:00.000Z',
    ...overrides,
  });
}

function wrapper(): ({ children }: { children: ReactNode }) => JSX.Element {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }) => (
    <QueryClientProvider client={client}>
      <AuthenticationInterlockProvider>{children}</AuthenticationInterlockProvider>
      <Toaster />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  appParams.token = 'tok-abc';
  invitationGet.mockReset();
  acceptancePost.mockReset();
  routerPush.mockReset();
  signOutAndPurge.mockReset();
  signOutAndPurge.mockResolvedValue(undefined);
  fetchOrgs.mockReset();
  fetchOrgs.mockResolvedValue(okResponse({ items: [{ id: 'org-own' }] }));
  sessionUser.email = 'Invitee@acme.test';
});

afterEach(() => {
  dismissAllNotices();
  cleanup();
});

describe('InvitationAcceptClient', () => {
  it('says who invited you to what, and opens the workspace after acceptance', async () => {
    invitationGet.mockResolvedValue(preview({ asGuest: true }));
    acceptancePost.mockResolvedValue(
      okResponse({
        actorId: '01ARZ3NDEKTSV4RRFFQ69G5FAY',
        organizationId: ORG_ID,
        displayName: 'Invitee',
        avatar: null,
        status: 'active',
        roleId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
        userId: 'user-1',
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
    );

    render(<InvitationAcceptClient />, { wrapper: wrapper() });

    expect(
      await screen.findByRole('heading', { name: 'Maya Chen invited you to Acme Corp' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Build better anvils')).toBeInTheDocument();
    expect(screen.getByText('Maya, Theo and 4 others')).toBeInTheDocument();
    expect(screen.getByText(/join as a guest/)).toBeInTheDocument();
    // The same address in different letter case is the same person.
    expect(screen.queryByText(/signed in as/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Join workspace' }));

    await waitFor(() => {
      expect(acceptancePost).toHaveBeenCalledWith({ param: { token: 'tok-abc' } });
      expect(routerPush).toHaveBeenCalledWith(`/orgs/${ORG_ID}/my-work`);
    });
  });

  it('names both addresses for a different account, and switches back to this invitation', async () => {
    sessionUser.email = 'personal@home.test';
    invitationGet.mockResolvedValue(preview());

    render(<InvitationAcceptClient />, { wrapper: wrapper() });

    expect(await screen.findByText('personal@home.test')).toBeInTheDocument();
    expect(screen.getByText('This was sent to invitee@acme.test')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join workspace' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Switch account' }));
    expect(signOutAndPurge).toHaveBeenCalledWith(
      expect.anything(),
      'user-1',
      '/sign-in?callbackURL=%2Finvitations%2Ftok-abc',
    );
  });

  it('explains when switching account could not sign out', async () => {
    sessionUser.email = 'personal@home.test';
    invitationGet.mockResolvedValue(preview());
    signOutAndPurge.mockRejectedValue(new Error('offline'));

    render(<InvitationAcceptClient />, { wrapper: wrapper() });
    fireEvent.click(await screen.findByRole('button', { name: 'Switch account' }));

    expect(await screen.findByText('Sign-out could not finish')).toBeInTheDocument();
  });

  it.each(['pending', 'accepted'])(
    'opens the workspace for a member whose invitation is %s',
    async (status) => {
      fetchOrgs.mockResolvedValue(okResponse({ items: [{ id: ORG_ID }] }));
      invitationGet.mockResolvedValue(preview({ status }));

      render(<InvitationAcceptClient />, { wrapper: wrapper() });
      fireEvent.click(await screen.findByRole('button', { name: 'Open workspace' }));

      expect(routerPush).toHaveBeenCalledWith(`/orgs/${ORG_ID}/my-work`);
      expect(screen.queryByRole('button', { name: 'Join workspace' })).not.toBeInTheDocument();
    },
  );

  it.each([
    ['accepted', 'Your invitation to Acme Corp was already used'],
    ['expired', 'Your invitation to Acme Corp has expired'],
    ['revoked', 'Your invitation to Acme Corp was canceled'],
  ])('says so when the invitation is %s', async (status, title) => {
    invitationGet.mockResolvedValue(preview({ status }));

    render(<InvitationAcceptClient />, { wrapper: wrapper() });

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByText('Ask Maya Chen for a new one.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join workspace' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go to Today' }));
    expect(routerPush).toHaveBeenCalledWith('/today');
  });

  it('opens over Today for someone with a workspace, who can dismiss it', async () => {
    invitationGet.mockResolvedValue(preview());

    render(<InvitationAcceptClient />, { wrapper: wrapper() });

    expect(
      await screen.findByRole('dialog', { name: 'Maya Chen invited you to Acme Corp' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Today page')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(routerPush).toHaveBeenCalledWith('/today');
  });

  it('does not send someone with no workspace away on a stray Escape', async () => {
    fetchOrgs.mockResolvedValue(okResponse({ items: [] }));
    invitationGet.mockResolvedValue(preview());

    render(<InvitationAcceptClient />, { wrapper: wrapper() });

    const dialog = await screen.findByRole('dialog', {
      name: 'Maya Chen invited you to Acme Corp',
    });
    // A stray Escape must not send an invited person to create a workspace of their own.
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(routerPush).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(routerPush).toHaveBeenCalledWith('/onboarding');
  });

  it('still reads well when the inviter has left and nobody else is there', async () => {
    invitationGet.mockResolvedValue(
      preview({ invitedBy: null, organizationPurpose: null, people: [], peopleCount: 0 }),
    );

    render(<InvitationAcceptClient />, { wrapper: wrapper() });

    expect(
      await screen.findByRole('heading', { name: 'You’re invited to Acme Corp' }),
    ).toBeInTheDocument();
    expect(screen.getByText('You’ll join as a member.')).toBeInTheDocument();
  });

  it('offers setup to someone with no workspace whose link does not exist', async () => {
    fetchOrgs.mockResolvedValue(okResponse({ items: [] }));
    invitationGet.mockResolvedValue(problemResponse('no row', 404, 'not_found'));

    render(<InvitationAcceptClient />, { wrapper: wrapper() });

    expect(await screen.findByText('Invitation not found')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Create a workspace' }));
    expect(routerPush).toHaveBeenCalledWith('/onboarding');
  });

  it('shows app-owned failure copy and rereads the invitation when joining fails', async () => {
    invitationGet.mockResolvedValueOnce(preview());
    invitationGet.mockResolvedValue(preview({ status: 'revoked' }));
    acceptancePost.mockResolvedValue(problemResponse('raw secret db failure', 409, 'conflict'));

    render(<InvitationAcceptClient />, { wrapper: wrapper() });
    fireEvent.click(await screen.findByRole('button', { name: 'Join workspace' }));

    expect(
      await screen.findByText('Your invitation to Acme Corp was canceled'),
    ).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/raw secret db failure/);
  });
});
