import '@testing-library/jest-dom/vitest';

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SchedulingCanvas } from '@/components/scheduling';
import { assertDefined } from '@docket/test-utils';

afterEach(cleanup);

const item = (id: string, title: string) => ({
  id,
  title,
  startsAt: '2026-07-01T09:00:00.000Z',
  endsAt: '2026-07-01T09:30:00.000Z',
});

describe('SchedulingCanvas compact cards', () => {
  it('fits the one line of a half-hour card inside its height', () => {
    render(
      <SchedulingCanvas
        displayTimezone="UTC"
        lanes={[
          {
            id: 'date',
            label: 'Wed, Jul 1',
            date: '2026-07-01',
            items: [item('short', 'Reply to the pilot customer')],
          },
        ]}
        pixelsPerHour={48}
        viewportWidth={500}
      />,
    );

    const card = assertDefined(document.querySelector<HTMLElement>('[data-schedule-item="short"]'));
    expect(card).toHaveAttribute('data-item-density', 'compact');
    const body = assertDefined(
      card.querySelector<HTMLElement>('[data-schedule-item-body="short"]'),
    );
    // 24px card: 2px top padding plus the 20px label line leaves the descenders inside the card.
    expect(body).toHaveClass('py-0.5');
    expect(body).not.toHaveClass('py-1');
  });
});
