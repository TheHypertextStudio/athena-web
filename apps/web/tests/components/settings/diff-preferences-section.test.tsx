/**
 * Behavior tests for the Activity & diffs group on the Profile settings page.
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

import { DiffPreferencesSection } from '../../../src/components/settings/diff-preferences-section';

function renderSection(
  preferences: Record<string, unknown>,
  afterPatch: Record<string, unknown> = preferences,
): void {
  getPreferences
    .mockResolvedValueOnce(jsonResponse(true, preferences))
    .mockResolvedValue(jsonResponse(true, afterPatch));
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <DiffPreferencesSection />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('DiffPreferencesSection', () => {
  it('defaults to Inline and patches only diffStyle when Line-by-line is selected', async () => {
    patchPreferences.mockResolvedValue(jsonResponse(true, { diffStyle: 'unified' }));
    renderSection({ landing: 'last' }, { landing: 'last', diffStyle: 'unified' });

    const inlineRadio = await screen.findByRole('radio', { name: 'Inline' });
    const linesRadio = screen.getByRole('radio', { name: 'Line-by-line' });
    await waitFor(() => {
      expect(inlineRadio).toBeEnabled();
    });
    expect(inlineRadio).toBeChecked();

    fireEvent.click(linesRadio);

    await waitFor(() => {
      expect(patchPreferences).toHaveBeenCalledTimes(1);
    });
    expect(firstJson(patchPreferences.mock.calls)).toEqual({ diffStyle: 'unified' });
    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'Line-by-line' })).toBeChecked();
    });
  });

  it('announces a failed read instead of rendering the choice', async () => {
    getPreferences.mockResolvedValue(jsonResponse(false, { title: 'boom' }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <DiffPreferencesSection />
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
  });
});
