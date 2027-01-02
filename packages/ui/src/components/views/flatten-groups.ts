import type { Density } from '../shell/ContextProvider';
import type { FlatRow, GroupKey } from './list-view-types';
import { NO_GROUP_ID, NO_GROUP_LABEL } from './list-view-types';

/**
 * Default virtualizer row-height estimate per density. Mirrors the `--row-h` CSS variable
 * (globals.css §density) — the two MUST change together or virtualized scrolling jitters.
 */
export const DENSITY_ROW_HEIGHT: Record<Density, number> = {
  compact: 36,
  comfortable: 40,
  spacious: 48,
};

/** Build the composite collapse key for a sub-group bucket. */
export function subGroupKey(groupId: string, subGroupId: string): string {
  return `${groupId}/${subGroupId}`;
}

/**
 * Flatten grouped items into a linear {@link FlatRow} array, omitting collapsed descendants.
 *
 * @remarks
 * Preserves first-seen order for both buckets and the items within them. A top-level group
 * always emits its header; its sub-group headers and rows are emitted only when the group is
 * expanded, and a sub-group's rows only when that sub-group is also expanded.
 */
export function flattenGroups<TItem>(
  items: readonly TItem[],
  groupBy: ((item: TItem) => GroupKey | null) | null | undefined,
  subGroupBy: ((item: TItem) => GroupKey | null) | undefined,
  collapsed: ReadonlySet<string>,
  getItemKey: (item: TItem, index: number) => string,
): FlatRow<TItem>[] {
  if (!groupBy) {
    return items.map((item, index) => ({
      kind: 'row',
      key: `r:${getItemKey(item, index)}`,
      item,
    }));
  }

  const grouped = groupItems(items, groupBy, subGroupBy, getItemKey);
  const rows: FlatRow<TItem>[] = [];
  const hasSubGroups = Boolean(subGroupBy);

  for (const groupId of grouped.groupOrder) {
    const bucket = grouped.groups.get(groupId);
    /* v8 ignore start -- unreachable: every id in `groupOrder` was set in `groups` above. */
    if (!bucket) continue;
    /* v8 ignore stop */
    appendGroupRows(rows, groupId, bucket, hasSubGroups, collapsed);
  }
  return rows;
}

interface SubGroupItem<TItem> {
  readonly item: TItem;
  readonly key: string;
}

interface SubGroupBucket<TItem> {
  readonly sub: GroupKey;
  readonly items: SubGroupItem<TItem>[];
}

interface GroupBucket<TItem> {
  readonly group: GroupKey;
  readonly subOrder: string[];
  readonly subs: Map<string, SubGroupBucket<TItem>>;
}

interface GroupedItems<TItem> {
  readonly groupOrder: string[];
  readonly groups: Map<string, GroupBucket<TItem>>;
}

const DEFAULT_SUB_GROUP: GroupKey = { id: '__all__', label: '' };

function resolveGroupKey(raw: GroupKey | null): GroupKey {
  return raw ?? { id: NO_GROUP_ID, label: NO_GROUP_LABEL };
}

function getOrCreateGroupBucket<TItem>(
  grouped: GroupedItems<TItem>,
  group: GroupKey,
): GroupBucket<TItem> {
  let bucket = grouped.groups.get(group.id);
  if (!bucket) {
    bucket = { group, subOrder: [], subs: new Map() };
    grouped.groups.set(group.id, bucket);
    grouped.groupOrder.push(group.id);
  }
  return bucket;
}

function getOrCreateSubBucket<TItem>(
  bucket: GroupBucket<TItem>,
  sub: GroupKey,
): SubGroupBucket<TItem> {
  let subBucket = bucket.subs.get(sub.id);
  if (!subBucket) {
    subBucket = { sub, items: [] };
    bucket.subs.set(sub.id, subBucket);
    bucket.subOrder.push(sub.id);
  }
  return subBucket;
}

function groupItems<TItem>(
  items: readonly TItem[],
  groupBy: (item: TItem) => GroupKey | null,
  subGroupBy: ((item: TItem) => GroupKey | null) | undefined,
  getItemKey: (item: TItem, index: number) => string,
): GroupedItems<TItem> {
  const grouped: GroupedItems<TItem> = { groupOrder: [], groups: new Map() };
  items.forEach((item, index) => {
    const bucket = getOrCreateGroupBucket(grouped, resolveGroupKey(groupBy(item)));
    const sub = subGroupBy ? resolveGroupKey(subGroupBy(item)) : DEFAULT_SUB_GROUP;
    const subBucket = getOrCreateSubBucket(bucket, sub);
    subBucket.items.push({ item, key: getItemKey(item, index) });
  });
  return grouped;
}

function appendGroupRows<TItem>(
  rows: FlatRow<TItem>[],
  groupId: string,
  bucket: GroupBucket<TItem>,
  hasSubGroups: boolean,
  collapsed: ReadonlySet<string>,
): void {
  const groupCount = bucket.subOrder.reduce(
    /* v8 ignore next -- the `?.`/`?? 0` only narrow the always-present sub-bucket lookup. */
    (sum, sid) => sum + (bucket.subs.get(sid)?.items.length ?? 0),
    0,
  );
  rows.push({ kind: 'group', key: `g:${groupId}`, group: bucket.group, count: groupCount });
  if (collapsed.has(groupId)) return;

  for (const subId of bucket.subOrder) {
    const subBucket = bucket.subs.get(subId);
    /* v8 ignore start -- unreachable: every id in `subOrder` was set in `bucket.subs` above. */
    if (!subBucket) continue;
    /* v8 ignore stop */
    appendSubGroupRows({
      rows,
      groupId,
      subId,
      group: bucket.group,
      subBucket,
      hasSubGroups,
      collapsed,
    });
  }
}

interface SubGroupEmitContext<TItem> {
  readonly rows: FlatRow<TItem>[];
  readonly groupId: string;
  readonly subId: string;
  readonly group: GroupKey;
  readonly subBucket: SubGroupBucket<TItem>;
  readonly hasSubGroups: boolean;
  readonly collapsed: ReadonlySet<string>;
}

function appendSubGroupRows<TItem>({
  rows,
  groupId,
  subId,
  group,
  subBucket,
  hasSubGroups,
  collapsed,
}: SubGroupEmitContext<TItem>): void {
  if (hasSubGroups) {
    const composite = subGroupKey(groupId, subId);
    rows.push({
      kind: 'subgroup',
      key: `s:${composite}`,
      group,
      subGroup: subBucket.sub,
      count: subBucket.items.length,
    });
    if (collapsed.has(composite)) return;
  }
  for (const entry of subBucket.items) {
    rows.push({ kind: 'row', key: `r:${entry.key}`, item: entry.item });
  }
}
