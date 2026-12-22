import '@testing-library/jest-dom/vitest';

import type { WorkGoal, WorkScreen } from '@docket/work/work-screen-contract';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InitiativeKindFacts } from '@/components/initiatives/kind-screen/initiative-kind-screen';

const LAUNCH: WorkScreen = { dateLabel: 'Launch date', measure: null };
const CAMPAIGN: WorkScreen = {
  dateLabel: 'End date',
  measure: { label: 'Raised', format: 'money' },
};

interface FactValues {
  readonly targetDate?: string;
  readonly goal?: WorkGoal;
}

/** Render the facts for one screen. */
function renderFacts(kind: WorkScreen, values: FactValues = {}, canEdit = true) {
  const onEditDate = vi.fn();
  const onSaveGoal = vi.fn();
  render(
    <InitiativeKindFacts
      screen={kind}
      initiative={{
        targetDate: values.targetDate ?? null,
        targetDateResolution: null,
        targetDateFiscalYearStartMonth: null,
        goal: values.goal ?? null,
      }}
      canEdit={canEdit}
      onEditDate={onEditDate}
      onSaveGoal={onSaveGoal}
    />,
  );
  return { onEditDate, onSaveGoal };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 22, 12) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('InitiativeKindFacts', () => {
  it('shows a launch date and the days left, with no amount', () => {
    renderFacts(LAUNCH, { targetDate: '2027-03-06T00:00:00.000Z' });
    expect(screen.getByText('Mar 6, 2027')).toBeVisible();
    expect(screen.getByText('74 days left')).toBeVisible();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('shows what a campaign has raised and the weekly amount that reaches its goal', () => {
    renderFacts(CAMPAIGN, {
      targetDate: '2027-03-02T00:00:00.000Z',
      goal: { current: 12_400, target: 40_000, currency: 'USD' },
    });
    expect(screen.getByText('$12,400 of $40,000')).toBeVisible();
    expect(screen.getByText('$27,600 to go, or $2,760 a week')).toBeVisible();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '31');
  });

  it('asks for the date and the goal when neither is set', () => {
    const { onEditDate, onSaveGoal } = renderFacts(CAMPAIGN);
    fireEvent.click(screen.getByRole('button', { name: 'Set end date' }));
    expect(onEditDate).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Set goal' }));
    fireEvent.change(screen.getByLabelText('Raised'), { target: { value: '1,250' } });
    fireEvent.change(screen.getByLabelText(/^Goal/), { target: { value: '$40,000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSaveGoal).toHaveBeenCalledWith({ current: 1250, target: 40_000, currency: 'USD' });
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('keeps the form open and names the field when an amount is not a number', () => {
    const { onSaveGoal } = renderFacts(CAMPAIGN);
    fireEvent.click(screen.getByRole('button', { name: 'Set goal' }));
    fireEvent.change(screen.getByLabelText(/^Goal/), { target: { value: 'a lot' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Enter an amount above zero.')).toBeVisible();
    expect(onSaveGoal).not.toHaveBeenCalled();
  });

  it('offers a viewer nothing to change', () => {
    renderFacts(CAMPAIGN, {}, false);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('No goal set')).toBeVisible();
  });
});
