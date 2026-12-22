import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';

const mocks = vi.hoisted(() => ({
  allocationsPut: vi.fn(),
  contextsPost: vi.fn(),
  contextsDelete: vi.fn(),
  intervalsPost: vi.fn(),
  submissionsGet: vi.fn(),
  submissionsPost: vi.fn(),
  submissionGetOne: vi.fn(),
  timelineGet: vi.fn(),
  orgsGet: vi.fn(),
  orgSubmissionsGet: vi.fn(),
  tasksGet: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  api: {
    v1: {
      orgs: Object.assign(
        {
          $get: mocks.orgsGet,
          ':orgId': {
            'time-submissions': { $get: mocks.orgSubmissionsGet },
            tasks: { $get: mocks.tasksGet },
          },
        },
        {},
      ),
      time: {
        timeline: { $get: mocks.timelineGet },
        submissions: Object.assign(
          {
            $get: mocks.submissionsGet,
            $post: mocks.submissionsPost,
            ':id': { $get: mocks.submissionGetOne },
          },
          {},
        ),
        records: {
          ':id': {
            allocations: { $put: mocks.allocationsPut },
            contexts: Object.assign(
              {
                $post: mocks.contextsPost,
                ':contextId': { $delete: mocks.contextsDelete },
              },
              {},
            ),
            intervals: { $post: mocks.intervalsPost },
          },
        },
      },
    },
  },
}));

vi.mock('@/components/docket-link', () => ({
  default: ({ href, children }: { readonly href: string; readonly children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

import { WorkspaceTimeReportsSection } from '@/components/settings/workspace-time-reports-section';
import { choosePickerOption, findAndChooseOption } from '../support/pickers';
import { TimeRecordAllocationsPanel } from '@/components/time-tracking/time-record-allocations';
import { TimeSubmissionsPanel } from '@/components/time-tracking/time-submissions-panel';
import type { TimeRecordOut } from '@/lib/contracts/time';

function wrap(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const sampleRecord: TimeRecordOut = {
  id: 'tr_1' as TimeRecordOut['id'],
  hubId: 'hub_1' as TimeRecordOut['hubId'],
  taskId: 'tsk_1',
  organizationId: 'org_1' as TimeRecordOut['organizationId'],
  title: 'Ship allocations UI',
  outcomeNote: null,
  status: 'closed',
  categoryId: null,
  captureSource: 'manual',
  startedAt: '2026-11-25T10:00:00.000Z',
  endedAt: '2026-11-25T11:00:00.000Z',
  createdAt: '2026-11-25T10:00:00.000Z',
  updatedAt: '2026-11-25T11:00:00.000Z',
  closedAt: '2026-11-25T11:00:00.000Z',
  intervals: [],
  contexts: [],
  allocations: [
    {
      id: 'ta_1' as TimeRecordOut['allocations'][number]['id'],
      timeRecordId: 'tr_1' as TimeRecordOut['id'],
      targetKind: 'workspace',
      targetId: 'org_1',
      organizationId: 'org_1' as TimeRecordOut['organizationId'],
      basisPoints: 10_000,
      createdAt: '2026-11-25T11:00:00.000Z',
      updatedAt: '2026-11-25T11:00:00.000Z',
    },
  ],
  measures: {
    elapsedMs: 3_600_000,
    humanEffortMs: 3_600_000,
    agentEffortMs: 0,
    combinedEffortMs: 3_600_000,
    operationalWaitMs: 0,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.orgsGet.mockResolvedValue({
    ok: true,
    status: 200,
    json: () =>
      Promise.resolve({
        items: [{ id: 'org_1', name: 'Acme', slug: 'acme', avatar: null, isPersonal: false }],
      }),
  });
  mocks.tasksGet.mockResolvedValue({
    ok: true,
    status: 200,
    json: () =>
      Promise.resolve({
        items: [
          { id: 'tsk_1', title: 'Ship allocations UI' },
          { id: 'tsk_99', title: 'Write the release notes' },
        ],
      }),
  });
  mocks.timelineGet.mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve({ items: [sampleRecord] }),
  });
  mocks.submissionsGet.mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve({ items: [] }),
  });
  mocks.submissionsPost.mockResolvedValue({
    ok: true,
    status: 201,
    json: () =>
      Promise.resolve({
        id: 'ts_1',
        hubId: 'hub_1',
        organizationId: 'org_1',
        status: 'submitted',
        periodStartsAt: '2026-11-01T00:00:00.000Z',
        periodEndsAt: '2026-11-25T23:59:59.000Z',
        timezone: 'UTC',
        measure: 'human_effort',
        roundingPolicy: 'none',
        submittedAt: '2026-11-25T12:00:00.000Z',
        withdrawnAt: null,
        createdAt: '2026-11-25T12:00:00.000Z',
        items: [],
      }),
  });
  mocks.allocationsPut.mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve(sampleRecord),
  });
  mocks.contextsPost.mockResolvedValue({
    ok: true,
    status: 201,
    json: () => Promise.resolve(sampleRecord),
  });
  mocks.orgSubmissionsGet.mockResolvedValue({
    ok: true,
    status: 200,
    json: () =>
      Promise.resolve({
        items: [
          {
            id: 'ts_1',
            organizationId: 'org_1',
            status: 'submitted',
            periodStartsAt: '2026-11-01T00:00:00.000Z',
            periodEndsAt: '2026-11-25T23:59:59.000Z',
            timezone: 'UTC',
            measure: 'human_effort',
            roundingPolicy: 'none',
            submittedAt: '2026-11-25T12:00:00.000Z',
            items: [
              {
                targetKind: 'workspace',
                targetId: 'org_1',
                basisPoints: 10_000,
                durationMs: 3_600_000,
              },
            ],
          },
        ],
      }),
  });
});

describe('Time Ledger Slice 4.1 UI', () => {
  it('saves allocations and attaches non-counting contexts in TimeRecordAllocationsPanel', async () => {
    wrap(<TimeRecordAllocationsPanel record={sampleRecord} categories={[]} timezone="UTC" />);

    fireEvent.click(screen.getByRole('button', { name: 'Save allocations' }));
    await waitFor(() => {
      expect(mocks.allocationsPut).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByRole('button', { name: 'Attach' })).toBeDisabled();
    fireEvent.click(screen.getByRole('combobox', { name: 'Linked work' }));
    await findAndChooseOption('Write the release notes');
    fireEvent.click(screen.getByRole('button', { name: 'Attach' }));
    await waitFor(() => {
      expect(mocks.contextsPost).toHaveBeenCalledTimes(1);
    });
    expect(mocks.contextsPost.mock.calls[0]?.[0].json.entityRef).toMatchObject({
      externalId: 'tsk_99',
      title: 'Write the release notes',
    });
  });

  it('splits time to a task found by name, never by a typed id', async () => {
    wrap(<TimeRecordAllocationsPanel record={sampleRecord} categories={[]} timezone="UTC" />);

    fireEvent.change(screen.getByLabelText('Allocation target kind'), {
      target: { value: 'task' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save allocations' }));
    expect(screen.getByText('Choose what each split counts toward.')).toBeVisible();

    fireEvent.click(screen.getByRole('combobox', { name: 'Allocation task' }));
    await screen.findByRole('option', { name: 'Ship allocations UI' });
    fireEvent.change(screen.getByPlaceholderText('Find a task…'), { target: { value: 'release' } });
    expect(screen.queryByRole('option', { name: 'Ship allocations UI' })).not.toBeInTheDocument();
    choosePickerOption('Write the release notes');
    fireEvent.click(screen.getByRole('button', { name: 'Save allocations' }));

    await waitFor(() => {
      expect(mocks.allocationsPut).toHaveBeenCalledTimes(1);
    });
    expect(mocks.allocationsPut.mock.calls[0]?.[0].json.allocations).toEqual([
      { targetKind: 'task', targetId: 'tsk_99', basisPoints: 10_000, organizationId: 'org_1' },
    ]);
  });

  it('submits an explicit time report snapshot via TimeSubmissionsPanel', async () => {
    wrap(<TimeSubmissionsPanel />);

    const checkbox = await screen.findByRole('checkbox');
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Submit time report' }));

    await waitFor(() => {
      expect(mocks.submissionsPost).toHaveBeenCalledTimes(1);
    });
  });

  it('renders recipient-scoped immutable credits in WorkspaceTimeReportsSection', async () => {
    wrap(<WorkspaceTimeReportsSection orgId="org_1" />);

    expect(await screen.findByText('Submitted time reports')).toBeInTheDocument();
    expect(screen.getByText(/workspace · org_1/)).toBeInTheDocument();
  });
});
