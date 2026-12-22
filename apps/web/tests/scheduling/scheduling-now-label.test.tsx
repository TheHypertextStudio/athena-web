import '@testing-library/jest-dom/vitest';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SchedulingCanvas, type ScheduleItem } from '@/components/scheduling';

function timebox(id: string, title: string, startHour: string, endHour: string): ScheduleItem {
  return {
    id,
    title,
    appearance: 'timebox',
    startsAt: `2026-07-01T${startHour}:00:00.000Z`,
    endsAt: `2026-07-01T${endHour}:00:00.000Z`,
  };
}

afterEach(cleanup);

describe('labels under the current-time line', () => {
  it('backs the labels of only the item the line crosses', () => {
    render(
      <SchedulingCanvas
        displayTimezone="UTC"
        lanes={[
          {
            id: 'date',
            label: 'Wed, Jul 1',
            date: '2026-07-01',
            items: [
              timebox('running', 'Running block', '09', '10'),
              timebox('next', 'Next block', '10', '11'),
            ],
          },
        ]}
        now="2026-07-01T09:30:00Z"
        pixelsPerHour={60}
        viewportWidth={500}
      />,
    );

    expect(screen.getByText('Running block')).toHaveClass('bg-surface', 'w-fit');
    expect(screen.getByText('9:00 AM – 10:00 AM')).toHaveClass('bg-surface', 'w-fit');
    expect(screen.getByText('Next block')).not.toHaveClass('bg-surface');
    expect(screen.getByText('10:00 AM – 11:00 AM')).not.toHaveClass('bg-surface');
  });
});
