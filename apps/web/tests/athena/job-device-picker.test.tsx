import '@testing-library/jest-dom/vitest';

import { Toaster, dismissAllNotices } from '@docket/ui/components';
import type { AthenaDeviceFailureOut } from '@docket/athena/agent-contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { devicesGet, resendPost } = vi.hoisted(() => ({ devicesGet: vi.fn(), resendPost: vi.fn() }));

vi.mock('../../src/lib/api', () => ({
  api: {
    v1: {
      me: {
        athena: {
          lattice: { devices: { $get: devicesGet } },
          sessions: { ':id': { resends: { $post: resendPost } } },
        },
      },
    },
  },
}));

vi.mock('../../src/components/authentication-interlock', () => ({
  useAuthenticationRecovery: () => (action: () => Promise<unknown>) => action(),
  useOptionalAuthenticationRecovery: () => (action: () => Promise<unknown>) => action(),
}));

import { AthenaJobCard } from '../../src/components/athena/athena-job-card';
import type { PersonalAthenaSessionDetail } from '../../src/lib/athena/presentation';
import type { PersonalAthenaTransport } from '../../src/lib/athena/query-defs';
import { okResponse, problemResponse } from '../support/query';

const STUDIO = { id: 'lat_studio', name: 'Mac Studio', status: 'offline', ready: false };
const LAPTOP = { id: 'lat_laptop', name: 'MacBook Air', status: 'reachable', ready: true };
const DESK = { id: 'lat_desk', name: 'Desk Mac', status: 'reachable', ready: true };

const OFFLINE: AthenaDeviceFailureOut = {
  reason: 'offline',
  deviceName: 'Mac Studio',
  waiting: false,
  canResend: true,
};

function computers(devices: readonly unknown[], unavailableReason: string | null = null): void {
  devicesGet.mockResolvedValue(okResponse({ devices, unavailableReason }));
}

function stoppedWork(deviceFailure: AthenaDeviceFailureOut = OFFLINE): PersonalAthenaSessionDetail {
  return {
    id: 'session_1',
    objective: 'Draft the release note',
    status: 'failed',
    queueState: 'finished',
    createdAt: '2026-07-15T15:00:00.000Z',
    updatedAt: '2026-07-15T16:00:00.000Z',
    activities: [
      {
        id: 'activity_1',
        type: 'error',
        createdAt: '2026-07-15T15:00:01.000Z',
        text: 'That computer is not reachable.',
      },
    ],
    deviceFailure,
  };
}

function renderWork(detail: PersonalAthenaSessionDetail): void {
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
    proposals: vi.fn(),
  };
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Toaster />
      <AthenaJobCard job={detail} transport={transport} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  computers([STUDIO, LAPTOP, DESK]);
  resendPost.mockResolvedValue(
    okResponse({
      id: 'session_2',
      kind: 'job',
      status: 'pending',
      queueState: 'working',
      objective: 'Draft the release note',
      context: null,
      workspace: null,
      startedAt: null,
      endedAt: null,
      createdAt: '2026-07-15T17:00:00.000Z',
      activities: [],
    }),
  );
});

afterEach(() => {
  dismissAllNotices();
  cleanup();
  devicesGet.mockReset();
  resendPost.mockReset();
});

describe('work waiting for its computer', () => {
  function waitingWork(): PersonalAthenaSessionDetail {
    const failure = { ...OFFLINE, waiting: true };
    return { ...stoppedWork(failure), status: 'pending', queueState: 'working', activities: [] };
  }

  it('says it is waiting and offers the computers that are ready', async () => {
    renderWork(waitingWork());

    expect(
      await screen.findByText('Mac Studio is offline. Athena is waiting for it.'),
    ).toBeVisible();
    fireEvent.click(await screen.findByRole('button', { name: 'Send to MacBook Air' }));
    await waitFor(() => {
      expect(resendPost).toHaveBeenCalledWith({
        param: { id: 'session_1' },
        json: { deviceId: 'lat_laptop' },
      });
    });
  });

  it('asks nothing of the person when no other computer is ready', async () => {
    computers([STUDIO]);
    renderWork(waitingWork());

    await screen.findByText('Mac Studio is offline. Athena is waiting for it.');
    await waitFor(() => {
      expect(devicesGet).toHaveBeenCalled();
    });
    expect(screen.queryByText('None of your computers is ready.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check again' })).not.toBeInTheDocument();
  });
});

describe('work stopped by its computer', () => {
  it.each([
    [{ ...OFFLINE }, 'Stopped because Mac Studio is offline'],
    [
      { ...OFFLINE, reason: 'missing' as const },
      'Stopped because Mac Studio is no longer on your Lovelace account',
    ],
    [
      { ...OFFLINE, reason: 'unavailable' as const, deviceName: null },
      'Stopped because the chosen computer could not take the work',
    ],
    [{ ...OFFLINE, reason: 'no_reply' as const }, 'Stopped because Mac Studio did not answer'],
  ])('says which computer and what was wrong with it', async (failure, line) => {
    renderWork(stoppedWork(failure));

    expect(await screen.findByText(line)).toBeVisible();
    expect(screen.queryByText('That computer is not reachable.')).not.toBeInTheDocument();
  });

  it('offers only the computers that are ready and sends the work to the one pressed', async () => {
    renderWork(stoppedWork());

    fireEvent.click(await screen.findByRole('button', { name: 'Send to Desk Mac' }));

    expect(screen.getByRole('button', { name: 'Send to MacBook Air' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send to Mac Studio' })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(resendPost).toHaveBeenCalledWith({
        param: { id: 'session_1' },
        json: { deviceId: 'lat_desk' },
      });
    });
  });

  it('offers nothing once the work was sent again', async () => {
    renderWork(stoppedWork({ ...OFFLINE, canResend: false }));

    await screen.findByText('Stopped because Mac Studio is offline');
    expect(devicesGet).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Send to/ })).not.toBeInTheDocument();
  });

  it('finds a computer that wakes up after it is asked to check again', async () => {
    computers([STUDIO]);
    renderWork(stoppedWork());
    const check = await screen.findByRole('button', { name: 'Check again' });

    computers([{ ...STUDIO, status: 'reachable', ready: true }]);
    fireEvent.click(check);

    expect(await screen.findByRole('button', { name: 'Send to Mac Studio' })).toBeVisible();
  });

  it('points to Settings when Lovelace needs a new sign-in', async () => {
    computers([], 'authorization_expired');
    renderWork(stoppedWork());

    expect(await screen.findByRole('link', { name: 'Open Athena settings' })).toHaveAttribute(
      'href',
      '/settings/athena',
    );
  });

  it.each([['unreachable gateway'], ['failed request']])(
    'lets the person check again after an %s',
    async (kind) => {
      if (kind === 'failed request') devicesGet.mockResolvedValue(problemResponse('secret', 500));
      else computers([], 'gateway_unreachable');
      renderWork(stoppedWork());

      expect(await screen.findByRole('button', { name: 'Check again' })).toBeEnabled();
    },
  );

  it.each([
    [503, 'lattice_unavailable', 'That computer is no longer ready.'],
    [409, 'conflict', 'This work was already sent again.'],
  ] as const)('explains a %i refusal without provider text', async (status, code, title) => {
    resendPost.mockResolvedValue(problemResponse('provider secret', status, code));
    renderWork(stoppedWork());

    fireEvent.click(await screen.findByRole('button', { name: 'Send to MacBook Air' }));

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByText(/provider secret/)).not.toBeInTheDocument();
  });
});
