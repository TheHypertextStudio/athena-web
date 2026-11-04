import { WeekPlanOut } from '@docket/planning/scheduling-contract';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { WeekPlanBoard } from '@/components/scheduling-plan/week-plan-board';

const monday = '2026-11-02';
const plan = WeekPlanOut.parse({
  runId: null,
  weekStartDate: monday,
  weekEndDate: '2026-11-08',
  timezone: 'America/Los_Angeles',
  generatedAt: '2026-11-02T16:00:00Z',
  dryRun: true,
  blocks: [
    {
      calendarItemId: null,
      shape: 'deep_writing',
      shapeLabel: 'Writing and planning',
      title: 'Draft the proposal',
      startsAt: '2026-11-02T17:00:00Z',
      endsAt: '2026-11-02T19:00:00Z',
      date: monday,
      minutes: 120,
      organizationId: null,
      organizationName: null,
      location: null,
      workPlaceId: null,
      attendees: [],
      origin: 'scheduler',
      anchorCalendarItemId: null,
      commitmentId: null,
      durationSource: 'requested',
    },
    {
      calendarItemId: null,
      shape: 'interstitial_reading',
      shapeLabel: 'Reading',
      title: 'Read the brief',
      startsAt: '2026-11-03T17:00:00Z',
      endsAt: '2026-11-03T18:00:00Z',
      date: '2026-11-03',
      minutes: 60,
      organizationId: null,
      organizationName: null,
      location: null,
      workPlaceId: null,
      attendees: [],
      origin: 'scheduler',
      anchorCalendarItemId: null,
      commitmentId: null,
      durationSource: 'requested',
    },
  ],
  unplaced: [],
  coverage: {
    availableMinutes: 840,
    scheduledMinutes: 180,
    coveragePercent: 21.4,
    protectedMinutes: 0,
    largestGapMinutes: 240,
    gaps: [],
    withinThreshold: false,
  },
  shapesPresent: ['deep_writing', 'interstitial_reading'],
  userInputCount: 1,
});

afterEach(cleanup);

it('shows the real day totals and changes the readable schedule when a day is selected', () => {
  const onApply = vi.fn();
  render(<WeekPlanBoard plan={plan} reviewing onApply={onApply} />);

  expect(screen.getByRole('heading', { name: 'Review this schedule' })).toBeVisible();
  expect(screen.getByText('Draft the proposal')).toBeVisible();
  const tuesday = screen.getByRole('button', { name: /Tue, 2026-11-03: 1h scheduled/ });
  fireEvent.click(tuesday);
  expect(tuesday).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Read the brief')).toBeVisible();
  expect(screen.queryByText('Draft the proposal')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Add to calendar' }));
  expect(onApply).toHaveBeenCalledOnce();
});
