import { describe, expect, it } from 'vitest';

import { nameMatch, nameWords } from '../src/name-match';

describe('nameMatch', () => {
  it('finds a title from another form of its words', () => {
    expect(nameMatch('launching Curfew', 'Launch Curfew')).toBe(2);
    expect(nameMatch('shipping the releases', 'Ship release')).toBe(2);
    expect(nameMatch('planned launches', 'Plan the launch')).toBe(2);
    expect(nameMatch('café menu', 'Cafe Menu')).toBe(2);
  });

  it('finds a title inside a longer phrase', () => {
    expect(nameMatch('remaining work for launching Curfew', 'Launch Curfew')).toBeGreaterThan(1);
  });

  it('prefers the title with fewer other words', () => {
    expect(nameMatch('Curfew', 'Curfew')).toBeGreaterThan(
      nameMatch('Curfew', 'Write the Curfew press kit'),
    );
  });

  it('does not match on part of what was asked', () => {
    expect(nameMatch('launching Curfew', 'Launch the website')).toBe(0);
    expect(nameMatch('the remaining work for launching Curfew', 'Work')).toBe(0);
    expect(nameMatch('', 'Work')).toBe(0);
  });

  it('keeps common words when there is nothing else', () => {
    expect(nameWords('To the')).toEqual(['to', 'the']);
  });
});
