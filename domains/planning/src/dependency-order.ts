/** Dependency-respecting order for a ranked list of work, in time that stays close to linear. */

/** The parts of an item that decide its place, and what to do when a cycle blocks everything. */
export interface DependencyOrderOptions<T> {
  /** The item's id. When two items share one, the last is kept in the first one's place. */
  readonly idOf: (item: T) => string;
  /** The ids this item waits for. An id that is not in the list does not hold the item back. */
  readonly blockersOf: (item: T) => Iterable<string>;
  /**
   * The ids in the order a cycle is broken, when every remaining item waits for another.
   * Defaults to the order of the list.
   */
  readonly cycleOrder?: (ids: readonly string[]) => readonly string[];
}

/** A binary min-heap of ranks: the best-ranked ready item is always on top. */
class RankHeap {
  private readonly ranks: number[] = [];

  push(rank: number): void {
    const { ranks } = this;
    let at = ranks.push(rank) - 1;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      const above = ranks[parent] ?? 0;
      if (above <= rank) break;
      ranks[at] = above;
      at = parent;
    }
    ranks[at] = rank;
  }

  pop(): number | undefined {
    const { ranks } = this;
    const top = ranks[0];
    const last = ranks.pop();
    if (last !== undefined && ranks.length > 0) this.sink(last);
    return top;
  }

  private sink(rank: number): void {
    const { ranks } = this;
    let at = 0;
    for (;;) {
      const left = at * 2 + 1;
      const right = left + 1;
      const child = (ranks[right] ?? Infinity) < (ranks[left] ?? Infinity) ? right : left;
      const below = ranks[child] ?? Infinity;
      if (below >= rank) break;
      ranks[at] = below;
      at = child;
    }
    ranks[at] = rank;
  }
}

/** What each item still waits for, and which items it holds back. */
interface DependencyGraph {
  readonly waitingFor: Map<string, number>;
  readonly blocks: ReadonlyMap<string, readonly string[]>;
}

/** Count the blockers that are in the list, and note the items each one holds back. */
function dependencyGraph<T>(
  items: ReadonlyMap<string, T>,
  blockersOf: DependencyOrderOptions<T>['blockersOf'],
): DependencyGraph {
  const waitingFor = new Map<string, number>();
  const blocks = new Map<string, string[]>();
  for (const [id, item] of items) {
    const blockers = [...new Set(blockersOf(item))].filter((blocker) => items.has(blocker));
    waitingFor.set(id, blockers.length);
    for (const blocker of blockers) {
      const held = blocks.get(blocker);
      if (held) held.push(id);
      else blocks.set(blocker, [id]);
    }
  }
  return { waitingFor, blocks };
}

/** Yield the ids that are still in the list when they are asked for, to break cycles with. */
function* stillLeft(
  ids: readonly string[],
  left: ReadonlyMap<string, unknown>,
): Generator<string, undefined> {
  for (const id of ids) if (left.has(id)) yield id;
  return undefined;
}

/**
 * Put ranked items in an order where nothing comes before the work it waits for.
 *
 * @remarks
 * At each step the result takes the best-ranked item whose blockers have all been taken, which is
 * what a repeated scan of the list would pick. A scan costs the square of the list's length, and a
 * person with thousands of open tasks waited many seconds for it; this keeps the ready items in a
 * heap instead, so the cost grows with the items and their dependencies.
 *
 * @param ranked - The items, best first.
 * @param options - How to read ids and blockers, and how to break a cycle.
 * @returns every distinct item once. The function always finishes, on cyclic data too.
 */
export function orderByDependency<T>(
  ranked: readonly T[],
  options: DependencyOrderOptions<T>,
): T[] {
  const left = new Map(ranked.map((item) => [options.idOf(item), item]));
  const ids = [...left.keys()];
  const rankOf = new Map(ids.map((id, rank) => [id, rank]));
  const { waitingFor, blocks } = dependencyGraph(left, options.blockersOf);
  const ready = new RankHeap();
  const release = (id: string): void => {
    ready.push(rankOf.get(id) ?? 0);
  };
  for (const [id, count] of waitingFor) if (count === 0) release(id);

  const ordered: T[] = [];
  const take = (id: string): void => {
    const item = left.get(id);
    // A cycle was broken with this one earlier, and its last blocker has now released it.
    if (item === undefined) return;
    ordered.push(item);
    left.delete(id);
    for (const held of blocks.get(id) ?? []) {
      const count = (waitingFor.get(held) ?? 0) - 1;
      waitingFor.set(held, count);
      if (count === 0) release(held);
    }
  };
  const drain = (): void => {
    for (let rank = ready.pop(); rank !== undefined; rank = ready.pop()) take(ids[rank] ?? '');
  };

  drain();
  // Whatever is left waits for itself through a cycle: take one, then what that releases.
  for (const id of stillLeft(options.cycleOrder?.(ids) ?? ids, left)) {
    take(id);
    drain();
  }
  return ordered;
}
