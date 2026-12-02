'use client';

/**
 * Top-level {@link useWorkView} controller composition across preferences, defaults, queries, facets, and mutations.
 */
import type { ViewTarget } from '@docket/work/view-contract';
import { useCallback, useMemo } from 'react';

import type { WorkViewDefinitionFor } from '../view-state';
import {
  executionRequestKey,
  parseQueryRequest,
  type QueryRequestFor,
  type UseWorkViewOptions,
  type WorkViewController,
} from './contracts';
import { type ResolvedWorkViewDefinitions, resolveWorkViewDefinition } from './definition';
import { useWorkViewFacets, type WorkViewFacetsState } from './facets';
import { useWorkViewMutations, type WorkViewMutationsState } from './mutations';
import { useWorkViewPagination, type WorkViewPaginationState } from './pagination';
import {
  type PersonalViewActions,
  usePersonalViewActions,
  usePreferenceStore,
  type WorkViewPreferenceStore,
} from './preferences';
import { useWorkViewDefault, useWorkViewQuery } from './query';

interface ExecutionInputs<TTarget extends ViewTarget> {
  readonly context: QueryRequestFor<TTarget>['context'];
  readonly request: QueryRequestFor<TTarget>;
  readonly requestKey: string;
  readonly executionKey: string;
  readonly readyToQuery: boolean;
  readonly collapsedGroupValues: readonly string[];
  readonly hiddenBoardColumnValues: readonly string[];
  readonly favoriteViewIdValues: readonly string[];
}

interface BuildExecutionInputsParams<TTarget extends ViewTarget> {
  readonly options: UseWorkViewOptions<TTarget>;
  readonly controllerKey: string;
  readonly store: WorkViewPreferenceStore<TTarget>;
  readonly defaultPending: boolean;
  readonly resolved: ResolvedWorkViewDefinitions<TTarget>;
}

function buildExecutionRequest<TTarget extends ViewTarget>(
  options: UseWorkViewOptions<TTarget>,
  definition: WorkViewDefinitionFor<TTarget>,
  context: QueryRequestFor<TTarget>['context'],
): QueryRequestFor<TTarget> {
  const search = options.search ? options.search.trim() : '';
  return parseQueryRequest(options.target, {
    target: options.target,
    definition,
    temporaryFilter: options.temporaryFilter ?? null,
    context,
    ...(search ? { search } : {}),
    limit: options.limit ?? 100,
  });
}

function selectPersonalCollections<TTarget extends ViewTarget>(
  store: WorkViewPreferenceStore<TTarget>,
  personal: ResolvedWorkViewDefinitions<TTarget>['personal'],
) {
  return {
    collapsedGroupValues: store.activeExtras?.collapsedGroups ?? personal?.collapsedGroups ?? [],
    hiddenBoardColumnValues:
      store.activeExtras?.hiddenBoardColumns ?? personal?.hiddenBoardColumns ?? [],
    favoriteViewIdValues:
      store.activeExtras?.favoriteViewIds ?? store.persistedFavoriteViewIdValues,
  };
}

function buildExecutionInputs<TTarget extends ViewTarget>(
  params: BuildExecutionInputsParams<TTarget>,
): ExecutionInputs<TTarget> {
  const { controllerKey, defaultPending, options, resolved, store } = params;
  const context = options.savedView ? options.savedView.context : options.context;
  const request = buildExecutionRequest(options, resolved.definition, context);
  const requestKey = executionRequestKey(request);
  const readyToQuery =
    !store.preferencesQ.isPending && (options.savedView != null || !defaultPending);
  const collections = selectPersonalCollections(store, resolved.personal);
  return {
    context,
    request,
    requestKey,
    executionKey: `${controllerKey}:${requestKey}:${store.timezone}`,
    readyToQuery,
    ...collections,
  };
}

interface UseWorkViewSubsystemsInput<TTarget extends ViewTarget> {
  readonly options: UseWorkViewOptions<TTarget>;
  readonly controllerKey: string;
  readonly exec: ExecutionInputs<TTarget>;
  readonly resolved: ResolvedWorkViewDefinitions<TTarget>;
  readonly store: WorkViewPreferenceStore<TTarget>;
  readonly defaultIsError: boolean;
  readonly refetchDefault: () => Promise<unknown>;
}

function useWorkViewSubsystems<TTarget extends ViewTarget>(
  input: UseWorkViewSubsystemsInput<TTarget>,
) {
  const { controllerKey, defaultIsError, exec, options, refetchDefault, resolved, store } = input;
  const { instanceKey, organizationId, target } = options;

  const queryQ = useWorkViewQuery({
    organizationId,
    target,
    instanceKey,
    request: exec.request,
    requestKey: exec.requestKey,
    timezone: store.timezone,
    readyToQuery: exec.readyToQuery,
  });
  const pagination = useWorkViewPagination({
    organizationId,
    target,
    instanceKey,
    executionKey: exec.executionKey,
    timezone: store.timezone,
    definition: resolved.definition,
    request: exec.request,
    queryData: queryQ.data,
    isPlaceholderData: queryQ.isPlaceholderData,
  });
  const facets = useWorkViewFacets({
    organizationId,
    target,
    instanceKey,
    controllerKey,
    timezone: store.timezone,
    readyToQuery: exec.readyToQuery,
    definition: resolved.definition,
    temporaryFilter: options.temporaryFilter ?? null,
    context: exec.context,
  });
  const mutations = useWorkViewMutations({
    organizationId,
    target,
    context: exec.context,
    definition: resolved.definition,
  });
  const actions = usePersonalViewActions({
    target,
    controllerKey,
    instanceKey,
    definition: resolved.definition,
    collapsedGroupValues: exec.collapsedGroupValues,
    hiddenBoardColumnValues: exec.hiddenBoardColumnValues,
    favoriteViewIdValues: exec.favoriteViewIdValues,
    store,
  });

  const retryInitial = useCallback((): void => {
    void queryQ.refetch();
  }, [queryQ]);

  // Reads share one client, session cookie, and middleware stack, so retry every failed read.
  const retrySurface = useCallback((): void => {
    void queryQ.refetch();
    if (store.preferencesQ.isError) void store.preferencesQ.refetch();
    if (defaultIsError) void refetchDefault();
  }, [defaultIsError, queryQ, refetchDefault, store.preferencesQ]);

  return {
    queryIsPending: queryQ.isPending,
    queryIsFetching: queryQ.isFetching,
    queryIsError: queryQ.isError,
    queryError: queryQ.error,
    pagination,
    facets,
    mutations,
    actions,
    retryInitial,
    retrySurface,
  };
}

interface AssembleControllerInput<TTarget extends ViewTarget> {
  readonly exec: ExecutionInputs<TTarget>;
  readonly resolved: ResolvedWorkViewDefinitions<TTarget>;
  readonly queryIsPending: boolean;
  readonly queryIsFetching: boolean;
  readonly queryIsError: boolean;
  readonly queryError: unknown;
  readonly retryInitial: () => void;
  readonly retrySurface: () => void;
  readonly pagination: WorkViewPaginationState<TTarget>;
  readonly facets: WorkViewFacetsState<TTarget>;
  readonly store: WorkViewPreferenceStore<TTarget>;
  readonly actions: PersonalViewActions<TTarget>;
  readonly mutations: WorkViewMutationsState;
}

function assembleWorkViewController<TTarget extends ViewTarget>(
  input: AssembleControllerInput<TTarget>,
): WorkViewController<TTarget> {
  const { exec, facets, mutations, pagination, resolved, store } = input;
  return {
    executionKey: exec.executionKey,
    timezone: store.timezone,
    definition: resolved.definition,
    effectiveDefinition: resolved.effectiveDefinition,
    response: pagination.response,
    groupPages: pagination.groupPages,
    collapsedGroups: new Set(exec.collapsedGroupValues),
    hiddenBoardColumns: new Set(exec.hiddenBoardColumnValues),
    favoriteViewIds: new Set(exec.favoriteViewIdValues),
    facetResponse: facets.facetResponse,
    facetMetadataResponse: facets.facetMetadataResponse,
    loading: !exec.readyToQuery || input.queryIsPending,
    loadingMoreRows: pagination.loadingMoreRows,
    retrying: input.queryIsFetching && input.queryIsError,
    facetLoading: facets.facetLoading,
    facetHasMore: facets.facetHasMore,
    facetLoadingMore: facets.facetLoadingMore,
    initialError: input.queryError,
    rootContinuationError: pagination.rootContinuationError,
    facetError: facets.facetError,
    preferencesError: store.preferencesError,
    preferencesUnavailable: store.preferencesUnavailable,
    defaultError: mutations.defaultError,
    saving: mutations.saving,
    settingDefault: mutations.settingDefault,
    updatingPreferences: store.preferenceWritesPending > 0,
    setDefinition: input.actions.setDefinition,
    requestFacet: facets.requestFacet,
    loadMoreFacets: facets.loadMoreFacets,
    loadMoreGroup: pagination.loadMoreGroup,
    loadMoreRows: pagination.loadMoreRows,
    retryInitial: input.retryInitial,
    retryFacet: facets.retryFacet,
    retryPreferences: store.retryPreferences,
    retrySurface: input.retrySurface,
    toggleCollapsedGroup: input.actions.toggleCollapsedGroup,
    toggleHiddenBoardColumn: input.actions.toggleHiddenBoardColumn,
    showAllBoardColumns: input.actions.showAllBoardColumns,
    toggleFavoriteView: input.actions.toggleFavoriteView,
    resetPersonalOverride: input.actions.resetPersonalOverride,
    saveView: mutations.saveView,
    setAsDefault: mutations.setAsDefault,
  };
}

/** Coordinate typed defaults, personal overrides, URL refinement, execution, and saves. */
export function useWorkView<TTarget extends ViewTarget>(
  options: UseWorkViewOptions<TTarget>,
): WorkViewController<TTarget> {
  const controllerKey = `${options.target}:${options.instanceKey}`;
  const store = usePreferenceStore<TTarget>(controllerKey, options.instanceKey);
  const defaultQ = useWorkViewDefault({
    organizationId: options.organizationId,
    target: options.target,
    savedView: options.savedView,
  });

  const resolved = resolveWorkViewDefinition({
    target: options.target,
    fallback: options.fallback,
    savedView: options.savedView,
    defaultRecord: defaultQ.data,
    persistedPersonal: store.persistedPersonal,
    ignorePersistedPersonal: store.ignorePersistedPersonal,
    workingDefinition: store.workingDefinition,
    temporaryFilter: options.temporaryFilter ?? null,
  });

  const exec = buildExecutionInputs({
    options,
    controllerKey,
    store,
    defaultPending: defaultQ.isPending,
    resolved,
  });
  const subsystems = useWorkViewSubsystems({
    options,
    controllerKey,
    exec,
    resolved,
    store,
    defaultIsError: defaultQ.isError,
    refetchDefault: defaultQ.refetch,
  });

  return useMemo(
    () =>
      assembleWorkViewController({
        exec,
        resolved,
        store,
        ...subsystems,
      }),
    [exec, resolved, store, subsystems],
  );
}
