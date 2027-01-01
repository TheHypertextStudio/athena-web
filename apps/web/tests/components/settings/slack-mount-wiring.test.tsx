/** Mounting, nested-route navigation, and unlinked collapse behavior for Slack UI surfaces. */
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

import { ResourcesTab } from '../../../src/components/entity-detail/resources-tab';
import { ConnectionsPanel } from '../../../src/components/settings/connections-panel';
import {
  ConnectedSlackOrgSection,
  ConnectedSlackPersonalSection,
} from '../../../src/components/settings/slack-connect-sections';
import '../../support/toaster';

function withQueryClient(children: ReactNode): JSX.Element {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const ORG_SETTINGS_DISCONNECTED = {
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

const ORG_SETTINGS_CONNECTED = {
  ...ORG_SETTINGS_DISCONNECTED,
  status: 'connected',
  workspaceName: 'Acme Slack',
  teamId: 'T123',
};

const PERSONAL_SETTINGS_UNLINKED = {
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

const PERSONAL_SETTINGS_LINKED = {
  ...PERSONAL_SETTINGS_UNLINKED,
  status: 'connected',
  hasPersonalLink: true,
  workspaceName: 'Acme Slack',
  teamId: 'T123',
  organizationId: 'org-1',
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
  it('renders Slack as one compact provider row on ConnectionsPanel linking to its nested page', () => {
    const { rerender } = render(withQueryClient(<ConnectionsPanel orgId="org-1" canManage />));

    const orgLink = screen.getByRole('link', { name: /Slack/ });
    expect(orgLink).toHaveAttribute('href', '/orgs/org-1/settings/connections/slack');
    expect(screen.queryByText('Status detail allowed')).not.toBeInTheDocument();
    expect(screen.queryByText('Link previews')).not.toBeInTheDocument();
    expect(screen.queryByText('Your status')).not.toBeInTheDocument();
    expect(screen.queryByTestId('slack-channel-bindings')).not.toBeInTheDocument();

    rerender(withQueryClient(<ConnectionsPanel orgId="org-1" canManage isPersonal />));
    expect(screen.getByRole('link', { name: /Slack/ })).toHaveAttribute(
      'href',
      '/settings/connections/slack',
    );
  });

  it('hides org Slack controls and channel bindings until connected, and surfaces 409 copy cleanly', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.endsWith('/integrations/slack/settings')) {
        return jsonResponse(ORG_SETTINGS_DISCONNECTED);
      }
      if (url.endsWith('/integrations/slack/install-url')) {
        return jsonResponse({ error: 'conflict', title: 'raw internal text' }, 409);
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(withQueryClient(<ConnectedSlackOrgSection orgId="org-1" canManage />));

    const connectButton = await screen.findByRole('button', { name: 'Connect Slack' });
    expect(screen.queryByText('Status detail allowed')).not.toBeInTheDocument();
    expect(screen.queryByText('Link previews')).not.toBeInTheDocument();
    expect(screen.queryByTestId('slack-channel-bindings')).not.toBeInTheDocument();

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

  it('reveals org Slack controls and channel bindings once the workspace is connected', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(ORG_SETTINGS_CONNECTED)),
    );

    render(withQueryClient(<ConnectedSlackOrgSection orgId="org-1" canManage />));

    expect(await screen.findByText('Status detail allowed')).toBeInTheDocument();
    expect(screen.getByText('Link previews')).toBeInTheDocument();
    expect(screen.getByTestId('slack-channel-bindings')).toBeInTheDocument();
  });

  it('hides personal Slack controls until linked and calls /v1/me/slack/connect', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.endsWith('/v1/me/slack/settings')) return jsonResponse(PERSONAL_SETTINGS_UNLINKED);
      if (url.includes('/v1/me/slack/connect')) {
        return jsonResponse({ error: 'conflict' }, 409);
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(withQueryClient(<ConnectedSlackPersonalSection orgId="org-1" />));

    const linkButton = await screen.findByRole('button', { name: 'Link Slack' });
    expect(screen.queryByText('Show Focus in your status')).not.toBeInTheDocument();
    expect(screen.queryByText('Pause status updates')).not.toBeInTheDocument();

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

  it('reveals personal Slack controls once a personal account is linked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(PERSONAL_SETTINGS_LINKED)),
    );

    render(withQueryClient(<ConnectedSlackPersonalSection orgId="org-1" />));

    expect(await screen.findByText('Show Focus in your status')).toBeInTheDocument();
    expect(screen.getByText('Pause status updates')).toBeInTheDocument();
  });

  it('lists a captured Slack thread as a resource that opens in Slack', () => {
    const onRemove = vi.fn();
    const thread = AttachmentOut.parse({
      id: '01ARZ3NDEKTSV4RRFFQ69G5FD9',
      organizationId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      subjectType: 'task',
      subjectId: '01ARZ3NDEKTSV4RRFFQ69G5FC0',
      kind: 'slack_thread',
      title: 'Release coordination thread',
      url: 'https://acme.slack.com/archives/C0123ABCDEF/p1700000000000100',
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
        onRemove={onRemove}
      />,
    );

    expect(screen.getByRole('link', { name: 'Release coordination thread' })).toHaveAttribute(
      'href',
      'https://acme.slack.com/archives/C0123ABCDEF/p1700000000000100',
    );
    expect(screen.getByText('Slack thread')).toBeInTheDocument();
    expect(screen.getByText('#releases')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Release coordination thread' }));
    expect(onRemove).toHaveBeenCalledWith('01ARZ3NDEKTSV4RRFFQ69G5FD9');
  });
});
