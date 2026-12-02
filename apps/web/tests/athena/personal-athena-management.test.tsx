import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

const mocks = vi.hoisted(() => ({
  connectionsGet: vi.fn(),
  connectionsPreview: vi.fn(),
  connectionsPost: vi.fn(),
  connectionsPatch: vi.fn(),
  connectionsReconnect: vi.fn(),
  connectionsDelete: vi.fn(),
  assignmentsGet: vi.fn(),
  assignmentsPost: vi.fn(),
  assignmentsPatch: vi.fn(),
  assignmentsDelete: vi.fn(),
  triggersGet: vi.fn(),
  triggersPost: vi.fn(),
  triggersPatch: vi.fn(),
  triggersDelete: vi.fn(),
  orgsGet: vi.fn(),
  eventSourceUrls: [] as string[],
}));

vi.mock('@/lib/api', () => ({
  api: {
    v1: {
      orgs: Object.assign(
        {
          $get: mocks.orgsGet,
          ':orgId': {
            sessions: { chat: { $get: vi.fn() } },
          },
        },
        {},
      ),
      me: {
        athena: {
          connections: Object.assign(
            {
              $get: mocks.connectionsGet,
              $post: mocks.connectionsPost,
              preview: { $post: mocks.connectionsPreview },
              ':id': {
                $patch: mocks.connectionsPatch,
                authorize: { $post: vi.fn() },
                reconnect: { $post: mocks.connectionsReconnect },
                $delete: mocks.connectionsDelete,
              },
            },
            {},
          ),
          assignments: Object.assign(
            {
              $get: mocks.assignmentsGet,
              $post: mocks.assignmentsPost,
              ':id': {
                $patch: mocks.assignmentsPatch,
                $delete: mocks.assignmentsDelete,
                triggers: Object.assign(
                  {
                    $get: mocks.triggersGet,
                    $post: mocks.triggersPost,
                    ':triggerId': {
                      $patch: mocks.triggersPatch,
                      $delete: mocks.triggersDelete,
                    },
                  },
                  {},
                ),
              },
            },
            {},
          ),
        },
      },
    },
  },
}));

import { PersonalAthenaAssignmentsSection } from '@/components/athena/personal-athena-assignments-section';
import { PersonalMcpConnectionsSection } from '@/components/athena/personal-mcp-connections-section';
import { AthenaJobCard } from '@/components/athena/athena-job-card';
import type { PersonalAthenaTransport } from '@/lib/athena/query-defs';
import { okResponse } from '../support/query';

class FakeEventSource {
  readonly url: string;
  onerror: (() => void) | null = null;
  constructor(url: string) {
    this.url = url;
    mocks.eventSourceUrls.push(url);
  }
  addEventListener(): void {
    // noop for test double
  }
  close(): void {
    // noop for test double
  }
}

function wrap(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.eventSourceUrls.length = 0;
  vi.stubGlobal('EventSource', FakeEventSource);

  mocks.orgsGet.mockResolvedValue(
    okResponse({
      items: [{ id: 'org_1', name: 'Acme', slug: 'acme', avatar: null, isPersonal: false }],
      nextCursor: null,
    }),
  );
  mocks.connectionsGet.mockResolvedValue(
    okResponse({
      items: [
        {
          id: 'pmcp_1',
          url: 'https://mcp.sunsama.com/mcp',
          name: 'Sunsama',
          alias: 'sunsama',
          authMode: 'none',
          status: 'connected',
          toolCount: 2,
          lastError: null,
          createdAt: '2026-11-25T10:00:00.000Z',
        },
      ],
    }),
  );
  mocks.connectionsReconnect.mockResolvedValue(
    okResponse({
      id: 'pmcp_1',
      url: 'https://mcp.sunsama.com/mcp',
      name: 'Sunsama',
      alias: 'sunsama',
      authMode: 'none',
      status: 'connected',
      toolCount: 2,
      lastError: null,
      createdAt: '2026-11-25T10:00:00.000Z',
    }),
  );
  mocks.assignmentsGet.mockResolvedValue(
    okResponse({
      items: [
        {
          id: 'assign_1',
          organizationId: 'org_1',
          entityType: 'task',
          entityId: 'tsk_1',
          objective: 'Watch blocker replies',
          status: 'active',
          activeSessionId: 'sess_1',
          pausedReason: null,
          createdAt: '2026-11-25T10:00:00.000Z',
          updatedAt: '2026-11-25T10:00:00.000Z',
        },
      ],
    }),
  );
  mocks.assignmentsPatch.mockResolvedValue(
    okResponse({
      id: 'assign_1',
      organizationId: 'org_1',
      entityType: 'task',
      entityId: 'tsk_1',
      objective: 'Watch blocker replies',
      status: 'paused',
      activeSessionId: 'sess_1',
      pausedReason: 'owner_paused',
      createdAt: '2026-11-25T10:00:00.000Z',
      updatedAt: '2026-11-25T10:00:00.000Z',
    }),
  );
  mocks.triggersGet.mockResolvedValue(
    okResponse({
      items: [
        {
          id: 'trig_1',
          assignmentId: 'assign_1',
          type: 'scheduled',
          eventKinds: [],
          scheduleMinutes: 60,
          cooldownMinutes: 5,
          enabled: true,
          lastTriggeredAt: null,
          nextRunAt: null,
          createdAt: '2026-11-25T10:00:00.000Z',
        },
      ],
    }),
  );
  mocks.triggersPost.mockResolvedValue(
    okResponse({
      id: 'trig_2',
      assignmentId: 'assign_1',
      type: 'scheduled',
      eventKinds: [],
      scheduleMinutes: 60,
      cooldownMinutes: 5,
      enabled: true,
      lastTriggeredAt: null,
      nextRunAt: null,
      createdAt: '2026-11-25T10:00:00.000Z',
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Personal Athena Management UI (Slice 4.2)', () => {
  it('lists and reconnects personal MCP connections', async () => {
    wrap(<PersonalMcpConnectionsSection />);

    expect(await screen.findByText('Sunsama')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));

    await waitFor(() => {
      expect(mocks.connectionsReconnect).toHaveBeenCalledWith({ param: { id: 'pmcp_1' } });
    });
  });

  it('lists personal assignments, pauses them, and creates triggers', async () => {
    wrap(<PersonalAthenaAssignmentsSection />);

    expect(await screen.findByText('Watch blocker replies')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() => {
      expect(mocks.assignmentsPatch).toHaveBeenCalledWith({
        param: { id: 'assign_1' },
        json: { status: 'paused' },
      });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Triggers' }));
    expect(await screen.findByText('Every 60 min')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add schedule trigger' }));
    await waitFor(() => {
      expect(mocks.triggersPost).toHaveBeenCalledTimes(1);
    });
  });

  it('subscribes to session SSE and decides personal proposal groups', async () => {
    const detail = {
      id: 'sess_prop',
      objective: 'Create follow-up tasks',
      status: 'awaiting_approval' as const,
      queueState: 'needs_you' as const,
      workspace: { id: 'org_1', name: 'Acme' },
      createdAt: '2026-11-25T10:00:00.000Z',
      updatedAt: '2026-11-25T10:00:00.000Z',
      activities: [],
    };
    const decideProposalGroup = vi.fn().mockResolvedValue(okResponse(detail));
    const transport: PersonalAthenaTransport = {
      pulse: vi.fn(),
      queue: vi.fn(),
      detail: vi.fn().mockResolvedValue(okResponse(detail)),
      activity: vi.fn(),
      create: vi.fn(),
      sendMessage: vi.fn(),
      decide: vi.fn(),
      lifecycle: vi.fn(),
      undoChange: vi.fn(),
      proposals: vi.fn().mockResolvedValue(
        okResponse([
          {
            proposalGroupId: 'grp_1',
            sessionId: 'sess_prop',
            items: [
              {
                activityId: 'act_1',
                tool: 'create_task',
                input: { title: 'Audit logs' },
                approvalStatus: 'proposed',
                ghost: { entityType: 'task', title: 'Audit logs' },
              },
            ],
          },
        ]),
      ),
      decideProposalGroup,
      editProposal: vi.fn().mockResolvedValue(okResponse({ ok: true })),
    };

    wrap(
      <AthenaJobCard
        job={{
          id: 'sess_prop',
          objective: 'Create follow-up tasks',
          status: 'awaiting_approval',
          queueState: 'needs_you',
          workspace: { id: 'org_1', name: 'Acme' },
          createdAt: '2026-11-25T10:00:00.000Z',
          updatedAt: '2026-11-25T10:00:00.000Z',
        }}
        transport={transport}
      />,
    );

    expect(mocks.eventSourceUrls).toContain('/v1/me/athena/sessions/sess_prop/stream');
    fireEvent.click(await screen.findByRole('button', { name: 'Apply change' }));

    await waitFor(() => {
      expect(decideProposalGroup).toHaveBeenCalledWith('sess_prop', 'grp_1', 'approve', undefined);
    });
  });
});
