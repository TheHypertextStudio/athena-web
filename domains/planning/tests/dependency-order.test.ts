import { describe, expect, it } from 'vitest';
import { orderByDependency } from '../src/dependency-order';

interface Item {
  readonly id: string;
  readonly blockers: readonly string[];
}

const item = (id: string, ...blockers: string[]): Item => ({ id, blockers });
const read = { idOf: (value: Item) => value.id, blockersOf: (value: Item) => value.blockers };
const ids = (items: readonly Item[]): string[] => items.map((value) => value.id);

/** The rule stated directly: scan the list for the first item nothing left blocks. */
function byScanning(items: readonly Item[]): Item[] {
  const left = new Map(items.map((value) => [value.id, value]));
  const ordered: Item[] = [];
  while (left.size > 0) {
    const waiting = [...left.values()];
    const next = waiting.find((value) => value.blockers.every((id) => !left.has(id))) ?? waiting[0];
    if (!next) break;
    ordered.push(next);
    left.delete(next.id);
  }
  return ordered;
}

/** A repeatable stream of numbers from 0 up to 1. */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

describe('orderByDependency', () => {
  it('keeps the given order when nothing is blocked', () => {
    expect(ids(orderByDependency([item('c'), item('a'), item('b')], read))).toEqual([
      'c',
      'a',
      'b',
    ]);
  });

  it('takes blocked work as soon as its last blocker is done', () => {
    const items = [item('ship', 'build', 'review'), item('build'), item('review'), item('rest')];
    expect(ids(orderByDependency(items, read))).toEqual(['build', 'review', 'ship', 'rest']);
  });

  it('ignores blockers outside the list and repeated blockers', () => {
    const items = [item('a', 'elsewhere'), item('b', 'c', 'c'), item('c')];
    expect(ids(orderByDependency(items, read))).toEqual(['a', 'c', 'b']);
  });

  it('breaks a cycle in list order, or in the order the caller asks for', () => {
    const cycle = [item('c', 'a'), item('b', 'c'), item('a', 'b'), item('self', 'self')];
    expect(ids(orderByDependency(cycle, read))).toEqual(['c', 'b', 'a', 'self']);
    expect(
      ids(orderByDependency(cycle, { ...read, cycleOrder: (all) => [...all].sort() })),
    ).toEqual(['a', 'c', 'b', 'self']);
  });

  it('keeps the last of two items that share an id', () => {
    const items = [item('a', 'b'), item('b'), item('a')];
    expect(orderByDependency(items, read)).toEqual([item('a'), item('b')]);
  });

  it('matches a plain scan on generated graphs, cycles included', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const next = sequence(seed);
      const size = 1 + Math.floor(next() * 40);
      const items = Array.from({ length: size }, (_, index) =>
        item(
          `t${String(index)}`,
          ...Array.from(
            { length: Math.floor(next() * 3) },
            () => `t${String(Math.floor(next() * (size + 3)))}`,
          ),
        ),
      );
      expect(ids(orderByDependency(items, read))).toEqual(ids(byScanning(items)));
    }
  });

  it('orders twenty thousand items without searching the list for each one', () => {
    let reads = 0;
    const items = Array.from({ length: 20_000 }, (_, index) =>
      index % 4 === 0
        ? item(`t${String(index)}`, `t${String(index + 1)}`)
        : item(`t${String(index)}`),
    );
    const ordered = orderByDependency(items, {
      idOf: read.idOf,
      blockersOf: (value) => {
        reads += 1;
        return value.blockers;
      },
    });
    expect(ordered).toHaveLength(items.length);
    expect(reads).toBe(items.length);
  });
});
