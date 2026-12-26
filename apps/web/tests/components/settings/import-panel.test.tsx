import '@testing-library/jest-dom/vitest';

import type { IdentityOut } from '@docket/identity-access/identity-contract';
import type { z } from 'zod';
import {
  IntegrationOut,
  type IntegrationDirectoryProvider,
} from '@docket/connections/integration-contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  directoryGet,
  integrationsGet,
  teamsGet,
  identitiesGet,
  configGet,
  integrationsPost,
  verifyPost,
  linkSocial,
} = vi.hoisted(() => ({
  directoryGet: vi.fn(),
  integrationsGet: vi.fn(),
  teamsGet: vi.fn(),
  identitiesGet: vi.fn(),
  configGet: vi.fn(),
  integrationsPost: vi.fn(),
  verifyPost: vi.fn(),
  linkSocial: vi.fn(),
}));

vi.mock('../../../src/lib/api', () => ({
  api: {
    v1: {
      config: { $get: configGet },
      me: { identities: { $get: identitiesGet } },
      orgs: {
        ':orgId': {
          integrations: {
            directory: { $get: directoryGet },
            $get: integrationsGet,
            $post: integrationsPost,
            ':id': {
              verify: { $post: verifyPost },
            },
          },
          teams: { $get: teamsGet },
        },
      },
    },
  },
}));

vi.mock('../../../src/lib/auth-client', () => ({
  authClient: { linkSocial },
}));

vi.mock('../../../src/components/authentication-interlock', () => ({
  useAuthenticationRecovery: () => (action: () => Promise<unknown>) => action(),
  useOptionalAuthenticationRecovery: () => (action: () => Promise<unknown>) => action(),
}));

const { stableRouter } = vi.hoisted(() => ({ stableRouter: { replace: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => stableRouter,
}));

vi.mock('../../../src/lib/app-location', () => ({
  useAppSearchParams: () => new URLSearchParams(),
}));

import { ImportPanel } from '../../../src/components/settings/import-panel';
import { choosePickerOption } from '../../support/pickers';

const ORG_ID = '01KY1N724K30F3MCPQMRC7GVD3';

const DIRECTORY: IntegrationDirectoryProvider[] = [
  {
    provider: 'github',
    name: 'GitHub',
    pattern: 'connector',
    roles: ['code', 'work'],
    category: 'engineering',
    syncable: true,
    migratable: false,
  },
  {
    provider: 'linear',
    name: 'Linear',
    pattern: 'connector',
    roles: ['work'],
    category: 'project-management',
    syncable: true,
    migratable: true,
  },
  {
    provider: 'gtasks',
    name: 'Google Tasks',
    pattern: 'connector',
    roles: ['work'],
    category: 'project-management',
    syncable: true,
    migratable: true,
  },
  {
    provider: 'notion',
    name: 'Notion',
    pattern: 'connector',
    roles: ['work', 'context'],
    category: 'project-management',
    syncable: true,
    migratable: false,
  },
];

const LINEAR_IDENTITY: IdentityOut = {
  accountId: 'lin-acct-2',
  provider: 'linear',
  email: 'ada@linear.example',
  name: 'Ada',
  picture: null,
  scopes: ['read', 'write'],
  reauthorizationRequired: false,
  linkedAt: '2026-08-24T00:00:00.000Z',
  connectionCount: 0,
};

function makeIntegration(overrides: Partial<z.input<typeof IntegrationOut>>): IntegrationOut {
  return IntegrationOut.parse({
    id: '01M04MDQ20DB0N3QCN0AA9KQKN',
    organizationId: ORG_ID,
    provider: 'gtasks',
    pattern: 'connector',
    roles: ['work'],
    connection: { account: 'ada@gmail.com' },
    status: 'connected',
    config: {},
    externalAccountId: 'gt-acct-1',
    syncMode: 'mirror',
    writeBack: true,
    lastSyncStatus: 'succeeded',
    lastSyncedAt: '2026-08-24T01:00:00.000Z',
    lastError: null,
    lastErrorAt: null,
    lastErrorKind: null,
    syncCadenceMinutes: 60,
    createdAt: '2026-08-24T00:00:00.000Z',
    ...overrides,
  });
}

function okJson<T>(data: T): { ok: true; status: 200; json: () => Promise<T> } {
  return { ok: true, status: 200, json: () => Promise.resolve(data) };
}

function renderPanel(children: ReactNode): ReturnType<typeof render> {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}

interface MockIntegrationPostArgs {
  readonly json: Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  directoryGet.mockResolvedValue(okJson({ providers: DIRECTORY }));
  integrationsGet.mockResolvedValue(okJson({ items: [] }));
  teamsGet.mockResolvedValue(okJson({ items: [] }));
  identitiesGet.mockResolvedValue(okJson({ items: [LINEAR_IDENTITY] }));
  configGet.mockResolvedValue(
    okJson({
      appMode: 'local',
      oauthProviders: [],
      connectors: ['github', 'linear', 'gtasks', 'notion'],
    }),
  );
  integrationsPost.mockImplementation((args: MockIntegrationPostArgs) =>
    Promise.resolve(
      okJson(
        makeIntegration({
          id: '01M04MDQ20DB0N3QCN0AA9KQK1',
          provider: String(args.json['provider']),
          pattern: 'migration',
          syncMode: 'import',
          writeBack: false,
          status: 'pending',
        }),
      ),
    ),
  );
  verifyPost.mockResolvedValue(
    okJson(
      makeIntegration({
        id: '01M04MDQ20DB0N3QCN0AA9KQK1',
        pattern: 'migration',
        syncMode: 'import',
        writeBack: false,
        status: 'connected',
      }),
    ),
  );
});

afterEach(() => {
  cleanup();
});

describe('ImportPanel', () => {
  it('shows only migratable providers and wires Linear account selection to migration import', async () => {
    renderPanel(<ImportPanel orgId={ORG_ID} canManage />);

    await screen.findByText('Google Tasks');
    expect(screen.getByText('Import from Linear')).toBeInTheDocument();
    expect(screen.queryByText('GitHub')).not.toBeInTheDocument();
    expect(screen.queryByText('Notion')).not.toBeInTheDocument();

    // Pick the linked Linear account and trigger Import.
    fireEvent.click(screen.getByRole('combobox'));
    await screen.findByRole('option', { name: 'ada@linear.example' });
    choosePickerOption('ada@linear.example');
    const importButtons = screen.getAllByRole('button', { name: 'Import' });
    const linearImportButton = importButtons.at(-1);
    if (!linearImportButton) throw new Error('Expected Linear Import button');
    fireEvent.click(linearImportButton);

    await waitFor(() => {
      expect(integrationsPost).toHaveBeenCalledWith({
        param: { orgId: ORG_ID },
        json: {
          provider: 'linear',
          pattern: 'migration',
          roles: ['work'],
          syncMode: 'import',
          writeBack: false,
          externalAccountId: 'lin-acct-2',
        },
      });
    });
  });

  it('guards live-sync mirror connectors with status, Connections link, and confirmation dialog', async () => {
    const mirrorGtasks = makeIntegration({
      provider: 'gtasks',
      pattern: 'connector',
      syncMode: 'mirror',
      writeBack: true,
      externalAccountId: 'gt-acct-1',
      connection: { account: 'ada@gmail.com' },
      status: 'connected',
    });
    integrationsGet.mockResolvedValue(okJson({ items: [mirrorGtasks] }));

    renderPanel(<ImportPanel orgId={ORG_ID} canManage />);

    await screen.findByText('ada@gmail.com · Live sync is active');
    const connectionsLink = screen.getByRole('link', { name: 'Manage in Connections' });
    expect(connectionsLink).toHaveAttribute('href', `/orgs/${ORG_ID}/settings/connections`);

    // Opening the dialog must not mutate the integration until confirmed.
    fireEvent.click(screen.getByRole('button', { name: 'Convert to import' }));
    expect(
      await screen.findByRole('heading', {
        name: 'Convert Google Tasks (ada@gmail.com) to one-time import?',
      }),
    ).toBeInTheDocument();
    expect(integrationsPost).not.toHaveBeenCalled();

    // Confirming converts the existing account row to migration/import/writeBack: false.
    const dialogButtons = screen.getAllByRole('button', { name: 'Convert to import' });
    const confirmConvertButton = dialogButtons.at(-1);
    if (!confirmConvertButton) throw new Error('Expected dialog confirm button');
    fireEvent.click(confirmConvertButton);

    await waitFor(() => {
      expect(integrationsPost).toHaveBeenCalledWith({
        param: { orgId: ORG_ID },
        json: {
          provider: 'gtasks',
          pattern: 'migration',
          roles: ['work'],
          syncMode: 'import',
          writeBack: false,
          externalAccountId: 'gt-acct-1',
        },
      });
    });
  });
});
