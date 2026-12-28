/**
 * Facet query request and response schemas for work-view option counts.
 */
import { z } from 'zod';

import {
  createFilterNodeSchema,
  type FieldOperandFor,
  type FilterableFieldKey,
  type FilterNodeFor,
  type ViewContract,
  type ViewDefinitionFor,
} from '../../view-contract';
import { EntityDisplayGlyph } from '../entity-display';
import {
  InitiativeHierarchyWorkViewContext,
  InitiativeViewDefinition,
  ProgramViewDefinition,
  ProgramWorkViewContext,
  ProjectViewDefinition,
  ProjectWorkViewContext,
  TaskViewDefinition,
  TaskWorkViewContext,
} from './definitions';
import { count, enumValues } from './primitives';
import { INITIATIVE_VIEW_CONTRACT, PROGRAM_VIEW_CONTRACT } from './program-initiative-contracts';
import { PROJECT_VIEW_CONTRACT, TASK_VIEW_CONTRACT } from './task-project-contracts';

/** Facet request derived from one target contract. */
export interface WorkViewFacetRequestFor<TContract extends ViewContract, TContext> {
  readonly target: TContract['target'];
  readonly fields: readonly [FilterableFieldKey<TContract>];
  readonly definition: ViewDefinitionFor<TContract>;
  readonly temporaryFilter: FilterNodeFor<TContract> | null;
  readonly context: TContext;
  readonly search?: string;
  readonly cursor?: string;
  readonly limit: number;
}

/** Wire input for a facet request before Zod applies context and paging defaults. */
export type WorkViewFacetRequestInputFor<TContract extends ViewContract, TContext> = Omit<
  WorkViewFacetRequestFor<TContract, TContext>,
  'temporaryFilter' | 'context' | 'limit'
> & {
  readonly temporaryFilter?: FilterNodeFor<TContract> | null;
  readonly context?: TContext;
  readonly limit?: number;
};

function facetRequest<const TContract extends ViewContract, const TContext extends z.ZodType>(
  contract: TContract,
  definition: z.ZodType<ViewDefinitionFor<TContract>, ViewDefinitionFor<TContract>>,
  context: TContext,
): z.ZodType<
  WorkViewFacetRequestFor<TContract, z.output<TContext>>,
  WorkViewFacetRequestInputFor<TContract, z.input<TContext>>
> {
  const organizationContext = context.parse({ kind: 'organization' });
  const fields = Object.entries(contract.fields)
    .filter(([, field]) => field.capabilities.filter === true)
    .map(([key]) => key);
  return z
    .object({
      target: z.literal(contract.target),
      fields: z.array(z.enum(enumValues(fields, 'Facet fields'))).length(1),
      definition,
      temporaryFilter: createFilterNodeSchema(contract).nullable().default(null),
      context: context.default(organizationContext as never),
      search: z.string().trim().min(1).optional(),
      cursor: z.string().optional(),
      limit: z.number().int().min(1).max(100).default(50),
    })
    .strict() as unknown as z.ZodType<
    WorkViewFacetRequestFor<TContract, z.output<TContext>>,
    WorkViewFacetRequestInputFor<TContract, z.input<TContext>>
  >;
}

/** Facet request for Task fields. */
export const TaskWorkViewFacetRequest = facetRequest(
  TASK_VIEW_CONTRACT,
  TaskViewDefinition,
  TaskWorkViewContext,
);
/** Facet request for Project fields. */
export const ProjectWorkViewFacetRequest = facetRequest(
  PROJECT_VIEW_CONTRACT,
  ProjectViewDefinition,
  ProjectWorkViewContext,
);
/** Facet request for Program fields. */
export const ProgramWorkViewFacetRequest = facetRequest(
  PROGRAM_VIEW_CONTRACT,
  ProgramViewDefinition,
  ProgramWorkViewContext,
);
/** Facet request for Initiative fields. */
export const InitiativeWorkViewFacetRequest = facetRequest(
  INITIATIVE_VIEW_CONTRACT,
  InitiativeViewDefinition,
  InitiativeHierarchyWorkViewContext,
);

/** Target-discriminated request for option counts and searchable relation facets. */
export const WorkViewFacetRequest = z.union([
  TaskWorkViewFacetRequest,
  ProjectWorkViewFacetRequest,
  ProgramWorkViewFacetRequest,
  InitiativeWorkViewFacetRequest,
]);
/** A validated work-view facet request. */
export type WorkViewFacetRequest = z.infer<typeof WorkViewFacetRequest>;

/** Selectable value entry inside a field facet bucket. */
export interface WorkViewFacetOption<
  TContract extends ViewContract,
  TField extends FilterableFieldKey<TContract>,
> {
  readonly value: FieldOperandFor<TContract, TField>;
  readonly label: string;
  readonly icon?: z.infer<typeof EntityDisplayGlyph> | null;
  readonly count: number;
}

/** One field-specific option bucket returned by the facet operation. */
export type WorkViewFacetBucketFor<TContract extends ViewContract> = {
  [TField in FilterableFieldKey<TContract>]: {
    readonly field: TField;
    readonly options: readonly WorkViewFacetOption<TContract, TField>[];
    readonly emptyCount: number;
    readonly nextCursor: string | null;
  };
}[FilterableFieldKey<TContract>];

/** Facet result derived from one target contract. */
export interface WorkViewFacetResponseFor<TContract extends ViewContract> {
  readonly target: TContract['target'];
  readonly buckets: readonly WorkViewFacetBucketFor<TContract>[];
  readonly distinctCount: number;
}

function facetResponse<const TContract extends ViewContract>(
  contract: TContract,
): z.ZodType<WorkViewFacetResponseFor<TContract>> {
  const variants: z.ZodObject<z.ZodRawShape>[] = [];
  for (const [fieldKey, field] of Object.entries(contract.fields)) {
    /* v8 ignore next -- @preserve current contracts expose facets for every declared field. */
    if (field.capabilities.filter !== true) continue;
    variants.push(
      z
        .object({
          field: z.literal(fieldKey),
          options: z.array(
            z
              .object({
                value: field.operandSchema ?? field.schema,
                label: z.string(),
                icon: EntityDisplayGlyph.nullable().optional(),
                count,
              })
              .strict(),
          ),
          emptyCount: count,
          nextCursor: z.string().nullable(),
        })
        .strict(),
    );
  }
  return z
    .object({
      target: z.literal(contract.target),
      buckets: z.array(
        z.union(variants as [z.ZodObject<z.ZodRawShape>, z.ZodObject<z.ZodRawShape>]),
      ),
      distinctCount: count,
    })
    .strict() as unknown as z.ZodType<WorkViewFacetResponseFor<TContract>>;
}

/** Typed Task facet result. */
export const TaskWorkViewFacetResponse = facetResponse(TASK_VIEW_CONTRACT);
/** Typed Project facet result. */
export const ProjectWorkViewFacetResponse = facetResponse(PROJECT_VIEW_CONTRACT);
/** Typed Program facet result. */
export const ProgramWorkViewFacetResponse = facetResponse(PROGRAM_VIEW_CONTRACT);
/** Typed Initiative facet result. */
export const InitiativeWorkViewFacetResponse = facetResponse(INITIATIVE_VIEW_CONTRACT);

/** Target-discriminated option counts and searchable relation facets. */
export const WorkViewFacetResponse = z.union([
  TaskWorkViewFacetResponse,
  ProjectWorkViewFacetResponse,
  ProgramWorkViewFacetResponse,
  InitiativeWorkViewFacetResponse,
]);
/** A validated work-view facet response. */
export type WorkViewFacetResponse = z.infer<typeof WorkViewFacetResponse>;
