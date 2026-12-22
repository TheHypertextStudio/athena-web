import { describe, expect, it } from 'vitest';

import { chooseDeferralDay, deferralFriction, type DeferralDay } from '../src/deferral';

const heavy: DeferralDay = { planned: 5, deferred: 2 };
const atThreshold: DeferralDay = { planned: 10, deferred: 3 };
const quiet: DeferralDay = { planned: 5, deferred: 0 };
const empty: DeferralDay = { planned: 0, deferred: 0 };

describe('deferral friction', () => {
  it('asks nothing until a third day loses more than 30% of its work', () => {
    expect(deferralFriction({ days: [heavy, heavy, quiet, empty], taskDeferrals: 1 })).toEqual({
      level: 'none',
      heavyDays: 2,
    });
    expect(
      deferralFriction({ days: [heavy, quiet, heavy, empty, heavy], taskDeferrals: 1 }),
    ).toEqual({ level: 'warn', heavyDays: 3 });
  });

  it('does not count a day that deferred exactly 30%', () => {
    expect(deferralFriction({ days: [heavy, heavy, atThreshold], taskDeferrals: 1 })).toMatchObject(
      { level: 'none' },
    );
  });

  it('asks for a reason from the third deferral of one task, whatever the pattern', () => {
    expect(deferralFriction({ days: [quiet], taskDeferrals: 2 }).level).toBe('none');
    expect(deferralFriction({ days: [quiet], taskDeferrals: 3 }).level).toBe('reason_required');
    expect(deferralFriction({ days: [heavy, heavy, heavy], taskDeferrals: 4 }).level).toBe(
      'reason_required',
    );
  });
});

describe('the day deferred work moves to', () => {
  const days = [
    { date: '2026-12-22', freeMinutes: 10 },
    { date: '2026-12-23', freeMinutes: 60 },
    { date: '2026-12-24', freeMinutes: 200 },
  ];

  it('is the first day with room, counting an exact fit', () => {
    expect(chooseDeferralDay(days, 10)).toBe('2026-12-22');
    expect(chooseDeferralDay(days, 11)).toBe('2026-12-23');
    expect(chooseDeferralDay(days, 60)).toBe('2026-12-23');
  });

  it('is the day with the most room when none fits', () => {
    expect(chooseDeferralDay(days, 480)).toBe('2026-12-24');
    expect(chooseDeferralDay([], 30)).toBeNull();
  });
});
