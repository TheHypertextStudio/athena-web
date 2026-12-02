/**
 * Shared types and constants for the recursive work-view filter builder.
 */
import type { ViewTarget } from '@docket/work/view-contract';
import type { ReactNode } from 'react';

import type {
  WorkViewFacetResponseForTarget,
  WorkViewFilterDraftFor,
  WorkViewFilterFieldKey,
  WorkViewFilterFor,
} from '../view-state';

/** Group node inside a work-view filter draft tree. */
export type DraftGroup<TTarget extends ViewTarget> = Extract<
  WorkViewFilterDraftFor<TTarget>,
  { readonly kind: 'group' }
>;

/** Predicate leaf node inside a work-view filter draft tree. */
export type DraftPredicate<TTarget extends ViewTarget> = Extract<
  WorkViewFilterDraftFor<TTarget>,
  { readonly kind: 'predicate' }
>;

/** Stable structural identity mirror of a filter draft tree used to track NOT toggles across edits. */
export interface DraftIdentity {
  readonly id: string;
  readonly children: readonly DraftIdentity[];
}

/** Seeded filter draft fragment with its mirrored identity tree and negated node IDs. */
export interface SeededDraft<TTarget extends ViewTarget> {
  readonly draft: WorkViewFilterDraftFor<TTarget>;
  readonly identity: DraftIdentity;
  readonly negatedNodeIds: ReadonlySet<string>;
}

/** Initialized root editor state seeded from an existing filter or an empty predicate. */
export interface SeededEditorState<TTarget extends ViewTarget> {
  readonly draft: DraftGroup<TTarget>;
  readonly identity: DraftIdentity;
  readonly negatedNodeIds: ReadonlySet<string>;
}

/** Supported input modes for date and datetime filter operands. */
export type TemporalMode = 'absolute' | 'preset' | 'relative';

/** Operators that accept multiple selected choice operands. */
export const SET_OPERATORS: ReadonlySet<string> = new Set([
  'isAnyOf',
  'isNoneOf',
  'includesAny',
  'includesAll',
  'includesNone',
]);

/** Named relative date presets offered by the temporal operand editor. */
export const DATE_PRESETS = [
  'today',
  'yesterday',
  'tomorrow',
  'this-week',
  'next-week',
  'last-week',
  'this-month',
  'next-month',
  'last-month',
] as const;

/** Symbolic relative offset units offered by the temporal operand editor. */
export const RELATIVE_UNITS = ['day', 'week', 'month', 'quarter', 'year'] as const;

/** Browser fallback IANA timezone when the caller does not specify one. */
export const LOCAL_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Props for the shared simple and advanced filter editor. */
export interface FilterBuilderProps<TTarget extends ViewTarget> {
  readonly target: TTarget;
  readonly filter?: WorkViewFilterFor<TTarget> | null;
  readonly timezone?: string;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly trigger?: ReactNode;
  readonly onApply: (filter: WorkViewFilterFor<TTarget>) => void;
  readonly facetResponse?: WorkViewFacetResponseForTarget<TTarget> | undefined;
  readonly facetLoading?: boolean;
  readonly facetHasMore?: boolean;
  readonly facetLoadingMore?: boolean;
  readonly facetError?: unknown;
  readonly onFacetLoadMore?: (() => void) | undefined;
  readonly onFacetRetry?: (() => void) | undefined;
  readonly onFacetRequest?:
    ((field: WorkViewFilterFieldKey<TTarget>, search: string) => void) | undefined;
}
