/** Fewer lines between boxes: one for a pair, and none that a longer chain already says. */
import { linkKey } from './work-graph-arrange';

/** What pairing and quieting need to know about a line. */
export interface QuietLink {
  readonly key: string;
  readonly from: string;
  readonly to: string;
  readonly count: number;
  readonly twoWay: boolean;
  readonly implied: boolean;
}

/**
 * Pair the lines and mark those a longer chain already says.
 *
 * @remarks
 * Lines are set aside one at a time, and only while what they join is still reached another way,
 * so everything a line said can still be followed.
 */
export function quieted<L extends QuietLink>(links: readonly L[]): L[] {
  const pairs = paired(links);
  const after = leadingOn(pairs);
  return pairs.map((link) => {
    if (link.twoWay) return link;
    after.get(link.from)?.delete(link.to);
    if (reaches(after, link.from, link.to)) return { ...link, implied: true };
    after.get(link.from)?.add(link.to);
    return link;
  });
}

/** Join each pair that block each other into one line. */
function paired<L extends QuietLink>(links: readonly L[]): L[] {
  const pairs = new Map<string, L>();
  for (const link of links) {
    const back = pairs.get(linkKey(link.to, link.from));
    if (back === undefined) pairs.set(link.key, link);
    else pairs.set(back.key, { ...back, twoWay: true, count: back.count + link.count });
  }
  return [...pairs.values()];
}

/** Whether `to` can be reached from `from` along the lines. */
function reaches(after: ReadonlyMap<string, ReadonlySet<string>>, from: string, to: string) {
  const seen = new Set([from]);
  const queue = [from];
  for (const at of queue) {
    for (const next of after.get(at) ?? []) {
      if (next === to) return true;
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return false;
}

/** Where each box leads. A pair that block each other leads both ways. */
function leadingOn(links: readonly QuietLink[]): Map<string, Set<string>> {
  const after = new Map<string, Set<string>>();
  const add = (from: string, to: string) => {
    const known = after.get(from);
    if (known === undefined) after.set(from, new Set([to]));
    else known.add(to);
  };
  for (const link of links) {
    add(link.from, link.to);
    if (link.twoWay) add(link.to, link.from);
  }
  return after;
}
