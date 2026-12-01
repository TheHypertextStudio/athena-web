/**
 * Behavior tests for the onboarding connect-and-mirror step.
 */
import type { PublicConfigOut } from '@docket/identity-access/public-config-contract';
import { Toaster, dismissAllNotices } from '@docket/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  StepConnect,
  type OnboardingProvider,
} from '../../../src/components/onboarding/step-connect';
import { queryKeys } from '../../../src/lib/query-keys';
import { jsonResponse } from '../../support/http';

afterEach(() => {
  dismissAllNotices();
  cleanup();
});

const LOCAL_CONFIG: PublicConfigOut = {
  appMode: 'local',
  oauthProviders: [],
  appleAppClientId: null,
  passkeyRpId: null,
  legacyPasskeyRpId: null,
  googleServerClientId: null,
  connectors: [],
  mcpUrl: null,
};

function renderStep(config: PublicConfigOut, ui: ReactElement): ReturnType<typeof render> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.publicConfig(), config);
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function createOk(
  id = 'integ_1',
): (orgId: string, provider: OnboardingProvider) => Promise<Response> {
  return vi.fn(async () => jsonResponse(true, { id, provider: 'gtasks' }));
}

function importOk(count: number): (orgId: string, integrationId: string) => Promise<Response> {
  const items = Array.from({ length: count }, (_, i) => ({ id: `task_${i}` }));
  return vi.fn(async () => jsonResponse(true, { items }));
}

describe('StepConnect (dev / mock mode)', () => {
  it('renders all four onboarding sources with a Connect affordance', () => {
    renderStep(
      LOCAL_CONFIG,
      <StepConnect orgId="org_1" createIntegration={createOk()} importWork={importOk(0)} />,
    );

    expect(screen.getByText('Google Calendar')).toBeTruthy();
    expect(screen.getByText('Google Tasks')).toBeTruthy();
    expect(screen.getByText('Linear')).toBeTruthy();
    expect(screen.getByText('Notion')).toBeTruthy();

    expect(screen.getByRole('button', { name: 'Connect Google Calendar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Connect Google Tasks' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Connect Linear' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Connect Notion' })).toBeTruthy();
  });

  it('connects a source, notifies calendar discovery, and shows the mirrored count', async () => {
    const createIntegration = createOk('integ_cal');
    const importWork = importOk(3);
    const onCalendarConnected = vi.fn();
    renderStep(
      LOCAL_CONFIG,
      <StepConnect
        orgId="org_1"
        createIntegration={createIntegration}
        importWork={importWork}
        onCalendarConnected={onCalendarConnected}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Connect Google Calendar' }));

    await waitFor(() => {
      expect(screen.getByText('Mirrored 3 items from Google Calendar.')).toBeTruthy();
    });
    expect(createIntegration).toHaveBeenCalledWith('org_1', 'calendar');
    expect(importWork).toHaveBeenCalledWith('org_1', 'integ_cal');
    expect(onCalendarConnected).toHaveBeenCalledTimes(1);
  });

  it('reports the running mirrored total upward as sources are connected', async () => {
    const onMirroredTotalChange = vi.fn();
    renderStep(
      LOCAL_CONFIG,
      <StepConnect
        orgId="org_1"
        createIntegration={createOk()}
        importWork={importOk(2)}
        onMirroredTotalChange={onMirroredTotalChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Connect Linear' }));
    await waitFor(() => {
      expect(screen.getByText('Mirrored 2 items from Linear.')).toBeTruthy();
    });
    await waitFor(() => {
      expect(onMirroredTotalChange).toHaveBeenLastCalledWith(2);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Connect Notion' }));
    await waitFor(() => {
      expect(screen.getByText('Mirrored 2 items from Notion.')).toBeTruthy();
    });
    await waitFor(() => {
      expect(onMirroredTotalChange).toHaveBeenLastCalledWith(4);
    });
  });

  it('stays honest when a re-import mirrors nothing new', async () => {
    renderStep(
      LOCAL_CONFIG,
      <StepConnect orgId="org_1" createIntegration={createOk()} importWork={importOk(0)} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Connect Linear' }));
    await waitFor(() => {
      expect(screen.getByText('Linear is connected — nothing new to bring in.')).toBeTruthy();
    });
  });

  it('presents a notice without provider text and offers a retry when connecting fails', async () => {
    const createIntegration = vi.fn(async () =>
      jsonResponse(false, { detail: 'Provider is unavailable.' }),
    );
    renderStep(
      LOCAL_CONFIG,
      <>
        <StepConnect orgId="org_1" createIntegration={createIntegration} importWork={importOk(1)} />
        <Toaster />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Connect Google Tasks' }));
    const notice = await screen.findByRole('alert');
    expect(notice.textContent).not.toContain('Provider is unavailable');
    expect(screen.getByRole('button', { name: 'Retry connecting Google Tasks' })).toBeTruthy();
  });
});

describe('StepConnect (prod / OAuth gating)', () => {
  it('disables providers whose OAuth is not wired (no dead buttons)', () => {
    const prodConfig: PublicConfigOut = {
      appMode: 'production',
      oauthProviders: [],
      appleAppClientId: null,
      passkeyRpId: null,
      legacyPasskeyRpId: null,
      googleServerClientId: null,
      connectors: [],
      mcpUrl: null,
    };
    renderStep(
      prodConfig,
      <StepConnect orgId="org_1" createIntegration={createOk()} importWork={importOk(1)} />,
    );

    expect(screen.queryByRole('button', { name: /Connect/ })).toBeNull();
    expect(screen.getAllByText('Available soon')).toHaveLength(4);
  });

  it('offers only the providers whose connector is configured server-side', () => {
    const prodConfig: PublicConfigOut = {
      appMode: 'production',
      oauthProviders: ['google'],
      appleAppClientId: null,
      passkeyRpId: null,
      legacyPasskeyRpId: null,
      googleServerClientId: null,
      connectors: ['gmail', 'calendar', 'gtasks'],
      mcpUrl: null,
    };
    renderStep(
      prodConfig,
      <StepConnect orgId="org_1" createIntegration={createOk()} importWork={importOk(1)} />,
    );

    expect(screen.getByRole('button', { name: 'Connect Google Calendar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Connect Google Tasks' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Connect Linear' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Connect Notion' })).toBeNull();
    expect(screen.getAllByText('Available soon')).toHaveLength(2);
  });
});
