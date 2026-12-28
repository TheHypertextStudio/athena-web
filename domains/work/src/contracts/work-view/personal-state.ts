/**
 * Personal work-view overrides, Hub preference state, and precedence resolution.
 */
import { z } from 'zod';

import { SavedViewId } from '../../ids';
import {
  canonicalizeFilter,
  VIEW_LAYOUTS,
  type DisplayableFieldKey,
  type FilterNodeFor,
  type GroupableFieldKey,
  type LayoutFor,
  type SortableFieldKey,
  type ViewArrangementFor,
  type ViewContract,
  type ViewDefinitionFor,
  type ViewPresentationFor,
} from '../../view-contract';
import { enumValues, ViewInstanceKey } from './primitives';
import { INITIATIVE_VIEW_CONTRACT, PROGRAM_VIEW_CONTRACT } from './program-initiative-contracts';
import { PROJECT_VIEW_CONTRACT, TASK_VIEW_CONTRACT } from './task-project-contracts';

/** A personal override that never copies the saved or workspace-default definition. */
export interface WorkViewPersonalOverride<TContract extends ViewContract> {
  /** Arrangement keys explicitly overridden by the viewer. */
  readonly arrangement?: Partial<ViewArrangementFor<TContract>>;
  /** Presentation keys explicitly overridden by the viewer. */
  readonly presentation?: Partial<ViewPresentationFor<TContract>>;
}

/** Inputs to the deterministic work-view precedence resolver. */
export interface ResolveWorkViewDefinitionInput<TContract extends ViewContract> {
  /** Product fallback used only where no saved view or workspace default supplies state. */
  readonly fallback: ViewDefinitionFor<TContract>;
  /** Saved-view or workspace-default definition. */
  readonly savedOrDefault?: ViewDefinitionFor<TContract> | null;
  /** Personal arrangement and presentation override. */
  readonly personal?: WorkViewPersonalOverride<TContract> | null;
  /** Temporary URL refinement combined with the durable filter through AND. */
  readonly temporaryFilter?: FilterNodeFor<TContract> | null;
}

/** Resolve product, durable, personal, and temporary state in their declared precedence order. */
export function resolveWorkViewDefinition<const TContract extends ViewContract>(
  input: ResolveWorkViewDefinitionInput<TContract>,
): ViewDefinitionFor<TContract> {
  const durable = input.savedOrDefault ?? input.fallback;
  const filter =
    durable.filter && input.temporaryFilter
      ? canonicalizeFilter({ kind: 'all', children: [durable.filter, input.temporaryFilter] })
      : (input.temporaryFilter ?? durable.filter);
  return {
    ...durable,
    filter,
    arrangement: { ...durable.arrangement, ...input.personal?.arrangement },
    presentation: { ...durable.presentation, ...input.personal?.presentation },
  };
}

/** Sort entry inside sparse personal view arrangement state. */
export interface PersonalWorkViewOrderBy<TContract extends ViewContract> {
  readonly field: SortableFieldKey<TContract>;
  readonly direction: 'asc' | 'desc';
}

/** Grouping and ordering overrides for sparse personal view state. */
export interface PersonalWorkViewArrangement<TContract extends ViewContract> {
  readonly groupBy?: GroupableFieldKey<TContract> | null;
  readonly subGroupBy?: GroupableFieldKey<TContract> | null;
  readonly orderBy?: readonly PersonalWorkViewOrderBy<TContract>[];
}

/** Layout and display overrides for sparse personal view state. */
export interface PersonalWorkViewPresentation<TContract extends ViewContract> {
  readonly layout?: LayoutFor<TContract>;
  readonly properties?: readonly DisplayableFieldKey<TContract>[];
  readonly density?: 'comfortable' | 'compact';
  readonly showEmptyGroups?: boolean;
}

/** Sparse personal state for one view contract. */
export interface PersonalWorkViewStateFor<TContract extends ViewContract> {
  readonly instanceKey: ViewInstanceKey;
  readonly target: TContract['target'];
  readonly arrangement?: PersonalWorkViewArrangement<TContract>;
  readonly presentation?: PersonalWorkViewPresentation<TContract>;
  readonly collapsedGroups: readonly string[];
  readonly hiddenBoardColumns: readonly string[];
  readonly favoriteViewIds: readonly z.infer<typeof SavedViewId>[];
  readonly lastUsedLayout?: LayoutFor<TContract>;
}

function preferenceState<const TContract extends ViewContract>(
  contract: TContract,
): z.ZodType<PersonalWorkViewStateFor<TContract>> {
  const groupFields = Object.entries(contract.fields)
    .filter(([, field]) => field.capabilities.group === true)
    .map(([key]) => key);
  const sortFields = Object.entries(contract.fields)
    .filter(([, field]) => field.capabilities.sort === true)
    .map(([key]) => key);
  const displayFields = Object.entries(contract.fields)
    .filter(([, field]) => field.capabilities.display === true)
    .map(([key]) => key);
  return z
    .object({
      instanceKey: ViewInstanceKey,
      target: z.literal(contract.target),
      arrangement: z
        .object({
          groupBy: z.enum(enumValues(groupFields, 'Preference group fields')).nullable().optional(),
          subGroupBy: z
            .enum(enumValues(groupFields, 'Preference subgroup fields'))
            .nullable()
            .optional(),
          orderBy: z
            .array(
              z
                .object({
                  field: z.enum(enumValues(sortFields, 'Preference sort fields')),
                  direction: z.enum(['asc', 'desc']),
                })
                .strict(),
            )
            .optional(),
        })
        .strict()
        .optional(),
      presentation: z
        .object({
          layout: z.enum(VIEW_LAYOUTS).optional(),
          properties: z
            .array(z.enum(enumValues(displayFields, 'Preference display fields')))
            .optional(),
          density: z.enum(['comfortable', 'compact']).optional(),
          showEmptyGroups: z.boolean().optional(),
        })
        .strict()
        .optional(),
      collapsedGroups: z.array(z.string()).default([]),
      hiddenBoardColumns: z.array(z.string()).default([]),
      favoriteViewIds: z.array(SavedViewId).default([]),
      lastUsedLayout: z.enum(VIEW_LAYOUTS).optional(),
    })
    .strict() as unknown as z.ZodType<PersonalWorkViewStateFor<TContract>>;
}

/** Personal work-view state stored in Hub preferences. */
export const PersonalWorkViewState = z.union([
  preferenceState(TASK_VIEW_CONTRACT),
  preferenceState(PROJECT_VIEW_CONTRACT),
  preferenceState(PROGRAM_VIEW_CONTRACT),
  preferenceState(INITIATIVE_VIEW_CONTRACT),
]);
/** A validated personal work-view state entry. */
export type PersonalWorkViewState = z.infer<typeof PersonalWorkViewState>;

/** Reference to a saved view for favorites, tab order, and personal preference state. */
export const SavedWorkViewRef = z
  .object({ savedViewId: SavedViewId, instanceKey: ViewInstanceKey })
  .strict();
