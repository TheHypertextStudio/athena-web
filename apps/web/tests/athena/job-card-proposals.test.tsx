/** A waiting work entry asks for one decision per proposed change, never two. */
import '@testing-library/jest-dom/vitest';

import type { ProposalGroupOut } from '@docket/athena/agent-contract';
import type { AgentSessionId, SessionActivityId } from '@docket/athena/ids';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AthenaJobCard } from '../../src/components/athena/athena-job-card';
import type {
  PersonalAthenaSessionDetail,
  PersonalAthenaSessionSummary,
} from '../../src/lib/athena/presentation';
import type { PersonalAthenaTransport } from '../../src/lib/athena/query-defs';
import { okResponse } from '../support/query';

const WAITING: PersonalAthenaSessionSummary = {
  id: 'session_1',
  objective: 'Protect two hours for the launch review',
  status: 'awaiting_approval',
  queueState: 'needs_you',
  workspace: { id: 'workspace_1', name: 'Hypertext Studio' },
  createdAt: '2026-07-15T15:00:00.000Z',
  updatedAt: '2026-07-15T16:00:00.000Z',
};

/** The waiting work's detail: one proposed tool call and the approval that goes with it. */
function detailProposing(technical: Record<string, unknown>): PersonalAthenaSessionDetail {
  return {
    ...WAITING,
    decision: {
      kind: 'approval',
      id: 'proposal_1',
      title: 'update task',
      options: [
        { id: 'approve', label: 'Approve' },
        { id: 'reject', label: 'Reject' },
      ],
    },
    activities: [
      {
        id: 'tool_1',
        type: 'tool',
        createdAt: '2026-07-15T16:02:00.000Z',
        service: 'Docket',
        action: 'update task',
        approvalStatus: 'proposed',
        technical,
      },
    ],
  };
}

/** The same tool call as the proposals read returns it. */
function groupFor(tool: string): ProposalGroupOut {
  const sessionId = 'session_1' as AgentSessionId;
  return {
    proposalGroupId: 'group_1',
    sessionId,
    items: [
      {
        activityId: 'tool_1' as SessionActivityId,
        sessionId,
        proposalGroupId: 'group_1',
        tool,
        connection: null,
        summary: 'move to in progress',
        input: { taskId: 'task_1', state: 'in_progress' },
        mode: 'proposal',
        ghost: null,
        createdAt: '2026-07-15T16:02:00.000Z',
      },
    ],
  };
}

function renderWaiting(
  detail: PersonalAthenaSessionDetail,
  proposals: PersonalAthenaTransport['proposals'],
) {
  const answer = () => vi.fn().mockResolvedValue(okResponse(detail));
  const decideProposalGroup = answer();
  const transport: PersonalAthenaTransport = {
    pulse: vi.fn(),
    queue: vi.fn(),
    detail: answer(),
    activity: vi.fn(),
    create: vi.fn(),
    sendMessage: answer(),
    decide: answer(),
    lifecycle: answer(),
    undoChange: vi.fn(),
    proposals,
    decideProposalGroup,
  };
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AthenaJobCard job={WAITING} transport={transport} />
    </QueryClientProvider>,
  );
  return { decideProposalGroup };
}

afterEach(() => {
  cleanup();
});

describe('AthenaJobCard proposed changes', () => {
  it('asks once about a comment that is also the only change in its proposal group', async () => {
    const proposals = vi.fn().mockResolvedValue(okResponse([groupFor('comment')]));
    renderWaiting(
      detailProposing({
        toolName: 'comment',
        connection: 'docket',
        commentPreview: { body: 'The deposit is due Friday.' },
      }),
      proposals,
    );

    expect(await screen.findByRole('button', { name: 'Approve' })).toBeVisible();
    expect(proposals).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Apply change' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Reject' })).toHaveLength(1);
  });

  it('asks once about a change its proposal group already reviews', async () => {
    const { decideProposalGroup } = renderWaiting(
      detailProposing({ toolName: 'update_task', input: { state: 'in_progress' } }),
      vi.fn().mockResolvedValue(okResponse([groupFor('update_task')])),
    );

    const apply = await screen.findByRole('button', { name: 'Apply change' });
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Reject' })).toHaveLength(1);

    fireEvent.click(apply);
    await waitFor(() => {
      expect(decideProposalGroup).toHaveBeenCalledWith(
        'session_1',
        'group_1',
        'approve',
        undefined,
      );
    });
  });

  it('still asks when the proposed changes cannot be read', async () => {
    renderWaiting(
      detailProposing({ toolName: 'update_task', input: { state: 'in_progress' } }),
      vi.fn().mockRejectedValue(new Error('offline')),
    );

    expect(await screen.findByRole('button', { name: 'Approve' })).toBeVisible();
  });
});
