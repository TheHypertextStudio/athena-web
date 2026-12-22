import { describe, expect, it } from 'vitest';

import {
  daysUntil,
  describeDaysUntil,
  formatAmount,
  goalPace,
  parseAmount,
} from '@/components/initiatives/kind-screen/goal-pace';

const goal = { current: 12_400, target: 40_000, currency: 'USD' };

describe('goal pace', () => {
  it('spreads what is left over the weeks that remain, rounded up', () => {
    // 27,600 over ten weeks is exactly 2,760; one more day would need slightly less.
    expect(goalPace(goal, 70)).toEqual({ percent: 31, remaining: 27_600, perWeek: 2760 });
    expect(goalPace(goal, 71).perWeek).toBe(2722);
  });

  it('gives no weekly amount without a date, in the last week, or after the date', () => {
    for (const days of [null, 7, 0, -3]) expect(goalPace(goal, days).perWeek).toBeNull();
  });

  it('stops at the goal when more than the goal has come in', () => {
    expect(goalPace({ ...goal, current: 50_000 }, 70)).toEqual({
      percent: 100,
      remaining: 0,
      perWeek: null,
    });
  });
});

describe('dates and amounts', () => {
  it('counts calendar days in both directions', () => {
    expect(describeDaysUntil(daysUntil('2027-03-06', '2026-12-22'))).toBe('74 days left');
    expect(describeDaysUntil(1)).toBe('1 day left');
    expect(describeDaysUntil(0)).toBe('Today');
    expect(describeDaysUntil(-2)).toBe('2 days ago');
  });

  it('writes money with cents only when there are some', () => {
    expect(formatAmount(12_400, 'money', 'USD')).toBe('$12,400');
    expect(formatAmount(12_400.5, 'money', 'USD')).toBe('$12,400.50');
    expect(formatAmount(1200, 'number', null)).toBe('1,200');
  });

  it('reads amounts the way people type them and refuses anything else', () => {
    expect(parseAmount(' $12,400.50 ')).toBe(12_400.5);
    expect(parseAmount('40000')).toBe(40_000);
    for (const text of ['', 'lots', '-5', '1.234', '12k']) expect(parseAmount(text)).toBeNull();
  });
});
