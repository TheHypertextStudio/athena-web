/** Turn the names in a request's filters into the values the graph's fields hold. */
import { nameMatch } from '@docket/work/name-match';
import {
  type FieldOption,
  findField,
  optionsFor,
  type ViewFilterTerm,
} from '@docket/work/view-fields';
import { UNSET, type WorkGraphField } from '@docket/work-graph/catalog';

import type { GraphFilter } from './contract';

/** Filters ready to use, or a sentence that says which name is unknown. */
export type ResolvedFilters =
  { readonly terms: readonly ViewFilterTerm[] } | { readonly problem: string };

/** Names to suggest when one is unknown. A longer list would not help anybody choose. */
const MOST_SUGGESTED = 12;

const SELF = new Set(['me', 'myself']);
const NOT_SET = new Set(['none', 'unset', 'nobody', 'unassigned']);

/** The options a value stands for. A name that several options fit equally well means all of them. */
function optionsNamed(options: readonly FieldOption[], value: string): readonly string[] {
  const wanted = value.trim().toLowerCase();
  const exact = options.filter(
    (option) => option.value === value || option.label.toLowerCase() === wanted,
  );
  if (exact.length > 0) return exact.map((option) => option.value);
  const scored = options.map((option) => ({ option, score: nameMatch(value, option.label) }));
  const best = Math.max(0, ...scored.map(({ score }) => score));
  return best === 0
    ? []
    : scored.filter(({ score }) => score === best).map(({ option }) => option.value);
}

function meaning(value: string, options: readonly FieldOption[], actorId: string) {
  const word = value.trim().toLowerCase();
  if (SELF.has(word) && options.some((option) => option.value === actorId)) return [actorId];
  if (NOT_SET.has(word) && options.some((option) => option.value === UNSET)) return [UNSET];
  return optionsNamed(options, value);
}

function unknown(field: WorkGraphField, value: string, options: readonly FieldOption[]): string {
  const names = options.filter((option) => option.value !== UNSET).map((option) => option.label);
  const some = names.slice(0, MOST_SUGGESTED).join(', ');
  const more =
    names.length > MOST_SUGGESTED ? ` and ${String(names.length - MOST_SUGGESTED)} more` : '';
  const known = names.length === 0 ? 'There are none here.' : `There is ${some}${more}.`;
  return `No ${field.label.toLowerCase()} here is called "${value}". ${known}`;
}

/**
 * Resolve a request's filters.
 *
 * @param filters - Fields with names or ids.
 * @param catalog - The fields of the graph being filtered.
 * @param actorId - Who "me" is.
 */
export function resolveFilters(
  filters: readonly GraphFilter[],
  catalog: readonly WorkGraphField[],
  actorId: string,
): ResolvedFilters {
  const terms: ViewFilterTerm[] = [];
  for (const filter of filters) {
    const field = findField(catalog, filter.field) as WorkGraphField | undefined;
    if (field === undefined) {
      return {
        problem: `This graph cannot be filtered by ${filter.field}. Ask about one project.`,
      };
    }
    const options = optionsFor(field);
    const values: string[] = [];
    for (const value of filter.values) {
      const found = meaning(value, options, actorId);
      if (found.length === 0) return { problem: unknown(field, value, options) };
      values.push(...found);
    }
    terms.push({ field: field.key, op: filter.not ? 'nin' : 'in', value: values });
  }
  return { terms };
}
