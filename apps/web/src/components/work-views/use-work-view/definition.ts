/**
 * Pure definition merging, comparison, and personal-state projection for work views.
 */
import {
  PersonalWorkViewState,
  type PersonalWorkViewState as PersonalWorkViewStateValue,
  type ViewInstanceKey,
} from '@docket/work/work-view-contract';
import type { ViewTarget } from '@docket/work/view-contract';

import { type WorkViewDefinitionFor, parseWorkViewDefinition } from '../view-state';
import type { DefaultWorkViewRecord, SavedViewFor } from './contracts';

/** Inputs needed to resolve durable, personal, working, and effective view definitions. */
export interface ResolveWorkViewDefinitionInput<TTarget extends ViewTarget> {
  readonly target: TTarget;
  readonly fallback: WorkViewDefinitionFor<TTarget>;
  readonly savedView: SavedViewFor<TTarget> | null | undefined;
  readonly defaultRecord: DefaultWorkViewRecord | null | undefined;
  readonly persistedPersonal: PersonalWorkViewStateValue | undefined;
  readonly ignorePersistedPersonal: boolean;
  readonly workingDefinition: WorkViewDefinitionFor<TTarget> | null;
  readonly temporaryFilter: WorkViewDefinitionFor<TTarget>['filter'];
}

/** Layered definition outputs consumed by queries, facets, and preference writes. */
export interface ResolvedWorkViewDefinitions<TTarget extends ViewTarget> {
  readonly personal: PersonalWorkViewStateValue | null;
  readonly definition: WorkViewDefinitionFor<TTarget>;
  readonly effectiveDefinition: WorkViewDefinitionFor<TTarget>;
}

/** Return true when two definitions have identical arrangement and presentation settings. */
export function sameArrangementOrPresentation<TTarget extends ViewTarget>(
  left: WorkViewDefinitionFor<TTarget>,
  right: WorkViewDefinitionFor<TTarget>,
): boolean {
  return (
    JSON.stringify(left.arrangement) === JSON.stringify(right.arrangement) &&
    JSON.stringify(left.presentation) === JSON.stringify(right.presentation)
  );
}

/** Build a validated personal work-view state entry from an active definition. */
export function personalState<TTarget extends ViewTarget>(
  definition: WorkViewDefinitionFor<TTarget>,
  instanceKey: ViewInstanceKey,
  current?: PersonalWorkViewStateValue,
): PersonalWorkViewStateValue {
  return PersonalWorkViewState.parse({
    instanceKey,
    target: definition.target,
    arrangement: definition.arrangement,
    presentation: definition.presentation,
    collapsedGroups: current?.collapsedGroups ?? [],
    hiddenBoardColumns: current?.hiddenBoardColumns ?? [],
    favoriteViewIds: current?.favoriteViewIds ?? [],
    lastUsedLayout: definition.presentation.layout,
  });
}

function selectDurableDefinition<TTarget extends ViewTarget>(
  input: ResolveWorkViewDefinitionInput<TTarget>,
): WorkViewDefinitionFor<TTarget> {
  const savedValue = input.savedView ? input.savedView.definition : null;
  const defaultValue = input.defaultRecord ? input.defaultRecord.definition : null;
  const savedOrDefaultValue = savedValue ?? defaultValue;
  if (savedOrDefaultValue === null) return input.fallback;
  return parseWorkViewDefinition(input.target, savedOrDefaultValue);
}

function selectPersonalOverride(
  target: ViewTarget,
  persistedPersonal: PersonalWorkViewStateValue | undefined,
  ignorePersistedPersonal: boolean,
): PersonalWorkViewStateValue | null {
  if (ignorePersistedPersonal || !persistedPersonal) return null;
  return persistedPersonal.target === target ? persistedPersonal : null;
}

function mergeTemporaryFilter<TTarget extends ViewTarget>(
  baseFilter: WorkViewDefinitionFor<TTarget>['filter'],
  temporaryFilter: WorkViewDefinitionFor<TTarget>['filter'],
): WorkViewDefinitionFor<TTarget>['filter'] {
  if (baseFilter && temporaryFilter) {
    return { kind: 'all', children: [baseFilter, temporaryFilter] };
  }
  return temporaryFilter ?? baseFilter;
}

/** Merge saved/default, personal, working, and temporary filter layers into active definitions. */
export function resolveWorkViewDefinition<TTarget extends ViewTarget>(
  input: ResolveWorkViewDefinitionInput<TTarget>,
): ResolvedWorkViewDefinitions<TTarget> {
  const durableDefinition = selectDurableDefinition(input);
  const personal = selectPersonalOverride(
    input.target,
    input.persistedPersonal,
    input.ignorePersistedPersonal,
  );
  const resolvedDefinition = parseWorkViewDefinition(input.target, {
    ...durableDefinition,
    arrangement: {
      ...durableDefinition.arrangement,
      ...personal?.arrangement,
    },
    presentation: {
      ...durableDefinition.presentation,
      ...personal?.presentation,
    },
  });
  const definition = input.workingDefinition ?? resolvedDefinition;
  const effectiveDefinition = parseWorkViewDefinition(input.target, {
    ...definition,
    filter: mergeTemporaryFilter(definition.filter, input.temporaryFilter),
  });
  return { personal, definition, effectiveDefinition };
}
