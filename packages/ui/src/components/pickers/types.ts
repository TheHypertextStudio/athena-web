/**
 * `@docket/ui` — shared types for the compact inline property pickers.
 *
 * @remarks
 * The picker family is intentionally *presentational*: every picker takes its choices as a
 * plain, pre-resolved array of {@link PickerOption}s and reports the chosen value through an
 * `onChange` callback. No picker reaches for app data, the RPC client, or the org context —
 * app-data-bound wrappers in `apps/web` resolve members / projects / programs / cycles into
 * options and own the optimistic PATCH. This keeps the shells reusable by BOTH the detail
 * property panels and the create composers, and trivially testable in `@docket/ui`.
 */
import type { ReactNode } from 'react';

/**
 * One selectable choice in a picker menu/listbox.
 *
 * @remarks
 * `value` is the stable identity reported back through `onChange` (an actor id, an enum
 * literal, a project id, …). `label` is the human text shown and matched against the search
 * query. `icon` is an optional leading glyph/avatar node (e.g. a {@link StatusIcon}, a
 * {@link PriorityGlyph}, or an {@link ActorAvatar}). `keywords` add extra search-match terms
 * that are never displayed (e.g. a team key, an email). `disabled` renders the option
 * non-selectable.
 */
export interface PickerOption<TValue extends string = string> {
  /** The stable identity reported back through `onChange`. */
  value: TValue;
  /** The human-readable text shown and matched against the search query. */
  label: string;
  /** Optional section heading rendered before the first adjacent option carrying this value. */
  group?: string | undefined;
  /** Optional leading glyph or avatar node. */
  icon?: ReactNode | undefined;
  /** Optional muted trailing hint (e.g. a count, a date, an email). */
  hint?: string | undefined;
  /**
   * Optional quieter second line under the label, for a choice that needs explaining.
   *
   * @remarks
   * Distinct from {@link PickerOption.hint}, which is a short trailing scrap (a count, a date)
   * on the same line. `supporting` is a full sentence and gets its own line, because some
   * choices are not self-describing from a single word — "Public" and "Private" name a
   * *consequence*, and a person choosing between them deserves to be told what it is at the
   * moment of choosing rather than after the fact.
   */
  supporting?: string | undefined;
  /** Extra non-displayed terms folded into search matching. */
  keywords?: readonly string[] | undefined;
  /** When `true`, the option renders muted and cannot be selected. */
  disabled?: boolean | undefined;
}

/**
 * Whether every word of a query appears somewhere in the given texts, ignoring case.
 *
 * @remarks
 * Words match independently and in any order, so "launch acme" finds the project "Launch" whose
 * keyword is its workspace, "Acme".
 *
 * @param texts - The searchable texts of one choice.
 * @param query - What the person typed; an empty query matches everything.
 */
export function textMatches(texts: readonly string[], query: string): boolean {
  if (query.trim() === '') return true;
  const haystacks = texts.map((text) => text.toLowerCase());
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => haystacks.some((text) => text.includes(word)));
}

/**
 * Whether an option's label and keywords contain every word of a query.
 *
 * @param option - The option to test.
 * @param query - What the person typed.
 * @returns true when the option matches (an empty query matches everything).
 */
export function optionMatches(option: PickerOption, query: string): boolean {
  return textMatches([option.label, ...(option.keywords ?? [])], query);
}
