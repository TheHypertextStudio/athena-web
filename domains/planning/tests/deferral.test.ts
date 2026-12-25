import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DEFERRAL_THRESHOLDS,
  chooseDeferralDay,
  decisionDeferralFriction,
  deferralFriction,
  formatDeferralReason,
  type DeferralDay,
  type DeferralThresholds,
} from '../src/deferral';

const heavy: DeferralDay = { planned: 5, deferred: 2 };
const atThreshold: DeferralDay = { planned: 10, deferred: 3 };
const quiet: DeferralDay = { planned: 5, deferred: 0 };
const empty: DeferralDay = { planned: 0, deferred: 0 };

describe('deferral friction', () => {
  it('exposes the default D6 thresholds', () => {
    expect(DEFAULT_DEFERRAL_THRESHOLDS).toEqual({
      windowDays: 5,
      heavyDayShare: 0.3,
      heavyDaysForWarning: 3,
      itemDeferralThreshold: 3,
      decisionDailyThreshold: 3,
    });
  });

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

  it('supports custom thresholds for task deferrals', () => {
    const strict: DeferralThresholds = {
      windowDays: 3,
      heavyDayShare: 0.25,
      heavyDaysForWarning: 1,
      itemDeferralThreshold: 2,
      decisionDailyThreshold: 2,
    };
    expect(deferralFriction({ days: [atThreshold], taskDeferrals: 1 }, strict)).toEqual({
      level: 'warn',
      heavyDays: 1,
    });
    expect(deferralFriction({ days: [quiet], taskDeferrals: 2 }, strict)).toEqual({
      level: 'reason_required',
      heavyDays: 0,
    });
  });
});

describe('decision deferral friction', () => {
  it('asks nothing below both default thresholds', () => {
    expect(decisionDeferralFriction({ itemDeferrals: 2, recentDecisionDeferrals: 2 })).toEqual({
      level: 'none',
      itemDeferrals: 2,
      recentDecisionDeferrals: 2,
    });
  });

  it('warns at the daily distinct-item threshold', () => {
    expect(decisionDeferralFriction({ itemDeferrals: 1, recentDecisionDeferrals: 3 })).toEqual({
      level: 'warn',
      itemDeferrals: 1,
      recentDecisionDeferrals: 3,
    });
  });

  it('requires a reason at the per-item threshold and prioritizes it over warn', () => {
    expect(decisionDeferralFriction({ itemDeferrals: 3, recentDecisionDeferrals: 1 })).toEqual({
      level: 'reason_required',
      itemDeferrals: 3,
      recentDecisionDeferrals: 1,
    });
    expect(decisionDeferralFriction({ itemDeferrals: 4, recentDecisionDeferrals: 5 })).toEqual({
      level: 'reason_required',
      itemDeferrals: 4,
      recentDecisionDeferrals: 5,
    });
  });

  it('supports custom thresholds for decision deferrals', () => {
    const strict: DeferralThresholds = {
      windowDays: 5,
      heavyDayShare: 0.3,
      heavyDaysForWarning: 3,
      itemDeferralThreshold: 2,
      decisionDailyThreshold: 2,
    };
    expect(
      decisionDeferralFriction({ itemDeferrals: 1, recentDecisionDeferrals: 2 }, strict).level,
    ).toBe('warn');
    expect(
      decisionDeferralFriction({ itemDeferrals: 2, recentDecisionDeferrals: 1 }, strict).level,
    ).toBe('reason_required');
  });
});

describe('formatDeferralReason', () => {
  it('formats preset reasons with and without notes', () => {
    expect(formatDeferralReason({ kind: 'blocked' })).toBe('Blocked.');
    expect(formatDeferralReason({ kind: 'not_important', note: 'Next sprint.' })).toBe(
      'Not important right now. Next sprint.',
    );
    expect(formatDeferralReason({ kind: 'needs_info', note: 'Waiting on legal.' })).toBe(
      'Needs more information. Waiting on legal.',
    );
    expect(formatDeferralReason({ kind: 'other', note: 'Traveling until Monday.' })).toBe(
      'Traveling until Monday.',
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
