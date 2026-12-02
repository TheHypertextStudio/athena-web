/**
 * Runtime view definition schemas, contextual boundary schemas, and union filter types.
 */
import { z } from 'zod';
import { TeamId } from '@docket/identity-access/ids';

import { InitiativeId, ProgramId, ProjectId } from '../../ids';
import {
  createFilterNodeSchema,
  VIEW_LAYOUTS,
  type FilterNodeFor,
  type ViewContract,
  type ViewDefinitionFor,
} from '../../view-contract';
import { enumValues } from './primitives';
import { INITIATIVE_VIEW_CONTRACT, PROGRAM_VIEW_CONTRACT } from './program-initiative-contracts';
import { PROJECT_VIEW_CONTRACT, TASK_VIEW_CONTRACT } from './task-project-contracts';

/** Build a strict runtime schema from a literal work-view contract. */
export function createViewDefinitionSchema<const TContract extends ViewContract>(
  contract: TContract,
): z.ZodType<ViewDefinitionFor<TContract>, ViewDefinitionFor<TContract>> {
  const groupFields = Object.entries(contract.fields)
    .filter(([, field]) => field.capabilities.group === true)
    .map(([key]) => key);
  const sortFields = Object.entries(contract.fields)
    .filter(([, field]) => field.capabilities.sort === true)
    .map(([key]) => key);
  const displayFields = Object.entries(contract.fields)
    .filter(([, field]) => field.capabilities.display === true)
    .map(([key]) => key);
  const filter = createFilterNodeSchema(contract);

  return z
    .object({
      version: z.literal(2),
      target: z.literal(contract.target),
      filter: filter.nullable(),
      arrangement: z
        .object({
          groupBy: z.enum(enumValues(groupFields, 'Group fields')).nullable(),
          subGroupBy: z.enum(enumValues(groupFields, 'Subgroup fields')).nullable(),
          orderBy: z.array(
            z
              .object({
                field: z.enum(enumValues(sortFields, 'Sort fields')),
                direction: z.enum(['asc', 'desc']),
              })
              .strict(),
          ),
        })
        .strict()
        .refine(
          ({ groupBy, subGroupBy }) => groupBy === null || groupBy !== subGroupBy,
          'A subgroup must differ from the primary group.',
        ),
      presentation: z
        .object({
          layout: z.enum(VIEW_LAYOUTS),
          properties: z.array(z.enum(enumValues(displayFields, 'Display fields'))),
          density: z.enum(['comfortable', 'compact']),
          showEmptyGroups: z.boolean(),
        })
        .strict(),
    })
    .strict() as unknown as z.ZodType<ViewDefinitionFor<TContract>, ViewDefinitionFor<TContract>>;
}

/** Runtime schema for a Task view definition. */
export const TaskViewDefinition = createViewDefinitionSchema(TASK_VIEW_CONTRACT);
/** A validated Task view definition. */
export type TaskViewDefinition = ViewDefinitionFor<typeof TASK_VIEW_CONTRACT>;

/** Runtime schema for a Project view definition. */
export const ProjectViewDefinition = createViewDefinitionSchema(PROJECT_VIEW_CONTRACT);
/** A validated Project view definition. */
export type ProjectViewDefinition = ViewDefinitionFor<typeof PROJECT_VIEW_CONTRACT>;

/** Runtime schema for a Program view definition. */
export const ProgramViewDefinition = createViewDefinitionSchema(PROGRAM_VIEW_CONTRACT);
/** A validated Program view definition. */
export type ProgramViewDefinition = ViewDefinitionFor<typeof PROGRAM_VIEW_CONTRACT>;

/** Runtime schema for an Initiative view definition. */
export const InitiativeViewDefinition = createViewDefinitionSchema(INITIATIVE_VIEW_CONTRACT);
/** A validated Initiative view definition. */
export type InitiativeViewDefinition = ViewDefinitionFor<typeof INITIATIVE_VIEW_CONTRACT>;

const OrganizationWorkViewContext = z.object({ kind: z.literal('organization') }).strict();
const TeamWorkViewContext = z.object({ kind: z.literal('team'), teamId: TeamId }).strict();
const ProjectIdWorkViewContext = z
  .object({ kind: z.literal('project'), projectId: ProjectId })
  .strict();
const ProgramIdWorkViewContext = z
  .object({ kind: z.literal('program'), programId: ProgramId })
  .strict();
const InitiativeWorkViewContext = z
  .object({ kind: z.literal('initiative'), initiativeId: InitiativeId })
  .strict();

/** Contexts that may constrain a Task view. */
export const TaskWorkViewContext = z.discriminatedUnion('kind', [
  OrganizationWorkViewContext,
  TeamWorkViewContext,
  ProjectIdWorkViewContext,
  ProgramIdWorkViewContext,
  InitiativeWorkViewContext,
]);

/** Contexts that may constrain a Project view. */
export const ProjectWorkViewContext = z.discriminatedUnion('kind', [
  OrganizationWorkViewContext,
  TeamWorkViewContext,
  ProgramIdWorkViewContext,
  InitiativeWorkViewContext,
]);

/** Contexts that may constrain a Program view. */
export const ProgramWorkViewContext = z.discriminatedUnion('kind', [
  OrganizationWorkViewContext,
  InitiativeWorkViewContext,
]);

/** Contexts that may constrain an Initiative hierarchy view. */
export const InitiativeHierarchyWorkViewContext = z.discriminatedUnion('kind', [
  OrganizationWorkViewContext,
  InitiativeWorkViewContext,
]);

/** A contextual boundary applied before saved and temporary filters. */
export const WorkViewContext = z.discriminatedUnion('kind', [
  OrganizationWorkViewContext,
  TeamWorkViewContext,
  ProjectIdWorkViewContext,
  ProgramIdWorkViewContext,
  InitiativeWorkViewContext,
]);
/** A validated contextual boundary. */
export type WorkViewContext = z.infer<typeof WorkViewContext>;

/** One target-specific filter node accepted by query routes and saved views. */
export type AnyWorkViewFilter =
  | FilterNodeFor<typeof TASK_VIEW_CONTRACT>
  | FilterNodeFor<typeof PROJECT_VIEW_CONTRACT>
  | FilterNodeFor<typeof PROGRAM_VIEW_CONTRACT>
  | FilterNodeFor<typeof INITIATIVE_VIEW_CONTRACT>;
