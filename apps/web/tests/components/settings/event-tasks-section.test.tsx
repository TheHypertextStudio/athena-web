/** A person chooses which kinds of calendar event get tasks, and opens the tasks to edit them. */
import '@testing-library/jest-dom/vitest';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { EventTaskCategory, EventTaskMode } from '@docket/planning/event-tasks';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { jsonResponse } from '../../support/http';

const { getSettings, patchSetting } = vi.hoisted(() => ({
  getSettings: vi.fn(),
  patchSetting: vi.fn(),
}));

vi.mock('../../../src/lib/api', () => ({
  api: {
    v1: {
      me: {
        calendar: { 'event-tasks': { $get: getSettings, ':category': { $patch: patchSetting } } },
      },
    },
  },
}));

import { EventTasksSection } from '../../../src/components/settings/event-tasks-section';

const ORG = '01HZZZZZZZZZZZZZZZZZZZZZZZ';

function settings(travel: EventTaskMode, organizationId: string | null = ORG) {
  const item = (category: EventTaskCategory, mode: EventTaskMode) => ({
    category,
    mode,
    templateId: organizationId ? `template-${category}` : null,
  });
  return { organizationId, items: [item('meeting', 'off'), item('travel', travel)] };
}

function renderSection(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <EventTasksSection />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('EventTasksSection', () => {
  it('shows each kind’s choice and links to its tasks', async () => {
    getSettings.mockResolvedValue(jsonResponse(true, settings('tasks')));
    renderSection();
    expect(await screen.findByRole('combobox', { name: 'Internal meetings' })).toHaveValue('off');
    expect(screen.getByRole('combobox', { name: 'Travel' })).toHaveValue('tasks');
    expect(screen.getByRole('link', { name: 'Edit tasks for travel' })).toHaveAttribute(
      'href',
      `/orgs/${ORG}/work-templates/template-travel`,
    );
  });

  it('saves only the kind that changed', async () => {
    getSettings
      .mockResolvedValueOnce(jsonResponse(true, settings('tasks')))
      .mockResolvedValue(jsonResponse(true, settings('off')));
    patchSetting.mockResolvedValue(jsonResponse(true, settings('off')));
    renderSection();
    fireEvent.change(await screen.findByRole('combobox', { name: 'Travel' }), {
      target: { value: 'off' },
    });
    await waitFor(() => {
      expect(patchSetting).toHaveBeenCalledWith({
        param: { category: 'travel' },
        json: { mode: 'off' },
      });
    });
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Travel' })).toHaveValue('off');
    });
    expect(patchSetting).toHaveBeenCalledTimes(1);
  });

  it('is absent without a personal workspace, and says so when loading fails', async () => {
    getSettings.mockResolvedValueOnce(jsonResponse(true, settings('tasks', null)));
    renderSection();
    await waitFor(() => {
      expect(getSettings).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    cleanup();

    getSettings.mockResolvedValue(jsonResponse(false, { title: 'boom' }));
    renderSection();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
