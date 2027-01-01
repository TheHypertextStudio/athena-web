/**
 * What a field of some work is, and the pure rules for filtering rows by one.
 *
 * @remarks
 * Every filterable surface declares its fields with these types: the web lists, the web work graph
 * and the assistant's work graph. A filter therefore means the same thing in each of them.
 */
/** The value type of a field, which selects its operators and value-entry affordance. */
export type FieldValueType =
  | 'enum' // a fixed, small set of known values (status, health) chosen from a list
  | 'relation' // an entity id (lead, team) chosen from a resolved set of options
  | 'text' // free text, filtered by substring
  | 'date' // an ISO date, filtered by before/after and sortable chronologically
  | 'number'; // a numeric value, filtered by comparison and sortable

/**
 * A filter operator.
 *
 * @remarks
 * Mirrors the stored `op` union on `ViewFilter` so a toolbar-built predicate
 * is byte-compatible with a saved view. Not every operator applies to every field; the
 * natural set per {@link FieldValueType} is computed by the web toolbar.
 */
export type FilterOperator = 'eq' | 'neq' | 'in' | 'nin' | 'gt' | 'lt' | 'contains';

/** A single filter predicate (field + operator + value). */
export interface ViewFilterTerm {
  /** The {@link FieldDescriptor.key} this predicate filters on. */
  field: string;
  /** The operator. */
  op: FilterOperator;
  /** The compared value: a scalar for scalar ops, a string array for `in`/`nin`. */
  value: unknown;
}

/** One choosable value for an enum/relation field (a stable id + its display label). */
export interface FieldOption {
  /** The stored value (an enum value, or an entity id). */
  value: string;
  /** The human-readable label shown in the chooser and on chips. */
  label: string;
  /**
   * An optional swatch/glyph hint for the option (e.g. a status type or a health token), so a
   * chooser row or a chip can render the field's domain glyph. Opaque to the engine.
   */
  hint?: string;
}

/**
 * A descriptor for one filterable / groupable / sortable field of the row type `T`.
 *
 * @typeParam T - The row type this field reads from (e.g. `ProjectOut`).
 */
export interface FieldDescriptor<T> {
  /** Stable field key, used in the URL and in stored predicates. */
  key: string;
  /** Human noun shown in menus and chips (vocabulary-resolved by the page before being passed). */
  label: string;
  /** Custom label for the trailing group whose rows have no value for this field. */
  emptyGroupLabel?: string;
  /** The value type, which selects the operator set + value-entry affordance. */
  type: FieldValueType;
  /**
   * Read the row's comparable scalar for this field. Returns `null` when the field is unset for
   * the row (a `null` value sorts last and never matches an `eq`/`in` predicate, but does match
   * `nin`/`neq`). Used uniformly by filtering, grouping, and sorting.
   */
  accessor: (row: T) => string | number | null;
  /**
   * Read *every* value the row holds for this field, for the fields where one row legitimately has
   * several — a Library resource used by two initiatives, say.
   *
   * @remarks
   * Deliberately separate from {@link FieldDescriptor.accessor} rather than widening its return
   * type. `accessor` feeds filtering, grouping, **and** sorting; letting it return an array would
   * ripple into every comparison in the apply engine and into every catalog already written
   * against it. Declaring `values` instead is additive: a descriptor without it behaves exactly as
   * before, byte for byte.
   *
   * When present, filtering uses set semantics (`eq` matches if *any* value matches) and grouping
   * fans the row into one bucket per value — so group counts can legitimately sum to more than the
   * row count. Sorting still reads `accessor`, because ordering a row by a set of values has no
   * single honest answer; return the primary value there.
   *
   * An empty array means unset, and is treated exactly like `accessor` returning `null`.
   */
  values?: (row: T) => readonly string[];
  /** Whether this field can group a list. Defaults to `false`. */
  groupable?: boolean;
  /** Whether this field can sort a list. Defaults to `false`. */
  sortable?: boolean;
  /** Whether this field can be filtered. Defaults to `true`. */
  filterable?: boolean;
  /**
   * For `enum`/`relation` fields, the choosable values (sync). Prefer this for small fixed sets
   * (status, health). For relation fields whose options come from another query, pass
   * {@link FieldDescriptor.resolveOptions} instead (or in addition, as a fallback).
   */
  options?: readonly FieldOption[];
  /**
   * For `relation` fields, a lazy resolver returning the choosable options from already-loaded
   * page data (e.g. the org's members for a "Lead" field). Called by the toolbar when its value
   * chooser opens; kept sync because the page already has the data in memory (Phase B loads it
   * via `useApiQuery`), so there is no spinner — the array is computed on demand.
   */
  resolveOptions?: () => readonly FieldOption[];
  /**
   * Resolve a stored value (an enum value or an entity id) to its display label for chips and
   * group headers. Falls back to {@link FieldDescriptor.options} / {@link resolveOptions}, then
   * to the raw value, when omitted.
   */
  resolveLabel?: (value: string) => string;
  /**
   * A custom ordering rank for a value, used by grouping and sorting so a domain field orders by
   * meaning rather than alphabetically (status by workflow order, priority by urgency, health by
   * severity). Lower ranks come first. Omit for natural (lexical / numeric / chronological) order.
   */
  rank?: (value: string | number | null) => number;
}

/** A field catalog: the ordered fields a list declares for the shared toolbar + engine. */
export type FieldCatalog<T> = readonly FieldDescriptor<T>[];

/** Look up a field descriptor by key. */
export function findField<T>(
  catalog: FieldCatalog<T>,
  key: string,
): FieldDescriptor<T> | undefined {
  return catalog.find((field) => field.key === key);
}

/**
 * The choosable options for a field (sync `options`, else lazy `resolveOptions`, else none).
 *
 * @param field - The field descriptor.
 * @returns the field's choosable options, or an empty array for free-entry fields.
 */
export function optionsFor<T>(field: FieldDescriptor<T>): readonly FieldOption[] {
  if (field.options) return field.options;
  if (field.resolveOptions) return field.resolveOptions();
  return [];
}

/**
 * Resolve a stored value to its display label for a chip / group header.
 *
 * @remarks
 * Prefers the field's explicit {@link FieldDescriptor.resolveLabel}, then a matching option's
 * label, then the raw value — so an id with no resolvable name still renders (never blank).
 *
 * @param field - The field descriptor.
 * @param value - The stored value (an enum value or an entity id).
 * @returns the display label.
 */
export function labelForValue<T>(field: FieldDescriptor<T>, value: string): string {
  if (field.resolveLabel) return field.resolveLabel(value);
  const option = optionsFor(field).find((o) => o.value === value);
  if (option) return option.label;
  return value;
}

/** The id of the synthesized bucket rows with no value for the grouping field land in. */
export const EMPTY_GROUP_ID = '\0__none__';

/** Coerce an accessor result to a string for scalar comparison (numbers stringify). */
export function asScalar(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

/** Coerce a stored filter `value` to a set of strings for `in` / `nin`. */
function asScalarSet(value: unknown): Set<string> {
  if (Array.isArray(value)) {
    const out = new Set<string>();
    for (const entry of value) {
      const scalar = asScalar(entry);
      if (scalar !== null) out.add(scalar);
    }
    return out;
  }
  const single = asScalar(value);
  return single === null ? new Set() : new Set([single]);
}

/** Compare a value with a bound. Neither a missing value nor a missing bound is ever past it. */
function isPast(value: string | null, bound: string | null, way: 'gt' | 'lt'): boolean {
  if (bound === null || value === null) return false;
  return way === 'gt' ? value > bound : value < bound;
}

/** Whether a value holds some text, where no text to look for matches everything. */
function containsText(value: string | null, needle: string | null): boolean {
  return needle === null || (value ?? '').toLowerCase().includes(needle.toLowerCase());
}

/** What each operator asks of a field that holds one value. */
const SCALAR_TESTS: Readonly<
  Record<ViewFilterTerm['op'], (actual: string | null, wanted: unknown) => boolean>
> = {
  eq: (actual, wanted) => actual === asScalar(wanted),
  neq: (actual, wanted) => actual !== asScalar(wanted),
  in: (actual, wanted) => actual !== null && asScalarSet(wanted).has(actual),
  nin: (actual, wanted) => actual === null || !asScalarSet(wanted).has(actual),
  contains: (actual, wanted) => containsText(actual, asScalar(wanted)),
  gt: (actual, wanted) => isPast(actual, asScalar(wanted), 'gt'),
  lt: (actual, wanted) => isPast(actual, asScalar(wanted), 'lt'),
};

/**
 * Evaluate a single filter predicate against a row.
 *
 * @remarks
 * An unrecognized field, or a predicate whose value cannot be coerced, is treated as "no
 * opinion" (returns `true`) rather than excluding the row — a malformed predicate must never
 * silently blank a list. `eq`/`in` require a present value; `neq`/`nin` are satisfied by a `null`
 * (an unset field "is not" any concrete value), matching set semantics.
 */
function matchesFilter<T>(
  row: T,
  filter: ViewFilterTerm,
  field: FieldDescriptor<T> | undefined,
): boolean {
  if (!field) return true;
  if (field.values) return matchesMultiFilter(readValues(field, row), filter);
  return SCALAR_TESTS[filter.op](asScalar(field.accessor(row)), filter.value);
}

/**
 * Read a multi-valued field's values, dropping blanks.
 *
 * @remarks
 * Only called for descriptors that declare {@link FieldDescriptor.values}; an empty result means
 * unset and is handled by the callers exactly as a `null` scalar would be.
 */
export function readValues<T>(field: FieldDescriptor<T>, row: T): readonly string[] {
  return field.values ? field.values(row).filter((value) => value.length > 0) : [];
}

/**
 * Evaluate one predicate against a multi-valued field, with set semantics.
 *
 * @remarks
 * A row "is" a value when *any* of its values matches, and "is not" one when none do — so a
 * resource used by both the launch and the billing initiative satisfies `eq launch`. `gt`/`lt`
 * have no meaning over an unordered set and are treated as "no opinion", consistent with how the
 * scalar path treats a predicate it cannot evaluate.
 */
function matchesMultiFilter(values: readonly string[], filter: ViewFilterTerm): boolean {
  switch (filter.op) {
    case 'eq': {
      const expected = asScalar(filter.value);
      return expected !== null && values.includes(expected);
    }
    case 'neq': {
      const expected = asScalar(filter.value);
      return expected === null || !values.includes(expected);
    }
    case 'in': {
      const expected = asScalarSet(filter.value);
      return values.some((value) => expected.has(value));
    }
    case 'nin': {
      const expected = asScalarSet(filter.value);
      return !values.some((value) => expected.has(value));
    }
    case 'contains': {
      const needle = asScalar(filter.value);
      if (needle === null) return true;
      return values.some((value) => value.toLowerCase().includes(needle.toLowerCase()));
    }
    default:
      return true;
  }
}

/**
 * Apply a filter set to the rows (AND across predicates).
 *
 * @typeParam T - The row type.
 * @param rows - The rows to filter (typically the page's loaded query results).
 * @param filters - The active predicates; an empty set passes every row through.
 * @param catalog - The page's field catalog (resolves each predicate's field accessor).
 * @returns the rows satisfying every predicate (input order preserved).
 */
export function filterRows<T>(
  rows: readonly T[],
  filters: readonly ViewFilterTerm[],
  catalog: FieldCatalog<T>,
): readonly T[] {
  if (filters.length === 0) return rows;
  return rows.filter((row) =>
    filters.every((filter) => matchesFilter(row, filter, findField(catalog, filter.field))),
  );
}
