/**
 * Typed contracts and transport schemas for server-executed work views.
 *
 * @remarks
 * Field declarations are the source of truth for filter operands, sort keys, group keys,
 * displayed properties, runtime validation, SQL compiler registries, and renderer registries.
 */
export {
  InitiativeContributingProject,
  ProgramActivitySummary,
  ProjectViewMilestone,
  WorkViewActor,
} from './work-view-projections';
export { WorkViewGroup } from './work-view-group';

export {
  AbsoluteDateOperand,
  ActorOperand,
  CanonicalViewQuery,
  CurrentActorOperand,
  DateOperand,
  FractionalRank,
  InitiativeStatusKey,
  LiteralActorOperand,
  PresetDateOperand,
  ProgramStatusKey,
  ProjectStatusKey,
  RelativeDateOperand,
  TaskStatusKey,
  TimestampOperand,
  ViewCursorValue,
  ViewInstanceKey,
  type ViewCursor,
} from './work-view/primitives';

export { PROJECT_VIEW_CONTRACT, TASK_VIEW_CONTRACT } from './work-view/task-project-contracts';
export {
  INITIATIVE_VIEW_CONTRACT,
  PROGRAM_VIEW_CONTRACT,
} from './work-view/program-initiative-contracts';

export {
  createViewDefinitionSchema,
  InitiativeHierarchyWorkViewContext,
  InitiativeViewDefinition,
  ProgramViewDefinition,
  ProgramWorkViewContext,
  ProjectViewDefinition,
  ProjectWorkViewContext,
  TaskViewDefinition,
  TaskWorkViewContext,
  WorkViewContext,
  type AnyWorkViewFilter,
} from './work-view/definitions';

export {
  InitiativeViewRow,
  ProgramViewRow,
  ProjectViewRow,
  TaskViewRow,
  WorkViewLiveSession,
} from './work-view/rows';

export {
  InitiativeWorkViewQueryRequest,
  ProgramWorkViewQueryRequest,
  ProjectWorkViewQueryRequest,
  TaskWorkViewQueryRequest,
  WorkViewQueryRequest,
  WorkViewQueryResponse,
} from './work-view/query';

export {
  InitiativeWorkViewFacetRequest,
  InitiativeWorkViewFacetResponse,
  ProgramWorkViewFacetRequest,
  ProgramWorkViewFacetResponse,
  ProjectWorkViewFacetRequest,
  ProjectWorkViewFacetResponse,
  TaskWorkViewFacetRequest,
  TaskWorkViewFacetResponse,
  WorkViewFacetRequest,
  WorkViewFacetResponse,
  type WorkViewFacetBucketFor,
  type WorkViewFacetRequestFor,
  type WorkViewFacetRequestInputFor,
  type WorkViewFacetResponseFor,
} from './work-view/facets';

export {
  InitiativeWorkViewOrderRequest,
  ProgramWorkViewOrderRequest,
  ProjectWorkViewOrderRequest,
  TaskWorkViewOrderRequest,
  WorkViewOrderRequest,
  WorkViewOrderResponse,
} from './work-view/order';

export {
  PersonalWorkViewState,
  resolveWorkViewDefinition,
  SavedWorkViewRef,
  type PersonalWorkViewStateFor,
  type ResolveWorkViewDefinitionInput,
  type WorkViewPersonalOverride,
} from './work-view/personal-state';
