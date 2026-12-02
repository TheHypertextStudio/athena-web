/**
 * Work-view query request and response envelopes across all supported targets.
 */
import { z } from 'zod';

import {
  createFilterNodeSchema,
  type ViewContract,
  type ViewDefinitionFor,
  type ViewTarget,
} from '../../view-contract';
import { WorkViewGroup } from '../work-view-group';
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
import { CanonicalViewQuery, count, ViewCursorValue } from './primitives';
import { INITIATIVE_VIEW_CONTRACT, PROGRAM_VIEW_CONTRACT } from './program-initiative-contracts';
import { InitiativeViewRow, ProgramViewRow, ProjectViewRow, TaskViewRow } from './rows';
import { PROJECT_VIEW_CONTRACT, TASK_VIEW_CONTRACT } from './task-project-contracts';

function queryRequest<const TContract extends ViewContract, const TContext extends z.ZodType>(
  contract: TContract,
  definition: z.ZodType<ViewDefinitionFor<TContract>, ViewDefinitionFor<TContract>>,
  context: TContext,
) {
  const organizationContext = context.parse({ kind: 'organization' });
  return z
    .object({
      target: z.literal(contract.target),
      definition,
      temporaryFilter: createFilterNodeSchema(contract).nullable().default(null),
      context: context.default(organizationContext as never),
      /** Narrow a picker to living work without changing ordinary view defaults. */
      activeOnly: z.boolean().optional(),
      search: z.string().trim().min(1).optional(),
      groupPath: z.array(z.string()).max(2).optional(),
      cursor: ViewCursorValue.nullable().optional(),
      /** Initiative cursors and limits apply to direct matches, not appended ancestor context. */
      limit: z.number().int().min(1).max(100).default(100),
    })
    .strict();
}

/** Task query request body. */
export const TaskWorkViewQueryRequest = queryRequest(
  TASK_VIEW_CONTRACT,
  TaskViewDefinition,
  TaskWorkViewContext,
);
/** Project query request body. */
export const ProjectWorkViewQueryRequest = queryRequest(
  PROJECT_VIEW_CONTRACT,
  ProjectViewDefinition,
  ProjectWorkViewContext,
);
/** Program query request body. */
export const ProgramWorkViewQueryRequest = queryRequest(
  PROGRAM_VIEW_CONTRACT,
  ProgramViewDefinition,
  ProgramWorkViewContext,
);
/** Initiative query request body. */
export const InitiativeWorkViewQueryRequest = queryRequest(
  INITIATIVE_VIEW_CONTRACT,
  InitiativeViewDefinition,
  InitiativeHierarchyWorkViewContext,
);

/** Target-discriminated request body for the server work-view query operation. */
export const WorkViewQueryRequest = z.discriminatedUnion('target', [
  TaskWorkViewQueryRequest,
  ProjectWorkViewQueryRequest,
  ProgramWorkViewQueryRequest,
  InitiativeWorkViewQueryRequest,
]);
/** A validated work-view query request. */
export type WorkViewQueryRequest = z.infer<typeof WorkViewQueryRequest>;

function queryResponse<const TTarget extends ViewTarget, const TRow extends z.ZodType>(
  target: TTarget,
  row: TRow,
) {
  return z
    .object({
      target: z.literal(target),
      /** Initiative pages may add authorized ancestors beyond the direct-match request limit. */
      rows: z.array(row),
      groups: z.array(WorkViewGroup),
      totalCount: count,
      nextCursor: ViewCursorValue.nullable(),
      queryFingerprint: CanonicalViewQuery,
    })
    .strict();
}

/** Target-discriminated keyset page returned by the work-view query operation. */
export const WorkViewQueryResponse = z.discriminatedUnion('target', [
  queryResponse('task', TaskViewRow),
  queryResponse('project', ProjectViewRow),
  queryResponse('program', ProgramViewRow),
  queryResponse('initiative', InitiativeViewRow),
]);
/** A validated work-view query response. */
export type WorkViewQueryResponse = z.infer<typeof WorkViewQueryResponse>;
