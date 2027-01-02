/** One line for a pair, and none drawn for what a longer chain already says. */
import { describe, expect, it } from 'vitest';

import type { MapLink } from '../src/work-graph-map';
import { quieted } from '../src/work-graph-quiet';

const link = (from: string, to: string): MapLink => ({
  from,
  to,
  key: `${from}>${to}`,
  level: 'container',
  count: 1,
  route: undefined,
  square: false,
  twoWay: false,
  implied: false,
});

const drawn = (links: readonly MapLink[]) =>
  quieted(links)
    .filter((each) => !each.implied)
    .map((each) => each.key);

describe('quieted', () => {
  it('leaves out a line that a longer chain already implies', () => {
    expect(drawn([link('a', 'b'), link('b', 'c'), link('a', 'c')])).toEqual(['a>b', 'b>c']);
  });

  it('draws one line with two heads for boxes that block each other', () => {
    const pair = quieted([link('a', 'b'), link('b', 'a')]);

    expect(pair).toHaveLength(1);
    expect(pair[0]).toMatchObject({ key: 'a>b', twoWay: true, count: 2, implied: false });
  });

  it('keeps everything reachable in a loop', () => {
    expect(drawn([link('a', 'b'), link('b', 'c'), link('c', 'a')])).toHaveLength(3);
  });
});
