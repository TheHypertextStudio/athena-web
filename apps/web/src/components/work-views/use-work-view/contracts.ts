/**
 * Shared types, target-checked schema parsers, and request builders for {@link useWorkView}.
 */
import {
  type InitiativeWorkViewFacetRequest,
  type InitiativeWorkViewQueryRequest,
  type ProgramWorkViewFacetRequest,
  type ProgramWorkViewQueryRequest,
  type ProjectWorkViewFacetRequest,
  type ProjectWorkViewQueryRequest,
  type TaskWorkViewFacetRequest,
  type TaskWorkViewQueryRequest,
  type ViewInstanceKey,
  WorkViewFacetRequest,
  type WorkViewFacetRequest as WorkViewFacetRequestValue,
  WorkViewFacetResponse,
  type WorkViewFacetResponse as WorkViewFacetResponseValue,
  WorkViewQueryRequest,
  type WorkViewQueryRequest as WorkViewQueryRequestValue,
  WorkViewQueryResponse,
  type WorkViewQueryResponse as WorkViewQueryResponseValue,
} from '@docket/work/work-view-contract';
import {
  OrganizationWorkViewDefault,
  type OrganizationWorkViewDefaultBody,
  type SavedWorkViewCreate as SavedWorkViewCreateValue,
  type SavedWorkViewOut,
  SavedWorkViewOut as SavedWorkViewOutSchema,
} from '@docket/work/saved-view-contract';
import type { ViewTarget } from '@docket/work/view-contract';

import { UserFacingError } from '@/lib/problem';

import type { WorkViewGroupPage } from '../renderer-types';
import type {
  WorkViewDefinitionFor,
  WorkViewFacetResponseForTarget,
  WorkViewFilterFieldKey,
  WorkViewFilterFor,
} from '../view-state';

interface QueryRequestByTarget {
  readonly task: ReturnType<typeof TaskWorkViewQueryRequest.parse>;
  readonly project: ReturnType<typeof ProjectWorkViewQueryRequest.parse>;
  readonly program: ReturnType<typeof ProgramWorkViewQueryRequest.parse>;
  readonly initiative: ReturnType<typeof InitiativeWorkViewQueryRequest.parse>;
}

/** Target-bound query request contract. */
export type QueryRequestFor<TTarget extends ViewTarget> = QueryRequestByTarget[TTarget];

interface FacetRequestByTarget {
  readonly task: ReturnType<typeof TaskWorkViewFacetRequest.parse>;
  readonly project: ReturnType<typeof ProjectWorkViewFacetRequest.parse>;
  readonly program: ReturnType<typeof ProgramWorkViewFacetRequest.parse>;
  readonly initiative: ReturnType<typeof InitiativeWorkViewFacetRequest.parse>;
}

/** Target-bound facet request contract. */
export type FacetRequestFor<TTarget extends ViewTarget> = FacetRequestByTarget[TTarget];

/** Target-bound saved view record. */
export type SavedViewFor<TTarget extends ViewTarget> = Extract<
  SavedWorkViewOut,
  { readonly target: TTarget }
>;

interface TargetFilter<TTarget extends ViewTarget> {
  readonly target: TTarget;
}

interface QueryResponseByTarget {
  readonly task: Extract<WorkViewQueryResponseValue, TargetFilter<'task'>>;
  readonly project: Extract<WorkViewQueryResponseValue, TargetFilter<'project'>>;
  readonly program: Extract<WorkViewQueryResponseValue, TargetFilter<'program'>>;
  readonly initiative: Extract<WorkViewQueryResponseValue, TargetFilter<'initiative'>>;
}

/** Target-bound work-view query response contract. */
export type QueryResponseFor<TTarget extends ViewTarget> = QueryResponseByTarget[TTarget];

/** Target-bound work-view facet response contract. */
export type FacetResponseFor<TTarget extends ViewTarget> = WorkViewFacetResponseForTarget<TTarget>;

/** Parsed workspace-default write payload. */
export type DefaultWorkViewInput = ReturnType<typeof OrganizationWorkViewDefaultBody.parse>;

/** Parsed workspace-default response payload. */
export type DefaultWorkViewRecord = ReturnType<typeof OrganizationWorkViewDefault.parse>;

/** Target-bound workspace-default response payload. */
export type DefaultWorkViewFor<TTarget extends ViewTarget> = Extract<
  DefaultWorkViewRecord,
  { readonly target: TTarget }
>;

/** Target-safe inputs for one shared work-view controller instance. */
export interface UseWorkViewOptions<TTarget extends ViewTarget> {
  readonly organizationId: string;
  readonly target: TTarget;
  readonly instanceKey: ViewInstanceKey;
  readonly fallback: WorkViewDefinitionFor<TTarget>;
  readonly context: QueryRequestFor<TTarget>['context'];
  readonly savedView?: SavedViewFor<TTarget> | null;
  readonly temporaryFilter?: WorkViewFilterFor<TTarget> | null;
  /** Transient full-corpus text search that does not alter the durable view definition. */
  readonly search?: string;
  readonly limit?: number;
}

/** Input collected by the Save view action before the controller adds its typed state. */
export interface SaveWorkViewInput {
  readonly name: string;
  readonly scope?: SavedWorkViewCreateValue['scope'];
  readonly teamId?: SavedWorkViewCreateValue['teamId'];
  readonly position?: SavedWorkViewCreateValue['position'];
}

/** Inputs required to construct a target-bound facet request. */
export interface BuildWorkViewFacetRequestInput<TTarget extends ViewTarget> {
  readonly target: TTarget;
  readonly field: WorkViewFilterFieldKey<TTarget>;
  readonly definition: WorkViewDefinitionFor<TTarget>;
  readonly temporaryFilter: WorkViewFilterFor<TTarget> | null;
  readonly context: QueryRequestFor<TTarget>['context'];
  readonly search: string;
}

/** Data and mutations shared by every work-view page renderer. */
export interface WorkViewController<TTarget extends ViewTarget> {
  /** Stable identity for the organization, view instance, request, and timezone execution. */
  readonly executionKey: string;
  readonly timezone: string;
  readonly definition: WorkViewDefinitionFor<TTarget>;
  readonly effectiveDefinition: WorkViewDefinitionFor<TTarget>;
  readonly response: QueryResponseFor<TTarget> | undefined;
  readonly groupPages: readonly WorkViewGroupPage<TTarget>[];
  readonly collapsedGroups: ReadonlySet<string>;
  readonly hiddenBoardColumns: ReadonlySet<string>;
  readonly favoriteViewIds: ReadonlySet<string>;
  readonly facetResponse: WorkViewFacetResponseForTarget<TTarget> | undefined;
  readonly facetMetadataResponse: WorkViewFacetResponseForTarget<TTarget> | undefined;
  readonly loading: boolean;
  readonly loadingMoreRows: boolean;
  readonly retrying: boolean;
  readonly facetLoading: boolean;
  readonly facetHasMore: boolean;
  readonly facetLoadingMore: boolean;
  /** Initial roster failure. Cached rows remain visible for every other failure owner. */
  readonly initialError: unknown;
  /** Root continuation failure. Retry repeats the retained root cursor. */
  readonly rootContinuationError: unknown;
  /** Facet query failure owned by the filter builder. */
  readonly facetError: unknown;
  /**
   * Personal view preference **write** failure, owned by the changed presentation control.
   *
   * A failed *read* is reported separately through {@link preferencesUnavailable}, because the two
   * need different words: folding the read in here is what made a failed `GET /v1/hub/preferences`
   * announce itself as a failed save of something nobody had submitted.
   */
  readonly preferencesError: unknown;
  /**
   * The stored overrides could not be read, so presentation changes are not being saved.
   *
   * @remarks
   * This has to be visible. `viewState` is sent whole and replaces the stored column, so a write
   * built on a failed read would persist an empty list and destroy every view instance's settings
   * across every workspace. Writes are refused while this is true, which the person would otherwise
   * experience as their changes silently not sticking.
   */
  readonly preferencesUnavailable: boolean;
  /**
   * Workspace-default **mutation** failure, owned by the default action.
   *
   * The matching read is deliberately silent. A workspace with no default answers `404`, which the
   * query absorbs as `null` because "nobody set one" is the ordinary case rather than a fault; any
   * real failure of that read leaves the surface on its built-in definition and is already covered
   * by the content state. Surfacing it here would report a failed write nobody attempted.
   */
  readonly defaultError: unknown;
  readonly saving: boolean;
  readonly settingDefault: boolean;
  readonly updatingPreferences: boolean;
  readonly setDefinition: (definition: WorkViewDefinitionFor<TTarget>) => void;
  readonly requestFacet: (field: WorkViewFilterFieldKey<TTarget>, search: string) => void;
  readonly loadMoreFacets: () => void;
  readonly loadMoreGroup: (path: readonly string[]) => void;
  readonly loadMoreRows: () => void;
  readonly retryInitial: () => void;
  readonly retryFacet: () => void;
  /** Retry the failed preference **write**; a failed read is silent and retries on its own. */
  readonly retryPreferences: () => void;
  /** Refetch every failed read behind the surface, for recovery from a shared upstream failure. */
  readonly retrySurface: () => void;
  readonly toggleCollapsedGroup: (key: string) => void;
  readonly toggleHiddenBoardColumn: (key: string) => void;
  readonly showAllBoardColumns: () => void;
  readonly toggleFavoriteView: (viewId: string) => void;
  readonly resetPersonalOverride: () => void;
  readonly saveView: (input: SaveWorkViewInput) => Promise<void>;
  readonly setAsDefault: () => void;
}

/** Parse a work-view query response and enforce its target discriminator. */
export function parseQueryResponse<TTarget extends ViewTarget>(
  target: TTarget,
  value: unknown,
): QueryResponseFor<TTarget>;
/** Reject a query response whose target differs from the requested one. */
export function parseQueryResponse(target: ViewTarget, value: unknown): WorkViewQueryResponseValue {
  const parsed = WorkViewQueryResponse.parse(value);
  if (parsed.target !== target) {
    throw new UserFacingError('The server returned results for another work type.');
  }
  return parsed;
}

/** Parse a work-view query request and enforce its target discriminator. */
export function parseQueryRequest<TTarget extends ViewTarget>(
  target: TTarget,
  value: unknown,
): QueryRequestFor<TTarget>;
/** Reject a query request whose target differs from the requested one. */
export function parseQueryRequest(target: ViewTarget, value: unknown): WorkViewQueryRequestValue {
  const parsed = WorkViewQueryRequest.parse(value);
  if (parsed.target !== target) {
    throw new UserFacingError('This query belongs to another work type.');
  }
  return parsed;
}

/** Parse a work-view facet response and enforce its target discriminator. */
export function parseFacetResponse<TTarget extends ViewTarget>(
  target: TTarget,
  value: unknown,
): FacetResponseFor<TTarget>;
/** Reject a facet response whose target differs from the requested one. */
export function parseFacetResponse(target: ViewTarget, value: unknown): WorkViewFacetResponseValue {
  const parsed = WorkViewFacetResponse.parse(value);
  if (parsed.target !== target) {
    throw new UserFacingError('The server returned filters for another work type.');
  }
  return parsed;
}

/** Parse a work-view facet request and enforce its target discriminator. */
export function parseFacetRequest<TTarget extends ViewTarget>(
  target: TTarget,
  value: unknown,
): FacetRequestFor<TTarget>;
/** Reject a facet request whose target differs from the requested one. */
export function parseFacetRequest(target: ViewTarget, value: unknown): WorkViewFacetRequestValue {
  const parsed = WorkViewFacetRequest.parse(value);
  if (parsed.target !== target) {
    throw new UserFacingError('This filter request belongs to another work type.');
  }
  return parsed;
}

/** Parse a saved-view mutation response and enforce its target discriminator. */
export function parseSavedViewResponse<TTarget extends ViewTarget>(
  target: TTarget,
  value: unknown,
): SavedViewFor<TTarget>;
/** Reject a saved view whose target differs from the requested one. */
export function parseSavedViewResponse(target: ViewTarget, value: unknown): SavedWorkViewOut {
  const parsed = SavedWorkViewOutSchema.parse(value);
  if (parsed.target !== target) {
    throw new UserFacingError('The server saved a view for another work type.');
  }
  return parsed;
}

/** Parse a workspace-default mutation response and enforce its target discriminator. */
export function parseDefaultResponse<TTarget extends ViewTarget>(
  target: TTarget,
  value: unknown,
): DefaultWorkViewFor<TTarget>;
/** Reject a workspace default whose target differs from the requested one. */
export function parseDefaultResponse(target: ViewTarget, value: unknown): DefaultWorkViewRecord {
  const parsed = OrganizationWorkViewDefault.parse(value);
  if (parsed.target !== target) {
    throw new UserFacingError('The server saved a default for another work type.');
  }
  return parsed;
}

/** Serialize a query or facet request without presentation-only fields for execution identity. */
export function executionRequestKey(
  request: WorkViewQueryRequestValue | WorkViewFacetRequestValue,
): string {
  const definition = {
    version: request.definition.version,
    target: request.definition.target,
    filter: request.definition.filter,
    arrangement: request.definition.arrangement,
  };
  return JSON.stringify({ ...request, definition });
}

/** Build the target-bound facet request used by the shared query layer. */
export function buildWorkViewFacetRequest<TTarget extends ViewTarget>(
  input: BuildWorkViewFacetRequestInput<TTarget>,
): FacetRequestFor<TTarget> {
  return parseFacetRequest(input.target, {
    target: input.target,
    fields: [input.field],
    definition: input.definition,
    temporaryFilter: input.temporaryFilter,
    context: input.context,
    ...(input.search.trim() ? { search: input.search.trim() } : {}),
    limit: 50,
  });
}
