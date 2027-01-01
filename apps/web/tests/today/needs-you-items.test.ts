import { describe, expect, it } from 'vitest';

import {
  type DecidableItem,
  decidableByTask,
  deferTimes,
  earliestExpiry,
  formatDeferTime,
} from '../../src/components/today/needs-you-items';

const displayTimezone = 'America/Los_Angeles';
const at = (iso: string): Date => new Date(iso);

function question(id: string, taskId: string, expiresAt: string): DecidableItem {
  return {
    kind: 'question',
    question: { id, task: { id: taskId }, expiresAt },
    context: null,
    contextUnavailable: false,
    resources: [],
  } as unknown as DecidableItem;
}

describe('deferTimes', () => {
  it('offers an hour, tonight and tomorrow morning in the display timezone', () => {
    const now = at('2026-10-06T17:00:00.000Z'); // 10 AM in Los Angeles
    expect(deferTimes({ now, displayTimezone, before: null })).toEqual([
      { label: 'For 1 hour', until: '2026-10-06T18:00:00.000Z' },
      { label: 'Until tonight', until: '2026-10-07T02:00:00.000Z' },
      { label: 'Until tomorrow morning', until: '2026-10-07T15:00:00.000Z' },
    ]);
  });

  it('leaves Tonight out once the evening is an hour away or less', () => {
    const now = at('2026-10-07T01:30:00.000Z'); // 6:30 PM in Los Angeles
    const labels = deferTimes({ now, displayTimezone, before: null }).map(({ label }) => label);
    expect(labels).toEqual(['For 1 hour', 'Until tomorrow morning']);
  });

  it('keeps 8 AM across a clock change', () => {
    const now = at('2026-10-31T19:00:00.000Z'); // the day before clocks go back
    expect(deferTimes({ now, displayTimezone, before: null }).at(-1)?.until).toBe(
      '2026-11-01T16:00:00.000Z',
    );
  });

  it('leaves out times at or after a question closes', () => {
    const now = at('2026-10-06T17:00:00.000Z');
    expect(deferTimes({ now, displayTimezone, before: '2026-10-07T02:00:00.000Z' })).toEqual([
      { label: 'For 1 hour', until: '2026-10-06T18:00:00.000Z' },
    ]);
  });
});

describe('formatDeferTime', () => {
  const now = at('2026-10-06T17:00:00.000Z');

  it('shows only the clock for a time today', () => {
    const text = formatDeferTime({ until: '2026-10-07T02:00:00.000Z', now, displayTimezone });
    expect(text).toMatch(/7:00/);
    expect(text).not.toMatch(/Oct/);
  });

  it('adds the date for any other day', () => {
    const text = formatDeferTime({ until: '2026-10-07T15:00:00.000Z', now, displayTimezone });
    expect(text).toMatch(/Oct 7/);
    expect(text).toMatch(/8:00/);
  });
});

describe('items behind a Task row', () => {
  const first = question('q1', 'task-a', '2026-10-08T00:00:00.000Z');
  const second = question('q2', 'task-a', '2026-10-07T00:00:00.000Z');

  it('groups every item on the same Task', () => {
    expect(decidableByTask([first, second]).get('task-a')).toEqual([first, second]);
  });

  it('takes the earliest deadline', () => {
    expect(earliestExpiry([first, second])).toBe('2026-10-07T00:00:00.000Z');
    expect(earliestExpiry([])).toBeNull();
  });
});
