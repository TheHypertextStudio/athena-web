'use client';

/**
 * Searchable facet-backed checkbox list editor for enum and relation filter predicates.
 */
import { Button, Checkbox, Input, Stack, Text } from '@docket/ui/primitives';
import type { ViewTarget } from '@docket/work/view-contract';
import { useId, type ReactElement } from 'react';

import { PartialLoadBanner } from '@/components/feedback';

import type { WorkViewFacetResponseForTarget, WorkViewFilterFieldMetadata } from '../view-state';
import { filterChoiceLabel } from '../work-template-label';

import { sameKey, selectedOperand, toggleOperandSelection } from './operand-values';

type FacetOptionFor<TTarget extends ViewTarget> =
  WorkViewFacetResponseForTarget<TTarget>['buckets'][number]['options'][number];

/** Props for {@link ChoiceOperandEditor}. */
export interface ChoiceOperandEditorProps<TTarget extends ViewTarget> {
  readonly target: TTarget;
  readonly field: WorkViewFilterFieldMetadata<TTarget>;
  readonly operand: unknown;
  readonly multiple: boolean;
  readonly facetSearch: string;
  readonly onFacetSearchChange: (search: string) => void;
  readonly facetResponse?: WorkViewFacetResponseForTarget<TTarget> | undefined;
  readonly facetLoading: boolean;
  readonly facetHasMore: boolean;
  readonly facetLoadingMore: boolean;
  readonly facetError?: unknown;
  readonly onFacetLoadMore?: (() => void) | undefined;
  readonly onFacetRetry?: (() => void) | undefined;
  readonly onOperandChange: (operand: unknown) => void;
}

interface FacetLoadingNoticeProps {
  readonly loading: boolean;
}

interface FacetLoadFailureProps {
  readonly error: unknown;
  readonly onRetry?: (() => void) | undefined;
}

interface CurrentActorOptionProps {
  readonly operand: unknown;
  readonly multiple: boolean;
  readonly onOperandChange: (operand: unknown) => void;
}

interface FacetOptionRowProps<TTarget extends ViewTarget> {
  readonly target: TTarget;
  readonly option: FacetOptionFor<TTarget>;
  readonly operand: unknown;
  readonly multiple: boolean;
  readonly onOperandChange: (operand: unknown) => void;
}

function FacetLoadingNotice({ loading }: FacetLoadingNoticeProps): ReactElement | null {
  if (!loading) return null;
  return (
    <Text token="body-medium" tone="muted">
      Loading options…
    </Text>
  );
}

function FacetLoadFailure({ error, onRetry }: FacetLoadFailureProps): ReactElement | null {
  if (!error || !onRetry) return null;
  return (
    <PartialLoadBanner title="Could not load filter options" onRetry={onRetry} density="compact">
      The options listed may be incomplete.
    </PartialLoadBanner>
  );
}

function CurrentActorOption({
  operand,
  multiple,
  onOperandChange,
}: CurrentActorOptionProps): ReactElement {
  const currentActor = { kind: 'current-actor' } as const;
  const checkboxId = useId();
  return (
    <label htmlFor={checkboxId}>
      <Checkbox
        id={checkboxId}
        aria-label="Me"
        checked={selectedOperand(operand, currentActor)}
        onChange={(event) => {
          onOperandChange(
            toggleOperandSelection(operand, currentActor, event.target.checked, multiple),
          );
        }}
      />
      <Text as="span" token="label-large">
        Me
      </Text>
    </label>
  );
}

function FacetOptionRow<TTarget extends ViewTarget>({
  target,
  option,
  operand,
  multiple,
  onOperandChange,
}: FacetOptionRowProps<TTarget>): ReactElement {
  const checked = selectedOperand(operand, option.value);
  const matchWord = option.count === 1 ? 'match' : 'matches';
  const matchLabel = `${option.label}, ${String(option.count)} ${matchWord}`;
  return (
    <label>
      <Checkbox
        aria-label={matchLabel}
        checked={checked}
        onChange={(event) => {
          onOperandChange(
            toggleOperandSelection(operand, option.value, event.target.checked, multiple),
          );
        }}
      />
      <Text as="span" token="label-large">
        {filterChoiceLabel(target, option)}
      </Text>
      <Text as="span" token="body-medium" tone="muted">
        {option.count}
      </Text>
    </label>
  );
}

/** Edit an enum or relation predicate operand using searchable facet buckets and counts. */
export function ChoiceOperandEditor<TTarget extends ViewTarget>({
  target,
  field,
  operand,
  multiple,
  facetSearch,
  onFacetSearchChange,
  facetResponse,
  facetLoading,
  facetHasMore,
  facetLoadingMore,
  facetError,
  onFacetLoadMore,
  onFacetRetry,
  onOperandChange,
}: ChoiceOperandEditorProps<TTarget>): ReactElement {
  const bucket = facetResponse?.buckets.find((candidate) => sameKey(candidate.field, field.key));

  return (
    <Stack gap={1}>
      <Input
        variant="filled"
        type="search"
        role="searchbox"
        aria-label={`Search ${field.label} options`}
        placeholder={`Search ${field.label.toLowerCase()}`}
        value={facetSearch}
        onChange={(event) => {
          onFacetSearchChange(event.target.value);
        }}
      />
      <FacetLoadingNotice loading={facetLoading} />
      <FacetLoadFailure error={facetError} onRetry={onFacetRetry} />
      {field.acceptsCurrentActor ? (
        <CurrentActorOption
          operand={operand}
          multiple={multiple}
          onOperandChange={onOperandChange}
        />
      ) : null}
      {bucket?.options.map((option, index) => (
        <FacetOptionRow
          key={`${option.label}-${String(index)}`}
          target={target}
          option={option}
          operand={operand}
          multiple={multiple}
          onOperandChange={onOperandChange}
        />
      ))}
      {facetHasMore && onFacetLoadMore ? (
        <Button
          variant="ghost"
          aria-label={`Load more ${field.label} options`}
          disabled={facetLoadingMore}
          onClick={onFacetLoadMore}
        >
          {facetLoadingMore ? 'Loading more…' : 'Load more options'}
        </Button>
      ) : null}
    </Stack>
  );
}
