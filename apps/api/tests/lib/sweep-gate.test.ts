import { describe, expect, it } from 'vitest';

import { ACTIVE_WINDOW_MS, createSweepGate } from '../../src/lib/sweep-gate';

const HOUR = 60 * 60_000;
/** Ten past an hour, so a few minutes either side stay inside it. */
const start = Date.parse('2026-05-04T10:10:00.000Z');
const minutes = (count: number): number => start + count * 60_000;

describe('createSweepGate', () => {
  it('runs a sweep it has never run', () => {
    expect(createSweepGate(() => undefined).isDue('search-index', start)).toBe(true);
  });

  it('skips a sweep while nothing has used the database since long before its last run', () => {
    const gate = createSweepGate(() => start - ACTIVE_WINDOW_MS);
    gate.ran('search-index', start);

    expect(gate.isDue('search-index', minutes(5))).toBe(false);
    expect(gate.isDue('search-index', minutes(45))).toBe(false);
  });

  it('keeps the cadence after real use, then stops', () => {
    let usedAt = start - HOUR;
    const gate = createSweepGate(() => usedAt);
    gate.ran('search-index', start);

    usedAt = minutes(3);
    expect(gate.isDue('search-index', minutes(5))).toBe(true);
    gate.ran('search-index', minutes(5));
    expect(gate.isDue('search-index', minutes(10))).toBe(true);
    gate.ran('search-index', minutes(10));
    expect(gate.isDue('search-index', minutes(15))).toBe(false);
  });

  it('runs every sweep once in each clock hour', () => {
    const gate = createSweepGate(() => undefined);
    gate.ran('search-index', start);

    expect(gate.isDue('search-index', minutes(49))).toBe(false);
    expect(gate.isDue('search-index', minutes(50))).toBe(true);
  });

  it('runs when a time the sweep reported has arrived', () => {
    const gate = createSweepGate(() => undefined);
    gate.ran('day-cadence', start, new Date(minutes(20)));

    expect(gate.isDue('day-cadence', minutes(19))).toBe(false);
    expect(gate.isDue('day-cadence', minutes(20))).toBe(true);
  });

  it('keeps each sweep’s history apart', () => {
    const gate = createSweepGate(() => undefined);
    gate.ran('search-index', start);

    expect(gate.isDue('unfurl-resources', minutes(1))).toBe(true);
  });
});
