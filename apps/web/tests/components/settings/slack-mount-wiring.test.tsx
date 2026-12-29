/** Mounting and OAuth initiation wiring for Slack settings and thread attachment UI. */
import '@testing-library/jest-dom/vitest';

import { AttachmentOut } from '@docket/work/attachment-contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const navMocks = vi.hoisted(() => ({
  search: '',
}));

vi.mock('@/lib/app-location', () => ({
  useAppSearchParams: () => new URLSearchParams(navMocks.search),
}));
vi.mock('@/lib/interactions/navigation', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAppRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../../../src/components/settings/use-connections-controller', () => ({
  useConnectionsController: () => ({
    orgId: 'org-1',
    canManage: true,
    teams: [],
    loading: false,
    loadError: null,
    productRequired: false,
    intro: { crossHref: '/orgs/org-1/settings/import', crossText: 'Import' },
    scope: { linkedAccountsHref: '/settings/connected-accounts' },
    gtasks: null,
    calendar: null,
    categories: [],
    confirm: { target: null, confirm: vi.fn(), cancel: vi.fn() },
  }),
}));
vi.mock('../../../src/components/settings/linear-agent-install-card', () => ({
  LinearAgentInstallCard: () => null,
}));
vi.mock('../../../src/components/settings/slack-channel-bindings-section', () => ({
  SlackChannelBindingsSection: () => <div data-testid="slack-channel-bindings" />,
}));
interface MockDrawerProps {
  readonly open: boolean;
  readonly attachmentId: string | null;
}

vi.mock('@/components/attachments/slack-thread-drawer', () => ({
  SlackThreadDrawer: ({ open, attachmentId }: MockDrawerProps) =>
    open ? <div data-testid="slack-thread-drawer">{attachmentId}</div> : null,
}));

import { ResourcesTab } from '../../../src/components/entity-detail/resources-tab';
import { ConnectionsPanel } from '../../../src/components/settings/connections-panel';
import { ConnectedSlackPersonalSection } from '../../../src/components/settings/slack-connect-sections';

function withQueryClient(children: ReactNode): JSX.Element {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const ORG_SETTINGS = {
  organizationId: 'org-1',
  status: 'disconnected',
  workspaceName: null,
  teamId: null,
  disconnectedMessage: null,
  settings: {
    privacyCeiling: 'task',
    defaultCaptureEmoji: 'pushpin',
    publicUnfurlEnabled: true,
    canvasRefreshEnabled: true,
  },
  channelBindingsCount: 0,
};

const PERSONAL_SETTINGS = {
  status: 'disconnected',
  hasPersonalLink: false,
  workspaceName: null,
  teamId: null,
  organizationId: null,
  orgCeiling: 'task',
  effectiveOrgPrivacyLevel: 'task',
  defaultCaptureEmoji: 'pushpin',
  disconnectedMessage: null,
  settings: {
    focusStatusEnabled: true,
    dndEnabled: true,
    privacyLevel: null,
    allowPersonalTitles: false,
    workScheduleSyncEnabled: true,
    personalCaptureEmoji: null,
    paused: false,
  },
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

beforeEach(() => {
  navMocks.search = '';
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Slack UI mount wiring', () => {
  it('mounts ConnectedSlackOrgSection inside ConnectionsPanel and surfaces 409 copy cleanly', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.endsWith('/integrations/slack/settings')) return jsonResponse(ORG_SETTINGS);
      if (url.endsWith('/integrations/slack/install-url')) {
        return jsonResponse({ error: 'conflict', title: 'raw internal text' }, 409);
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(withQueryClient(<ConnectionsPanel orgId="org-1" canManage />));

    const connectButton = await screen.findByRole('button', { name: 'Connect Slack' });
    expect(screen.getByTestId('slack-channel-bindings')).toBeInTheDocument();
    fireEvent.click(connectButton);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/v1/orgs/org-1/integrations/slack/install-url',
        expect.any(Object),
      );
    });
    expect(
      await screen.findByText(/Could not start the Slack workspace connection/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/raw internal text/i)).not.toBeInTheDocument();
  });

  it('calls /v1/me/slack/connect when Link Slack is clicked', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.endsWith('/v1/me/slack/settings')) return jsonResponse(PERSONAL_SETTINGS);
      if (url.includes('/v1/me/slack/connect')) {
        return jsonResponse({ error: 'conflict' }, 409);
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(withQueryClient(<ConnectedSlackPersonalSection orgId="org-1" />));

    const linkButton = await screen.findByRole('button', { name: 'Link Slack' });
    fireEvent.click(linkButton);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/v1/me/slack/connect?orgId=org-1',
        expect.any(Object),
      );
    });
    expect(
      await screen.findByText(/Could not start your personal Slack connection/i),
    ).toBeInTheDocument();
  });

  it('renders SlackThreadRow inside ResourcesTab and opens SlackThreadDrawer on click', () => {
    const thread = AttachmentOut.parse({
      id: '01ARZ3NDEKTSV4RRFFQ69G5FD9',
      organizationId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      subjectType: 'task',
      subjectId: '01ARZ3NDEKTSV4RRFFQ69G5FC0',
      kind: 'slack_thread',
      title: 'Release coordination thread',
      url: null,
      sourceIntegrationId: null,
      externalId: '1700000000.000100',
      metadata: {
        channelName: 'releases',
        authorDisplayName: 'Alex',
        threadTs: '1700000000.000100',
        replyCount: 3,
        snippet: 'Can we ship after CI turns green?',
      },
      fileName: null,
      mimeType: null,
      byteSize: null,
      purpose: 'reference',
      note: '',
      createdAt: '2026-12-01T12:00:00.000Z',
    });

    render(
      <ResourcesTab
        owner={{
          orgId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
          subjectType: 'task',
          subjectId: '01ARZ3NDEKTSV4RRFFQ69G5FC0',
        }}
        resources={[thread]}
        canEdit
        pending={false}
        error={null}
        onAdd={vi.fn(() => Promise.resolve())}
        onUpload={vi.fn(() => Promise.resolve())}
        onUpdate={vi.fn(() => Promise.resolve())}
        onRemove={vi.fn()}
      />,
    );

    const row = screen.getByRole('button', { name: /#releases/ });
    expect(row).toHaveTextContent('3 replies');
    expect(row).toHaveTextContent('Can we ship after CI turns green?');
    expect(screen.queryByTestId('slack-thread-drawer')).not.toBeInTheDocument();

    fireEvent.click(row);
    expect(screen.getByTestId('slack-thread-drawer')).toHaveTextContent(
      '01ARZ3NDEKTSV4RRFFQ69G5FD9',
    );
  });
});
