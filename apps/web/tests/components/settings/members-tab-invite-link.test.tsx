import '@testing-library/jest-dom/vitest';

import { assertDefined } from '@docket/test-utils';
import { Toaster, dismissAllNotices } from '@docket/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { membersGet, rolesGet, invitationsGet, invitationsPost } = vi.hoisted(() => ({
  membersGet: vi.fn(),
  rolesGet: vi.fn(),
  invitationsGet: vi.fn(),
  invitationsPost: vi.fn(),
}));

vi.mock('../../../src/lib/auth-client', () => ({
  useSession: () => ({
    data: { user: { id: 'user-owner', email: 'owner@acme.test', name: 'Owner' } },
  }),
}));

vi.mock('../../../src/lib/api', () => ({
  api: {
    v1: {
      orgs: {
        ':orgId': {
          members: {
            $get: membersGet,
            ':actorId': { $patch: vi.fn(), $delete: vi.fn() },
            invitations: {
              $get: invitationsGet,
              $post: invitationsPost,
              ':id': { $delete: vi.fn() },
            },
          },
          roles: { $get: rolesGet },
        },
      },
    },
  },
}));

import { MembersTab } from '../../../src/components/settings/members-tab';

function okPage<T>(items: T[]) {
  return { ok: true, status: 200, json: () => Promise.resolve({ items, total: items.length }) };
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

const ORG_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const OWNER_ROLE = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const MEMBER_ROLE = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const ACTOR_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAY';

beforeEach(() => {
  membersGet.mockResolvedValue(
    okPage([
      {
        actorId: ACTOR_ID,
        organizationId: ORG_ID,
        displayName: 'Owner',
        avatar: null,
        status: 'active',
        roleId: OWNER_ROLE,
        userId: 'user-owner',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]),
  );
  rolesGet.mockResolvedValue(
    okPage([
      { id: OWNER_ROLE, organizationId: ORG_ID, key: 'owner', name: 'Owner', isSystem: true },
      { id: MEMBER_ROLE, organizationId: ORG_ID, key: 'member', name: 'Member', isSystem: true },
    ]),
  );
  invitationsGet.mockResolvedValue(okPage([]));
  invitationsPost.mockResolvedValue({
    ok: true,
    status: 201,
    json: () =>
      Promise.resolve({
        id: '01ARZ3NDEKTSV4RRFFQ69G5FAZ',
        organizationId: ORG_ID,
        email: 'teammate@acme.test',
        roleId: MEMBER_ROLE,
        asGuest: false,
        status: 'pending',
        invitedBy: ACTOR_ID,
        expiresAt: '2030-01-01T00:00:00.000Z',
        createdAt: '2026-01-01T00:00:00.000Z',
        acceptedAt: null,
        inviteUrl: 'https://docket.test/invitations/tok-123',
      }),
  });
});

afterEach(() => {
  dismissAllNotices();
  cleanup();
  vi.clearAllMocks();
});

describe('MembersTab invite link sharing', () => {
  it('surfaces a copyable invitation URL after sending an invitation', async () => {
    render(<MembersTab orgId={ORG_ID} />, { wrapper: wrapper() });

    const emailInput = await screen.findByLabelText(/email/i);
    fireEvent.change(emailInput, { target: { value: 'teammate@acme.test' } });
    fireEvent.submit(assertDefined(emailInput.closest('form')));

    expect(
      await screen.findByText('Invitation link ready for teammate@acme.test'),
    ).toBeInTheDocument();
    expect(screen.getByText('https://docket.test/invitations/tok-123')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Copy invite link' })).toBeInTheDocument();
    });
  });
});
