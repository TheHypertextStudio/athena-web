'use client';

/**
 * Leaf predicate row editor for choosing a field, operator, negation, and typed operand value.
 */
import { X } from '@docket/ui/icons';
import { Button, ControlGroup, Select, Stack } from '@docket/ui/primitives';
import type { ViewTarget } from '@docket/work/view-contract';
import { type ReactElement, useEffect, useMemo, useState } from 'react';

import { operatorLabel } from '../filter-editor-labels';
import {
  type WorkViewFacetResponseForTarget,
  type WorkViewFilterDraftFor,
  type WorkViewFilterFieldKey,
  type WorkViewFilterFieldMetadata,
  workViewFilterFieldCatalog,
} from '../view-state';

import { ChoiceOperandEditor } from './choice-operand-editor';
import { type DraftIdentity, type DraftPredicate, SET_OPERATORS } from './contracts';
import { controlValue, firstValue, sameKey } from './operand-values';
import { RangeOperandEditor, ScalarOperandEditor } from './predicate-operand-fields';

/** Props for {@link PredicateDraftEditor}. */
export interface PredicateDraftEditorProps<TTarget extends ViewTarget> {
  readonly target: TTarget;
  readonly timezone: string;
  readonly draft: DraftPredicate<TTarget>;
  readonly identity: DraftIdentity;
  readonly path: readonly number[];
  readonly negatedNodeIds: ReadonlySet<string>;
  readonly facetResponse?: WorkViewFacetResponseForTarget<TTarget> | undefined;
  readonly facetLoading: boolean;
  readonly facetHasMore: boolean;
  readonly facetLoadingMore: boolean;
  readonly facetError?: unknown;
  readonly onFacetLoadMore?: (() => void) | undefined;
  readonly onFacetRetry?: (() => void) | undefined;
  readonly onFacetRequest?:
    ((field: WorkViewFilterFieldKey<TTarget>, search: string) => void) | undefined;
  readonly onReplace: (path: readonly number[], draft: WorkViewFilterDraftFor<TTarget>) => void;
  readonly onNegate: (nodeId: string) => void;
  readonly onRemove?: ((path: readonly number[]) => void) | undefined;
}

interface PredicateControlBarProps<TTarget extends ViewTarget> {
  readonly draft: DraftPredicate<TTarget>;
  readonly identityId: string;
  readonly path: readonly number[];
  readonly fields: readonly WorkViewFilterFieldMetadata<TTarget>[];
  readonly selectedField: WorkViewFilterFieldMetadata<TTarget> | null;
  readonly negated: boolean;
  readonly onSelectField: (rawKey: string) => void;
  readonly onSelectOperator: (operator: string) => void;
  readonly onNegate: (nodeId: string) => void;
  readonly onRemove?: ((path: readonly number[]) => void) | undefined;
}

interface PredicateOperandAreaProps<TTarget extends ViewTarget> {
  readonly target: TTarget;
  readonly timezone: string;
  readonly draft: DraftPredicate<TTarget>;
  readonly selectedField: WorkViewFilterFieldMetadata<TTarget> | null;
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

function isChoiceFieldKind(kind: string | undefined): boolean {
  return kind === 'enum' || kind === 'relation-one' || kind === 'relation-many';
}

function predicateWithOperator<TTarget extends ViewTarget>(
  draft: DraftPredicate<TTarget>,
  operator: string,
  selectedField: WorkViewFilterFieldMetadata<TTarget> | null,
): DraftPredicate<TTarget> {
  if (operator === 'isEmpty' || operator === 'isNotEmpty') {
    return { ...draft, operator };
  }
  if (operator === 'between' || SET_OPERATORS.has(operator)) {
    return { ...draft, operator, operand: [] };
  }
  if (selectedField?.kind === 'boolean') {
    return { ...draft, operator, operand: true };
  }
  return { ...draft, operator, operand: undefined };
}

function PredicateControlBar<TTarget extends ViewTarget>({
  draft,
  identityId,
  path,
  fields,
  selectedField,
  negated,
  onSelectField,
  onSelectOperator,
  onNegate,
  onRemove,
}: PredicateControlBarProps<TTarget>): ReactElement {
  const operators = selectedField?.operators ?? [];
  const conditionNumber = (path.at(-1) ?? 0) + 1;

  return (
    <ControlGroup controlSize="sm">
      <Select
        aria-label="Filter field"
        value={controlValue(draft.field)}
        onChange={(event) => {
          onSelectField(event.target.value);
        }}
      >
        <option value="">Choose field</option>
        {fields.map((field) => (
          <option key={field.key} value={field.key}>
            {field.label}
          </option>
        ))}
      </Select>
      <Select
        aria-label="Filter operator"
        value={draft.operator ?? ''}
        disabled={!selectedField}
        onChange={(event) => {
          onSelectOperator(event.target.value);
        }}
      >
        {operators.map((operator) => (
          <option key={operator} value={operator}>
            {operatorLabel(operator)}
          </option>
        ))}
      </Select>
      <Button
        variant="ghost"
        aria-pressed={negated}
        aria-label={`Negate condition ${String(conditionNumber)}`}
        onClick={() => {
          onNegate(identityId);
        }}
      >
        Not
      </Button>
      {onRemove ? (
        <Button
          variant="ghost"
          iconOnly
          aria-label={`Remove condition ${String(conditionNumber)}`}
          onClick={() => {
            onRemove(path);
          }}
        >
          <X aria-hidden />
        </Button>
      ) : null}
    </ControlGroup>
  );
}

function PredicateOperandArea<TTarget extends ViewTarget>({
  target,
  timezone,
  draft,
  selectedField,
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
}: PredicateOperandAreaProps<TTarget>): ReactElement | null {
  const unary = draft.operator === 'isEmpty' || draft.operator === 'isNotEmpty';
  if (unary || !selectedField) return null;

  if (isChoiceFieldKind(selectedField.kind)) {
    const multiple = draft.operator !== null && SET_OPERATORS.has(draft.operator);
    return (
      <ChoiceOperandEditor
        target={target}
        field={selectedField}
        operand={draft.operand}
        multiple={multiple}
        facetSearch={facetSearch}
        onFacetSearchChange={onFacetSearchChange}
        facetResponse={facetResponse}
        facetLoading={facetLoading}
        facetHasMore={facetHasMore}
        facetLoadingMore={facetLoadingMore}
        facetError={facetError}
        onFacetLoadMore={onFacetLoadMore}
        onFacetRetry={onFacetRetry}
        onOperandChange={onOperandChange}
      />
    );
  }

  if (draft.operator === 'between') {
    return (
      <RangeOperandEditor
        field={selectedField}
        operand={draft.operand}
        timezone={timezone}
        onOperandChange={onOperandChange}
      />
    );
  }

  return (
    <ScalarOperandEditor
      field={selectedField}
      operand={draft.operand}
      timezone={timezone}
      onOperandChange={onOperandChange}
    />
  );
}

/** Edit one predicate condition leaf and its field-specific operand control. */
export function PredicateDraftEditor<TTarget extends ViewTarget>({
  target,
  timezone,
  draft,
  identity,
  path,
  negatedNodeIds,
  facetResponse,
  facetLoading,
  facetHasMore,
  facetLoadingMore,
  facetError,
  onFacetLoadMore,
  onFacetRetry,
  onFacetRequest,
  onReplace,
  onNegate,
  onRemove,
}: PredicateDraftEditorProps<TTarget>): ReactElement {
  const [facetSearch, setFacetSearch] = useState('');
  const fields = useMemo(() => workViewFilterFieldCatalog(target), [target]);
  const selectedField = fields.find((field) => String(field.key) === String(draft.field)) ?? null;
  const choiceField = isChoiceFieldKind(selectedField?.kind);

  useEffect(() => {
    if (!choiceField || !selectedField || !onFacetRequest) return;
    onFacetRequest(selectedField.key, facetSearch);
  }, [choiceField, facetSearch, onFacetRequest, selectedField]);

  return (
    <Stack gap={1}>
      <PredicateControlBar
        draft={draft}
        identityId={identity.id}
        path={path}
        fields={fields}
        selectedField={selectedField}
        negated={negatedNodeIds.has(identity.id)}
        onSelectField={(rawKey) => {
          const field = fields.find((candidate) => sameKey(candidate.key, rawKey)) ?? null;
          onReplace(path, {
            kind: 'predicate',
            field: field ? field.key : null,
            operator: firstValue(field?.operators ?? []),
            ...(field?.kind === 'boolean' ? { operand: true } : {}),
          });
          setFacetSearch('');
        }}
        onSelectOperator={(operator) => {
          onReplace(path, predicateWithOperator(draft, operator, selectedField));
        }}
        onNegate={onNegate}
        onRemove={onRemove}
      />
      <PredicateOperandArea
        target={target}
        timezone={timezone}
        draft={draft}
        selectedField={selectedField}
        facetSearch={facetSearch}
        onFacetSearchChange={setFacetSearch}
        facetResponse={facetResponse}
        facetLoading={facetLoading}
        facetHasMore={facetHasMore}
        facetLoadingMore={facetLoadingMore}
        facetError={facetError}
        onFacetLoadMore={onFacetLoadMore}
        onFacetRetry={onFacetRetry}
        onOperandChange={(operand) => {
          onReplace(path, { ...draft, operand });
        }}
      />
    </Stack>
  );
}
