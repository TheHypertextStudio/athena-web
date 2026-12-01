import '@testing-library/jest-dom/vitest';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { jsonResponse } from '../support/http';

const { capturePost, dailyPlanPost } = vi.hoisted(() => ({
  capturePost: vi.fn(),
  dailyPlanPost: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

vi.mock('../../src/lib/api', () => ({
  api: {
    v1: {
      orgs: { ':orgId': { capture: { $post: capturePost } } },
      'daily-plan': { $post: dailyPlanPost },
    },
  },
}));

import { TodayEmptyState } from '../../src/components/today/today-empty-state';

beforeEach(() => {
  vi.clearAllMocks();
  capturePost.mockResolvedValue(jsonResponse(true, { id: 'task_99' }));
  dailyPlanPost.mockResolvedValue(jsonResponse(true, { id: 'dp_99' }));
});

afterEach(cleanup);

describe('TodayEmptyState', () => {
  it('greets the user cleanly and quick-adds a task directly onto today’s plan', async () => {
    const onPlan = vi.fn();
    const onTaskAdded = vi.fn();

    render(
      <TodayEmptyState
        unplanned
        firstName="Ada"
        orgId="org_1"
        date="2026-12-01"
        onPlan={onPlan}
        onTaskAdded={onTaskAdded}
      />,
    );

    expect(screen.getByText('Fresh slate')).toBeInTheDocument();
    expect(screen.getByText('Your day is wide open, Ada.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Plan today with Athena' }));
    expect(onPlan).toHaveBeenCalledTimes(1);

    expect(screen.getByRole('link', { name: /Connect your calendar/i })).toHaveAttribute(
      'href',
      '/orgs/org_1/settings/integrations',
    );
    expect(screen.getByRole('link', { name: /Browse all tasks/i })).toHaveAttribute(
      'href',
      '/tasks',
    );

    fireEvent.change(screen.getByPlaceholderText('Add your first task for today…'), {
      target: { value: 'Ship onboarding redesign' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add task' }));

    await waitFor(() => {
      expect(capturePost).toHaveBeenCalledWith({
        param: { orgId: 'org_1' },
        json: { text: 'Ship onboarding redesign' },
      });
    });
    expect(dailyPlanPost).toHaveBeenCalledWith({
      json: {
        refOrganizationId: 'org_1',
        refTaskId: 'task_99',
        date: '2026-12-01',
        sort: 0,
      },
    });
    expect(onTaskAdded).toHaveBeenCalledTimes(1);
  });
});
