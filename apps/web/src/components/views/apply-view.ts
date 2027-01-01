/**
 * `views` — the pure, generic engine that turns a {@link ViewState} (filters + grouping + sort)
 * into a filtered, grouped, sorted shape any Docket list page can render.
 *
 * @remarks
 * This is the framework-agnostic heart of the unified filtering system. It is parameterized over
 * the row type `T` and reads every field through the page's {@link FieldCatalog}, so the same
 * code drives Projects, Programs, Initiatives, Cycles, and Teams — there is no per-page filter
 * logic. It is deliberately UI-free and side-effect-free so it stays unit-reviewable and so its
 * behavior (AND-across-predicates, custom-ranked grouping/sorting, blanks-last) is pinned by
 * tests rather than by a render.
 *
 * The output is the grouped/sorted shape: either one flat ordered row list (no grouping) or an
 * ordered set of {@link AppliedGroup}s (each with a stable id + display label + its ordered
 * rows). A page maps that onto the design-system `EntityList`/`ListView` directly.
 *
 * Robustness mirrors the saved-view engine: an unknown field or a value that cannot be coerced is
 * treated as "no opinion" (it never excludes a row), so a predicate authored elsewhere — or a
 * URL someone hand-edited — can never silently blank a list.
 */
import {
  asScalar,
  EMPTY_GROUP_ID,
  type FieldCatalog,
  type FieldDescriptor,
  filterRows,
  findField,
  labelForValue,
  readValues,
} from '@docket/work/view-fields';

import type { ViewState } from './field-catalog';

export { EMPTY_GROUP_ID, filterRows } from '@docket/work/view-fields';

/** A group bucket produced by {@link applyView} when a grouping is active. */
export interface AppliedGroup<T> {
  /** Stable bucket id (the grouping field's value, or the empty-bucket sentinel). */
  id: string;
  /** Display label for the group header. */
  label: string;
  /**
   * The grouping field's swatch/glyph hint for this bucket (from the matching option), so a
   * header can render the field's domain glyph. `undefined` when the field has no hint.
   */
  hint?: string;
  /** The bucket's rows, in the active sort order. */
  rows: readonly T[];
}

/** The result of {@link applyView}: a flat ordered list, or ordered groups. */
export interface AppliedView<T> {
  /** All matching rows in sort order (the flat list; also the ungrouped render). */
  rows: readonly T[];
  /** The grouped buckets in group order, or `null` when no grouping is active. */
  groups: readonly AppliedGroup<T>[] | null;
}

/**
 * Compare two rows on one field for one directional sort term.
 *
 * @remarks
 * Null-handling is **direction-independent**: a `null` value always sorts last (so blanks never
 * lead a list, ascending *or* descending). For two present values the comparison honors the
 * field's custom {@link FieldDescriptor.rank} (status by lifecycle, priority by urgency) — else
 * orders naturally (numbers numerically, everything else lexically) — and only *that* comparison
 * is negated for a descending term. Returns the final ordered value for this term.
 */
function compareOn<T>(a: T, b: T, field: FieldDescriptor<T>, dir: 'asc' | 'desc'): number {
  const av = field.accessor(a);
  const bv = field.accessor(b);
  // Blanks last regardless of direction.
  if (av === null && bv === null) return 0;
  if (av === null) return 1;
  if (bv === null) return -1;
  let cmp: number;
  if (field.rank) {
    cmp = field.rank(av) - field.rank(bv);
  } else if (typeof av === 'number' && typeof bv === 'number') {
    cmp = av - bv;
  } else {
    const as = String(av);
    const bs = String(bv);
    cmp = as < bs ? -1 : as > bs ? 1 : 0;
  }
  return dir === 'desc' ? -cmp : cmp;
}

/**
 * Sort rows by the ordered sort terms (stable, multi-key); never mutates the input.
 *
 * @typeParam T - The row type.
 * @param rows - The (already filtered) rows to order.
 * @param sort - The ordered sort terms; an empty set leaves input order untouched.
 * @param catalog - The page's field catalog (resolves each term's field).
 * @returns a new, ordered array.
 */
export function sortRows<T>(
  rows: readonly T[],
  sort: readonly ViewSortLike[],
  catalog: FieldCatalog<T>,
): readonly T[] {
  if (sort.length === 0) return rows;
  return [...rows].sort((a, b) => {
    for (const term of sort) {
      const field = findField(catalog, term.field);
      if (!field) continue;
      const cmp = compareOn(a, b, field, term.dir);
      if (cmp !== 0) return cmp;
    }
    return 0;
  });
}

/** The minimal sort-term shape {@link sortRows} reads (field key + direction). */
interface ViewSortLike {
  field: string;
  dir: 'asc' | 'desc';
}

/**
 * The bucket ids one row belongs to under a grouping field.
 *
 * @remarks
 * Exactly one for a scalar field, preserving the previous behavior exactly. A field declaring
 * {@link FieldDescriptor.values} yields one id per value. A row with no values lands in the empty
 * bucket, the same as a `null` scalar.
 */
function bucketIdsFor<T>(field: FieldDescriptor<T>, row: T): readonly string[] {
  if (field.values) {
    const values = readValues(field, row);
    return values.length > 0 ? values : [EMPTY_GROUP_ID];
  }
  return [asScalar(field.accessor(row)) ?? EMPTY_GROUP_ID];
}

/**
 * Bucket already-sorted rows under the grouping field, in the field's rank/option order.
 *
 * @remarks
 * Group order follows, in priority: the field's custom {@link FieldDescriptor.rank} (status by
 * workflow order); else the declared {@link FieldDescriptor.options} order; else the order groups
 * are first encountered in the (already sorted) rows. The synthesized empty bucket (rows with no
 * value for the field) always sorts last. Each bucket's rows preserve the incoming sort order.
 *
 * A field declaring {@link FieldDescriptor.values} places one row in several buckets, so the
 * bucket sizes may sum to more than `sorted.length`. That is the intended reading — a resource
 * used by two initiatives belongs under both — and a caller showing a total must count rows, not
 * sum groups.
 */
function groupRows<T>(sorted: readonly T[], field: FieldDescriptor<T>): readonly AppliedGroup<T>[] {
  const buckets = new Map<string, T[]>();
  const order: string[] = [];
  for (const row of sorted) {
    for (const id of bucketIdsFor(field, row)) {
      let bucket = buckets.get(id);
      if (!bucket) {
        bucket = [];
        buckets.set(id, bucket);
        order.push(id);
      }
      bucket.push(row);
    }
  }

  // Establish the group order: ranked fields and option-declared fields impose a deterministic
  // order; otherwise groups appear in first-seen order. The empty bucket always trails.
  const rankOf = (id: string): number => {
    if (id === EMPTY_GROUP_ID) return Number.POSITIVE_INFINITY;
    if (field.rank) return field.rank(id);
    const declared = field.options?.findIndex((o) => o.value === id) ?? -1;
    if (declared >= 0) return declared;
    return order.indexOf(id) + (field.options ? field.options.length : 0);
  };
  order.sort((a, b) => rankOf(a) - rankOf(b));

  const hintOf = (id: string): string | undefined =>
    field.options?.find((o) => o.value === id)?.hint;

  return order.map((id) => {
    const hint = hintOf(id);
    return {
      id,
      label:
        id === EMPTY_GROUP_ID
          ? (field.emptyGroupLabel ?? `No ${field.label.toLowerCase()}`)
          : labelForValue(field, id),
      ...(hint === undefined ? {} : { hint }),
      rows: buckets.get(id) ?? [],
    };
  });
}

/**
 * Apply a complete {@link ViewState} to a row array: filter, then sort, then group.
 *
 * @remarks
 * The single entry point a list page calls (typically inside a `useMemo` over its loaded query
 * results). Filtering and sorting are applied first; grouping then partitions the sorted rows so
 * within each group the sort order is preserved. When no grouping is active, `groups` is `null`
 * and the page renders the flat `rows`.
 *
 * @typeParam T - The row type.
 * @param rows - The page's loaded rows.
 * @param state - The active {@link ViewState}.
 * @param catalog - The page's {@link FieldCatalog}.
 * @returns the {@link AppliedView} (flat rows + optional groups).
 */
export function applyView<T>(
  rows: readonly T[],
  state: ViewState,
  catalog: FieldCatalog<T>,
): AppliedView<T> {
  const filtered = filterRows(rows, state.filters, catalog);
  const sorted = sortRows(filtered, state.sort, catalog);
  if (!state.groupBy) {
    return { rows: sorted, groups: null };
  }
  const field = findField(catalog, state.groupBy.field);
  if (!field) {
    return { rows: sorted, groups: null };
  }
  return { rows: sorted, groups: groupRows(sorted, field) };
}

export { describeFilterTerm } from './apply-view-describe';
