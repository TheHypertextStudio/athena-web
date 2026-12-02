/**
 * Manual and group-changing work-view reorder request and response schemas.
 */
import { z } from 'zod';

import { InitiativeId, ProgramId, ProjectId, TaskId } from '../../ids';
import type {
  FieldOperandFor,
  FieldValueFor,
  MutableGroupKey,
  ViewContract,
  ViewFieldDefinition,
} from '../../view-contract';
import {
  InitiativeHierarchyWorkViewContext,
  ProgramWorkViewContext,
  ProjectWorkViewContext,
  TaskWorkViewContext,
} from './definitions';
import { FractionalRank } from './primitives';
import { INITIATIVE_VIEW_CONTRACT, PROGRAM_VIEW_CONTRACT } from './program-initiative-contracts';
import { PROJECT_VIEW_CONTRACT, TASK_VIEW_CONTRACT } from './task-project-contracts';

type RelationManyMutableGroupKey<TContract extends ViewContract> = {
  [
    TField in MutableGroupKey<TContract>
  ]: TContract['fields'][TField]['kind'] extends 'relation-many' ? TField : never;
}[MutableGroupKey<TContract>];

type ScalarMutableGroupKey<TContract extends ViewContract> = Exclude<
  MutableGroupKey<TContract>,
  RelationManyMutableGroupKey<TContract>
>;

type WorkViewOrderFor<TContract extends ViewContract, TId, TContext> =
  | {
      readonly target: TContract['target'];
      readonly itemId: TId;
      readonly context: TContext;
      readonly groupField: null;
      readonly groupValue: null;
      readonly beforeId: TId | null;
      readonly afterId: TId | null;
    }
  | {
      [TField in ScalarMutableGroupKey<TContract>]: {
        readonly target: TContract['target'];
        readonly itemId: TId;
        readonly context: TContext;
        readonly groupField: TField;
        readonly groupValue: null extends FieldValueFor<TContract, TField>
          ? FieldOperandFor<TContract, TField> | null
          : FieldOperandFor<TContract, TField>;
        readonly beforeId: TId | null;
        readonly afterId: TId | null;
      };
    }[ScalarMutableGroupKey<TContract>]
  | {
      [TField in RelationManyMutableGroupKey<TContract>]: {
        readonly target: TContract['target'];
        readonly itemId: TId;
        readonly context: TContext;
        readonly groupField: TField;
        readonly sourceGroupValue: FieldOperandFor<TContract, TField> | null;
        readonly groupValue: FieldOperandFor<TContract, TField> | null;
        readonly beforeId: TId | null;
        readonly afterId: TId | null;
      };
    }[RelationManyMutableGroupKey<TContract>];

type WorkViewOrderInputFor<TContract extends ViewContract, TId, TContext> =
  WorkViewOrderFor<TContract, TId, TContext> extends infer TRequest
    ? TRequest extends { readonly context: TContext }
      ? Omit<TRequest, 'context'> & { readonly context?: TContext }
      : never
    : never;

interface OrderVariantShared<
  TContract extends ViewContract,
  TId extends z.ZodType,
  TContext extends z.ZodType,
> {
  readonly target: TContract['target'];
  readonly itemId: TId;
  readonly context: TContext;
  readonly organizationContext: z.output<TContext>;
}

function buildOrderVariant<
  const TContract extends ViewContract,
  const TId extends z.ZodType,
  const TContext extends z.ZodType,
>(
  shared: OrderVariantShared<TContract, TId, TContext>,
  groupField: string,
  field: ViewFieldDefinition,
): z.ZodObject<z.ZodRawShape> {
  const operand = field.operandSchema ?? field.schema;
  const baseFields = {
    target: z.literal(shared.target),
    itemId: shared.itemId,
    context: shared.context.default(shared.organizationContext as never),
    groupField: z.literal(groupField),
    beforeId: shared.itemId.nullable(),
    afterId: shared.itemId.nullable(),
  };
  if (field.kind === 'relation-many') {
    return z
      .object({
        ...baseFields,
        sourceGroupValue: operand.nullable(),
        groupValue: operand.nullable(),
      })
      .strict();
  }
  const groupValue = field.schema.safeParse(null).success ? z.union([operand, z.null()]) : operand;
  return z.object({ ...baseFields, groupValue }).strict();
}

function orderRequest<
  const TContract extends ViewContract,
  const TId extends z.ZodType,
  const TContext extends z.ZodType,
>(
  contract: TContract,
  itemId: TId,
  context: TContext,
): z.ZodType<
  WorkViewOrderFor<TContract, z.output<TId>, z.output<TContext>>,
  WorkViewOrderInputFor<TContract, z.input<TId>, z.input<TContext>>
> {
  const organizationContext = context.parse({ kind: 'organization' });
  const shared: OrderVariantShared<TContract, TId, TContext> = {
    target: contract.target,
    itemId,
    context,
    organizationContext,
  };
  const variants: z.ZodObject<z.ZodRawShape>[] = [];
  for (const [groupField, field] of Object.entries(contract.fields)) {
    if (field.capabilities.mutateGroup !== true) continue;
    variants.push(buildOrderVariant(shared, groupField, field));
  }
  variants.push(
    z
      .object({
        target: z.literal(contract.target),
        itemId,
        context: context.default(organizationContext as never),
        groupField: z.null(),
        groupValue: z.null(),
        beforeId: itemId.nullable(),
        afterId: itemId.nullable(),
      })
      .strict(),
  );
  return z.union(
    variants as [z.ZodObject<z.ZodRawShape>, z.ZodObject<z.ZodRawShape>],
  ) as unknown as z.ZodType<
    WorkViewOrderFor<TContract, z.output<TId>, z.output<TContext>>,
    WorkViewOrderInputFor<TContract, z.input<TId>, z.input<TContext>>
  >;
}

/** Manual or property-changing Task reorder request. */
export const TaskWorkViewOrderRequest = orderRequest(
  TASK_VIEW_CONTRACT,
  TaskId,
  TaskWorkViewContext,
);
/** Manual or property-changing Project reorder request. */
export const ProjectWorkViewOrderRequest = orderRequest(
  PROJECT_VIEW_CONTRACT,
  ProjectId,
  ProjectWorkViewContext,
);
/** Manual or property-changing Program reorder request. */
export const ProgramWorkViewOrderRequest = orderRequest(
  PROGRAM_VIEW_CONTRACT,
  ProgramId,
  ProgramWorkViewContext,
);
/** Manual or property-changing Initiative reorder request. */
export const InitiativeWorkViewOrderRequest = orderRequest(
  INITIATIVE_VIEW_CONTRACT,
  InitiativeId,
  InitiativeHierarchyWorkViewContext,
);

/** Target-discriminated manual or property-changing reorder request. */
export const WorkViewOrderRequest = z.union([
  TaskWorkViewOrderRequest,
  ProjectWorkViewOrderRequest,
  ProgramWorkViewOrderRequest,
  InitiativeWorkViewOrderRequest,
]);
/** A validated work-view reorder request. */
export type WorkViewOrderRequest = z.infer<typeof WorkViewOrderRequest>;

/** Acknowledgement for one persisted shared work-view reorder. */
export const WorkViewOrderResponse = z
  .object({
    target: z.enum(['task', 'project', 'program', 'initiative']),
    itemId: z.string(),
    rank: FractionalRank,
  })
  .strict();
/** A validated shared work-view reorder acknowledgement. */
export type WorkViewOrderResponse = z.infer<typeof WorkViewOrderResponse>;
