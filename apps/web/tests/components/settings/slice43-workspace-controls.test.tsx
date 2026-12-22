import { ActorId, OrganizationId, RoleId } from '@docket/identity-access/ids';
import { chooseEntity } from '../../support/pickers';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const grantsGetMock = vi.fn();
const grantsPostMock = vi.fn();
const grantsDeleteMock = vi.fn();
const membersGetMock = vi.fn();
const membersPostMock = vi.fn();
const billingExportPostMock = vi.fn();
const teamMemberPutMock = vi.fn();
const teamMemberDeleteMock = vi.fn();
const externalActorsGetMock = vi.fn();
const externalActorsPatchMock = vi.fn();
const streamLinkPostMock = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    v1: {
      orgs: {
        ':orgId': {
          grants: {
            $get: (...args: unknown[]) => grantsGetMock(...args),
            $post: (...args: unknown[]) => grantsPostMock(...args),
            ':grantId': {
              $delete: (...args: unknown[]) => grantsDeleteMock(...args),
            },
          },
          members: {
            $get: (...args: unknown[]) => membersGetMock(...args),
            $post: (...args: unknown[]) => membersPostMock(...args),
          },
          billing: {
            export: {
              $post: (...args: unknown[]) => billingExportPostMock(...args),
            },
          },
          teams: {
            ':teamId': {
              members: {
                ':actorId': {
                  $put: (...args: unknown[]) => teamMemberPutMock(...args),
                  $delete: (...args: unknown[]) => teamMemberDeleteMock(...args),
                },
              },
            },
          },
          integrations: {
            ':id': {
              'external-actors': {
                $get: (...args: unknown[]) => externalActorsGetMock(...args),
                ':externalActorId': {
                  $patch: (...args: unknown[]) => externalActorsPatchMock(...args),
                },
              },
            },
          },
          stream: {
            ':eventId': {
              link: {
                $post: (...args: unknown[]) => streamLinkPostMock(...args),
              },
            },
          },
        },
      },
    },
  },
}));

import { AddPersonCard } from '../../../src/components/settings/add-person-card';
import { ExternalActorsMappingSection } from '../../../src/components/settings/external-actors-mapping-section';
import { WorkspaceDataExportCard } from '../../../src/components/settings/workspace-data-export-card';
import { WorkspaceGrantsSection } from '../../../src/components/settings/workspace-grants-section';
import { StreamEventLinkControl } from '../../../src/components/stream/stream-event-link-control';
import { TeamMemberManager } from '../../../src/components/team-detail/team-member-manager';

interface WrapperProps {
  readonly children: ReactNode;
}

function makeWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return function TestWrapper({ children }: WrapperProps) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function okResponse<T>(data: T) {
  return {
    ok: true,
    status: 200,
    headers: new Headers(),
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

const ACTOR_ID_1 = ActorId.parse('01ARZ3NDEKTSV4RRFFQ69G5FAV');
const ACTOR_ID_2 = ActorId.parse('01ARZ3NDEKTSV4RRFFQ69G5FAW');
const ROLE_ID_MEMBER = RoleId.parse('01ARZ3NDEKTSV4RRFFQ69G5FAX');
const ORG_ID_1 = OrganizationId.parse('01ARZ3NDEKTSV4RRFFQ69G5FAY');

describe('Slice 4.3 workspace UI controls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    grantsGetMock.mockResolvedValue(okResponse({ items: [] }));
    grantsPostMock.mockResolvedValue(
      okResponse({
        id: 'grant-1',
        organizationId: 'org-1',
        subjectKind: 'actor',
        subjectId: ACTOR_ID_1,
        resourceKind: 'organization',
        resourceId: 'org-1',
        capabilities: ['contribute'],
        effect: 'deny',
        cascades: true,
        visibilityOverride: null,
        visibility: 'private',
        expiresAt: null,
        createdAt: '2026-11-26T00:00:00.000Z',
      }),
    );
    membersGetMock.mockResolvedValue(
      okResponse({
        items: [
          {
            actorId: ACTOR_ID_1,
            organizationId: 'org-1',
            displayName: 'Ada Lovelace',
            avatar: null,
            status: 'active',
            roleId: ROLE_ID_MEMBER,
            userId: 'user-1',
            createdAt: '2026-11-26T00:00:00.000Z',
          },
        ],
      }),
    );
    membersPostMock.mockResolvedValue(
      okResponse({
        actorId: 'actor-vol',
        organizationId: 'org-1',
        displayName: 'Sam Volunteer',
        avatar: null,
        status: 'active',
        roleId: ROLE_ID_MEMBER,
        userId: null,
        createdAt: '2026-11-26T00:00:00.000Z',
      }),
    );
    billingExportPostMock.mockResolvedValue(okResponse({ status: 'ready' }));
    teamMemberPutMock.mockResolvedValue(okResponse({ actorId: ACTOR_ID_1, role: 'member' }));
    teamMemberDeleteMock.mockResolvedValue(okResponse({ teamId: 'team-1', actorId: ACTOR_ID_2 }));
    externalActorsGetMock.mockResolvedValue(
      okResponse({
        items: [
          {
            id: 'ext-1',
            externalId: 'lin-user-1',
            email: 'ada@external.test',
            displayName: 'External Ada',
            avatarUrl: null,
            actorId: null,
            matchedBy: null,
            ignoredAt: null,
          },
        ],
      }),
    );
    externalActorsPatchMock.mockResolvedValue(okResponse({ id: 'ext-1', actorId: ACTOR_ID_1 }));
    streamLinkPostMock.mockResolvedValue(okResponse({ id: 'ev-1' }));
  });

  it('submits an explicit deny override from WorkspaceGrantsSection', async () => {
    render(
      <WorkspaceGrantsSection
        orgId="org-1"
        canManage
        members={[
          {
            actorId: ACTOR_ID_1,
            organizationId: ORG_ID_1,
            displayName: 'Ada Lovelace',
            avatar: null,
            status: 'active',
            roleId: ROLE_ID_MEMBER,
            userId: 'user-1',
            createdAt: '2026-11-26T00:00:00.000Z',
          },
        ]}
      />,
      { wrapper: makeWrapper() },
    );

    const effectSelect = screen.getByLabelText('Effect');
    fireEvent.change(effectSelect, { target: { value: 'deny' } });
    fireEvent.change(screen.getByLabelText('Capability'), { target: { value: 'contribute' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save override' }));

    await waitFor(() => {
      expect(grantsPostMock).toHaveBeenCalledWith({
        param: { orgId: 'org-1' },
        json: {
          subjectKind: 'actor',
          subjectId: ACTOR_ID_1,
          resourceKind: 'organization',
          resourceId: 'org-1',
          capabilities: ['contribute'],
          effect: 'deny',
        },
      });
    });
  });

  it('adds an accountless person via AddPersonCard', async () => {
    render(
      <AddPersonCard
        orgId="org-1"
        defaultRoleId={ROLE_ID_MEMBER}
        roleOptions={[{ id: ROLE_ID_MEMBER, key: 'member' }]}
      />,
      { wrapper: makeWrapper() },
    );

    fireEvent.change(screen.getByPlaceholderText('Full name'), {
      target: { value: 'Sam Volunteer' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add person' }));

    await waitFor(() => {
      expect(membersPostMock).toHaveBeenCalledWith({
        param: { orgId: 'org-1' },
        json: { displayName: 'Sam Volunteer', roleId: ROLE_ID_MEMBER },
      });
    });
  });

  it('prepares workspace billing export and reveals download link', async () => {
    render(<WorkspaceDataExportCard orgId="org-1" isPersonal={false} canManageBilling />, {
      wrapper: makeWrapper(),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Prepare workspace export' }));

    await waitFor(() => {
      expect(billingExportPostMock).toHaveBeenCalledWith({ param: { orgId: 'org-1' } });
      expect(screen.getByRole('link', { name: 'Download workspace archive' })).toHaveAttribute(
        'href',
        '/api/v1/orgs/org-1/billing/export/file',
      );
    });
  });

  it('adds and removes team members via TeamMemberManager', async () => {
    render(
      <TeamMemberManager
        orgId="org-1"
        teamId="team-1"
        members={[
          {
            actorId: ACTOR_ID_2,
            displayName: 'Bob Member',
            avatar: null,
            title: null,
            role: 'member',
            openTaskCount: 0,
          },
        ]}
      />,
      { wrapper: makeWrapper() },
    );

    await waitFor(() => {
      expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add to team' }));
    await waitFor(() => {
      expect(teamMemberPutMock).toHaveBeenCalledWith({
        param: { orgId: 'org-1', teamId: 'team-1', actorId: ACTOR_ID_1 },
        json: { role: 'member' },
      });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove Bob Member from team' }));
    await waitFor(() => {
      expect(teamMemberDeleteMock).toHaveBeenCalledWith({
        param: { orgId: 'org-1', teamId: 'team-1', actorId: ACTOR_ID_2 },
      });
    });
  });

  it('maps external actors to workspace members and links stream events to tasks', async () => {
    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <ExternalActorsMappingSection orgId="org-1" integrationId="int-1" />
        <StreamEventLinkControl orgId="org-1" eventId="ev-1" />
      </Wrapper>,
    );

    const mapSelect = await screen.findByLabelText('Map External Ada');
    chooseEntity(mapSelect, ACTOR_ID_1);

    await waitFor(() => {
      expect(externalActorsPatchMock).toHaveBeenCalledWith({
        param: { orgId: 'org-1', id: 'int-1', externalActorId: 'ext-1' },
        json: { actorId: ACTOR_ID_1 },
      });
    });

    fireEvent.change(screen.getByPlaceholderText('Task ID'), { target: { value: 'task-9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Link task' }));

    await waitFor(() => {
      expect(streamLinkPostMock).toHaveBeenCalledWith({
        param: { orgId: 'org-1', eventId: 'ev-1' },
        json: { taskId: 'task-9' },
      });
    });
  });
});
