import '@testing-library/jest-dom/vitest';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WorkingNow as WorkingNowData } from '../../src/components/today/working-items';
import { WorkingNow } from '../../src/components/today/working-now';

const get = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/api', () => ({ api: { v1: { hub: { working: { $get: get } } } } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../src/components/org-chip', () => ({ OrgChip: () => null }));

const ORG = '01JQ000000000000000000000A';
const TWENTY_MINUTES_AGO = new Date(Date.now() - 20 * 60_000).toISOString();

type Session = WorkingNowData['items'][number];

/** A running Athena session on a Task, with `overrides` applied. */
function session(title: string, overrides: Partial<Session> = {}): Session {
  return {
    sessionId: `session-${title}`,
    executorKind: 'athena',
    organizationId: ORG,
    status: 'running',
    agent: { actorId: null, name: 'Athena', spawnLabel: null },
    task: { id: `task-${title}`, organizationId: ORG, title },
    currentStep: null,
    currentStepAt: null,
    startedAt: TWENTY_MINUTES_AGO,
    questionId: null,
    lattice: null,
    ...overrides,
  } as Session;
}

function show(working: Partial<WorkingNowData>): void {
  get.mockResolvedValue(Response.json({ items: [], total: 0, ...working }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <WorkingNow orgName={() => 'Acme'} />
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

describe('Working on Today', () => {
  it('says who is on each Task and what they are doing', async () => {
    show({
      items: [
        session('Book the caterer', { currentStep: 'Comparing three quotes' }),
        session('Clean up contacts', {
          lattice: { machineName: 'Mac Studio', state: 'submitted' },
        }),
        session('Write the recap', { lattice: { machineName: 'Mac Studio', state: 'prepared' } }),
      ],
      claims: [
        {
          claimId: 'claim-1',
          organizationId: ORG,
          agent: { actorId: null, name: 'Claude Code', spawnLabel: null },
          task: { id: 'task-1', organizationId: ORG, title: 'Fix the import' },
          claimedAt: TWENTY_MINUTES_AGO,
          lastActivityAt: TWENTY_MINUTES_AGO,
        } as NonNullable<WorkingNowData['claims']>[number],
      ],
    });

    const list = within(await screen.findByRole('region', { name: 'Working' }));
    expect(list.getByText('Athena: Comparing three quotes')).toBeVisible();
    expect(list.getByText('Athena: Running on Mac Studio')).toBeVisible();
    expect(list.getByText('Athena: Waiting for Mac Studio')).toBeVisible();
    expect(list.getByText(/^Claude Code: Started 20 min/)).toBeVisible();
    expect(list.getByRole('link', { name: /Fix the import/ })).toHaveAttribute(
      'href',
      `/orgs/${ORG}/tasks/task-1`,
    );
  });

  it('leaves out work that is already waiting on the person', async () => {
    show({
      items: [
        session('Pick a card', { status: 'awaiting_input', questionId: 'q1' }),
        session('Check the draft', { lattice: { machineName: 'Mac Studio', state: 'proposed' } }),
        session('Keep going'),
      ],
    });

    expect(await screen.findByText('Keep going')).toBeVisible();
    expect(screen.queryByText('Pick a card')).not.toBeInTheDocument();
    expect(screen.queryByText('Check the draft')).not.toBeInTheDocument();
  });

  it('says how many Tasks wait for the machine even when nothing is running', async () => {
    show({ latticeQueued: 3 });
    expect(await screen.findByText('3 tasks are waiting for your Lattice machine.')).toBeVisible();
  });

  it('says when the machine is tried again after its tasks keep failing', async () => {
    const at = new Date(2026, 11, 22, 11, 40);
    show({ latticeRestsUntil: at.toISOString() });
    expect(
      await screen.findByText(
        /^The last three tasks failed on your Lattice machine\. Next try at 11:40/,
      ),
    ).toBeVisible();
  });

  it('shows nothing when no agent is working', async () => {
    show({ latticeQueued: 0 });
    await vi.waitFor(() => {
      expect(get).toHaveBeenCalled();
    });
    expect(screen.queryByRole('heading', { name: 'Working' })).not.toBeInTheDocument();
  });
});
