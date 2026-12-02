import '@testing-library/jest-dom/vitest';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@docket/ui/primitives';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { streamMeGet, prefsGet, prefsPut, shapesGet, mcpWidgetsGet, mcpWidgetRenderPost } =
  vi.hoisted(() => ({
    streamMeGet: vi.fn(),
    prefsGet: vi.fn(),
    prefsPut: vi.fn(),
    shapesGet: vi.fn(),
    mcpWidgetsGet: vi.fn(),
    mcpWidgetRenderPost: vi.fn(),
  }));

vi.mock('../../src/lib/api', () => ({
  api: {
    v1: {
      hub: { stream: { $get: streamMeGet } },
      'schedule-week': {
        preferences: { $get: prefsGet, $put: prefsPut },
        shapes: { $get: shapesGet },
      },
      me: {
        athena: {
          'mcp-apps': {
            widgets: { $get: mcpWidgetsGet },
            call: { $post: mcpWidgetRenderPost },
            'view-call': { $post: vi.fn() },
          },
        },
      },
    },
  },
}));

vi.mock('../../src/components/active-org', () => ({
  useActiveOrg: () => ({ orgs: [{ id: 'org_1', name: 'Acme' }], activeOrg: null }),
}));

vi.mock('../../src/components/views/use-view-state', () => ({
  useViewState: () => ({
    state: { filters: [], groupBy: null, sort: null },
    setFilters: vi.fn(),
    setGroupBy: vi.fn(),
    setSort: vi.fn(),
  }),
}));

vi.mock('../../src/components/athena/mcp-app-view', () => ({
  McpAppView: ({ instanceId, serverName }: { instanceId: string; serverName: string }) => (
    <div data-testid="mock-mcp-app-view">
      {instanceId} · {serverName}
    </div>
  ),
}));

import { McpAppWidgetsPanel } from '../../src/components/athena/mcp-app-widgets-panel';
import { SchedulingPreferencesSection } from '../../src/components/scheduling-plan/scheduling-preferences-section';
import { useStreamPage } from '../../src/components/stream/use-stream-page';
import { okResponse } from '../support/query';

function createWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    client,
    wrapper: ({ children }: { children: ReactNode }): JSX.Element => (
      <QueryClientProvider client={client}>
        <TooltipProvider>{children}</TooltipProvider>
      </QueryClientProvider>
    ),
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('Wave 2 Frontend wiring', () => {
  it('subscribes useStreamPage to /v1/stream/sse and invalidates on stream-event', async () => {
    streamMeGet.mockResolvedValue(okResponse({ items: [], nextCursor: null }));
    const listeners = new Map<string, () => void>();
    const close = vi.fn();
    const EventSourceMock = vi.fn(function (this: Record<string, unknown>) {
      this['addEventListener'] = (name: string, fn: () => void) => {
        listeners.set(name, fn);
      };
      this['removeEventListener'] = vi.fn();
      this['close'] = close;
      this['onerror'] = null;
    });
    vi.stubGlobal('EventSource', EventSourceMock);

    const { client, wrapper } = createWrapper();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const { unmount } = renderHook(() => useStreamPage({ scope: 'me' }), { wrapper });

    await waitFor(() => {
      expect(EventSourceMock).toHaveBeenCalledWith('/v1/stream/sse', { withCredentials: true });
    });

    listeners.get('stream-event')?.();
    expect(invalidateSpy).toHaveBeenCalled();

    unmount();
    expect(close).toHaveBeenCalled();
  });

  it('renders and updates scheduling preferences and work shapes', async () => {
    prefsGet.mockResolvedValue(
      okResponse({
        hubId: 'hub_1',
        timezone: 'America/Los_Angeles',
        windows: [],
        commitments: [],
        reflectionForMeetings: false,
        backfillShapes: ['reading'],
        checkInCadenceMinutes: 90,
        autoReorganizeOnDrift: false,
        maxUnplannedGapMinutes: 60,
        minTransitGapMinutes: 15,
        maxTransitGapMinutes: 60,
        configured: true,
      }),
    );
    shapesGet.mockResolvedValue(
      okResponse({
        shapes: [
          {
            shape: 'interstitial_reading',
            label: 'Reading',
            placement: 'interstitial',
            windowKind: 'desk',
            fallbackWindowKinds: [],
            minMinutes: 15,
            defaultMinutes: 25,
            maxMinutes: 60,
            splittable: true,
            requires: [],
            backfillEligible: true,
          },
        ],
      }),
    );
    prefsPut.mockResolvedValue(
      okResponse({
        hubId: 'hub_1',
        timezone: 'America/Los_Angeles',
        windows: [],
        commitments: [],
        reflectionForMeetings: false,
        backfillShapes: ['reading'],
        checkInCadenceMinutes: 120,
        autoReorganizeOnDrift: true,
        maxUnplannedGapMinutes: 60,
        minTransitGapMinutes: 15,
        maxTransitGapMinutes: 60,
        configured: true,
      }),
    );

    const { wrapper } = createWrapper();
    render(<SchedulingPreferencesSection />, { wrapper });

    const cadence = await screen.findByLabelText('Check-in cadence');
    fireEvent.change(cadence, { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save planning rules' }));

    await waitFor(() => {
      expect(prefsPut).toHaveBeenCalledWith(
        expect.objectContaining({
          json: expect.objectContaining({ checkInCadenceMinutes: 120 }),
        }),
      );
    });
  });

  it('renders connected MCP app widgets in Athena and opens McpAppView', async () => {
    mcpWidgetsGet.mockResolvedValue(
      okResponse([
        {
          connectionId: 'conn_1',
          connectionName: 'Linear',
          alias: 'linear',
          tool: 'issue_board',
          description: 'Issue board widget',
          resourceUri: 'ui://linear/board',
        },
      ]),
    );
    mcpWidgetRenderPost.mockResolvedValue(
      okResponse({
        connectionId: 'conn_1',
        tool: 'issue_board',
        resource: {
          uri: 'ui://linear/board',
          mimeType: 'text/html',
          text: '<div>Board</div>',
        },
        result: { content: [{ type: 'text', text: 'Ready' }] },
        arguments: {},
      }),
    );

    const { wrapper } = createWrapper();
    render(<McpAppWidgetsPanel />, { wrapper });

    const openBtn = await screen.findByRole('button', { name: 'Open' });
    fireEvent.click(openBtn);

    expect(await screen.findByTestId('mock-mcp-app-view')).toHaveTextContent(
      'conn_1:issue_board · Linear',
    );
  });
});
