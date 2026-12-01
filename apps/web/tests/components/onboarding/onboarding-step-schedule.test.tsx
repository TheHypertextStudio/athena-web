import '@testing-library/jest-dom/vitest';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createDefaultScheduleDraft,
  type ScheduleDraft,
} from '../../../src/components/onboarding/schedule-model';
import { StepSchedule } from '../../../src/components/onboarding/step-schedule';

afterEach(cleanup);

describe('StepSchedule', () => {
  it('opens on the calm visual overview and expands inline customization on demand', () => {
    let draft: ScheduleDraft = createDefaultScheduleDraft();
    const onChange = vi.fn((next: ScheduleDraft) => {
      draft = next;
    });
    const onEditingChange = vi.fn();

    const { rerender } = render(
      <StepSchedule
        value={draft}
        onChange={onChange}
        editing={false}
        onEditingChange={onEditingChange}
        calendarConnected
      />,
    );

    expect(screen.getByText('Discovered from Google Calendar')).toBeInTheDocument();
    expect(screen.getByText('Mon – Fri, 9:00 AM – 5:00 PM')).toBeInTheDocument();
    expect(screen.queryByLabelText('Timezone')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Customize schedule' }));
    expect(onEditingChange).toHaveBeenCalledWith(true);

    rerender(
      <StepSchedule
        value={draft}
        onChange={onChange}
        editing
        onEditingChange={onEditingChange}
        calendarConnected
      />,
    );

    expect(screen.getByLabelText('Timezone')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '4-day week' }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        workDays: expect.objectContaining({ Fri: false, Mon: true }),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Set different hours per day' }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ perDayCustom: true }));
  });
});
