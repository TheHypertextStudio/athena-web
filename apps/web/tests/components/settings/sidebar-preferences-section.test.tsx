/**
 * Behavior tests for the Sidebar group on the Profile settings page.
 *
 * @remarks
 * The group is the only write surface for Hub preferences `navigation`, which the web sidebar and
 * the Android Work screen both follow. A switch hides or shows one destination, a grip reorders one
 * within its bucket, and each write is a focused PATCH of the navigation group alone.
 */
import '@testing-library/jest-dom/vitest';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { firstJson, jsonResponse } from '../../support/http';

const { getPreferences, patchPreferences } = vi.hoisted(() => ({
  getPreferences: vi.fn(),
  patchPreferences: vi.fn(),
}));

vi.mock('../../../src/lib/api', () => ({
  api: { v1: { hub: { preferences: { $get: getPreferences, $patch: patchPreferences } } } },
}));

import { SidebarPreferencesSection } from '../../../src/components/settings/sidebar-preferences-section';

/** Mount the section against a stored preference body. */
function renderSection(preferences: Record<string, unknown>): void {
  getPreferences.mockResolvedValue(jsonResponse(true, preferences));
  patchPreferences.mockResolvedValue(jsonResponse(true, preferences));
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <SidebarPreferencesSection />
    </QueryClientProvider>,
  );
}

/** Wait until the read settles and the switches accept input. */
async function ready(name: string): Promise<HTMLElement> {
  const toggle = await screen.findByRole('switch', { name });
  await waitFor(() => {
    expect(toggle).toBeEnabled();
  });
  return toggle;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SidebarPreferencesSection', () => {
  it('hides a destination with a focused navigation patch that keeps earlier hides', async () => {
    renderSection({ theme: 'dark', navigation: { hidden: ['home:time'] } });

    const graph = await ready('Show Graph in the sidebar');
    expect(graph).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Show Time in the sidebar' })).toHaveAttribute(
      'aria-checked',
      'false',
    );

    fireEvent.click(graph);

    await waitFor(() => {
      expect(patchPreferences).toHaveBeenCalledTimes(1);
    });
    expect(firstJson(patchPreferences.mock.calls)).toEqual({
      navigation: { hidden: ['home:time', 'workspace:graph'] },
    });
  });

  it('never lets Today, Search or Settings be hidden', async () => {
    renderSection({});
    await ready('Show Graph in the sidebar');

    for (const name of ['Today', 'Search', 'Settings']) {
      expect(screen.getByRole('switch', { name: `Show ${name} in the sidebar` })).toBeDisabled();
    }
  });

  it('reorders within a bucket from the keyboard and stores the whole order', async () => {
    renderSection({});
    await ready('Show Graph in the sidebar');

    const rows = screen.getAllByRole('listitem');
    const workspaceLabels = rows.map((row) => row.textContent);
    const myWorkIndex = workspaceLabels.findIndex((label) => label.includes('My Work'));
    expect(myWorkIndex).toBeGreaterThan(-1);
    const grip = rows[myWorkIndex]?.querySelector('button');
    expect(grip).not.toBeNull();

    fireEvent.keyDown(grip as HTMLElement, { key: 'ArrowDown', altKey: true });

    await waitFor(() => {
      expect(patchPreferences).toHaveBeenCalledTimes(1);
    });
    const order = (firstJson(patchPreferences.mock.calls) as { navigation: { order: string[] } })
      .navigation.order;
    expect(order.indexOf('workspace:triage')).toBeLessThan(order.indexOf('workspace:my-work'));
    expect(order.indexOf('home:today')).toBe(0);
  });
});
