'use client';

/**
 * Facet option queries, infinite pagination, and metadata accumulation for {@link useWorkView}.
 */
import {
  WorkViewFacetResponse,
  type WorkViewFacetResponse as WorkViewFacetResponseValue,
  type ViewInstanceKey,
} from '@docket/work/work-view-contract';
import type { ViewTarget } from '@docket/work/view-contract';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api } from '@/lib/api';
import { UserFacingError } from '@/lib/problem';
import { apiInfiniteQueryOptions, queryKeys, useInfiniteApiQuery } from '@/lib/query';

import { validatedRpcResponse } from '../validated-rpc-response';
import {
  type WorkViewDefinitionFor,
  type WorkViewFilterFieldKey,
  type WorkViewFilterFor,
  type WorkViewFilterShape,
  workViewFilterFieldCatalog,
} from '../view-state';
import {
  buildWorkViewFacetRequest,
  executionRequestKey,
  type FacetRequestFor,
  type FacetResponseFor,
  parseFacetRequest,
  parseFacetResponse,
  type QueryRequestFor,
} from './contracts';

interface FacetInputState<TTarget extends ViewTarget> {
  readonly key: string;
  readonly field: WorkViewFilterFieldKey<TTarget>;
  readonly search: string;
}

interface FacetMetadataState {
  readonly key: string;
  readonly response: WorkViewFacetResponseValue;
}

interface FacetOperationRecord {
  readonly operation: 'initial' | 'continuation';
  readonly cursor: string | null;
}

interface FacetRetryState extends FacetOperationRecord {
  readonly key: string;
}

interface FacetBucketDraft {
  readonly field: string;
  readonly options: unknown[];
  readonly emptyCount: number;
  readonly nextCursor: string | null;
}

function collectRelationFields<TTarget extends ViewTarget>(
  node: WorkViewFilterShape<TTarget>,
  relationKeys: ReadonlySet<WorkViewFilterFieldKey<TTarget>>,
  result: WorkViewFilterFieldKey<TTarget>[],
): void {
  if (node.kind === 'not') {
    collectRelationFields(node.child, relationKeys, result);
    return;
  }
  if (node.kind === 'all' || node.kind === 'any') {
    for (const child of node.children) collectRelationFields(child, relationKeys, result);
    return;
  }
  if ('field' in node && relationKeys.has(node.field) && !result.includes(node.field)) {
    result.push(node.field);
  }
}

/** List relation filter field keys referenced by a work-view filter tree. */
export function relationFilterFields<TTarget extends ViewTarget>(
  target: TTarget,
  filter: WorkViewFilterShape<TTarget> | null,
): readonly WorkViewFilterFieldKey<TTarget>[] {
  if (!filter) return [];
  const relationKeys = new Set(
    workViewFilterFieldCatalog(target)
      .filter((field) => field.kind === 'relation-one' || field.kind === 'relation-many')
      .map((field) => field.key),
  );
  const result: WorkViewFilterFieldKey<TTarget>[] = [];
  collectRelationFields(filter, relationKeys, result);
  return result;
}

function hasFacetOptionValue(options: readonly unknown[], targetValue: unknown): boolean {
  const serialized = JSON.stringify(targetValue);
  return options.some(
    (candidate) =>
      typeof candidate === 'object' &&
      candidate !== null &&
      'value' in candidate &&
      JSON.stringify(candidate.value) === serialized,
  );
}

function mergeFacetBucket(
  existing: FacetBucketDraft | undefined,
  bucket: WorkViewFacetResponseValue['buckets'][number],
): FacetBucketDraft {
  const options = existing ? [...existing.options] : [];
  for (const option of bucket.options) {
    if (!hasFacetOptionValue(options, option.value)) {
      options.push(option);
    }
  }
  return {
    field: bucket.field,
    options,
    emptyCount: bucket.emptyCount,
    nextCursor: bucket.nextCursor,
  };
}

/** Merge newly loaded facet buckets into the cached facet metadata without duplicate options. */
export function mergeFacetMetadata(
  target: ViewTarget,
  current: WorkViewFacetResponseValue | undefined,
  next: WorkViewFacetResponseValue,
): WorkViewFacetResponseValue {
  const buckets = new Map<string, FacetBucketDraft>();
  for (const bucket of [...(current?.buckets ?? []), ...next.buckets]) {
    buckets.set(bucket.field, mergeFacetBucket(buckets.get(bucket.field), bucket));
  }
  return WorkViewFacetResponse.parse({
    target,
    buckets: [...buckets.values()],
    distinctCount: next.distinctCount,
  });
}

/** Collapse paginated facet responses into a single target-validated facet response. */
export function mergeFacetPages<TTarget extends ViewTarget>(
  target: TTarget,
  pages: readonly FacetResponseFor<TTarget>[] | undefined,
): FacetResponseFor<TTarget> | undefined {
  const first = pages?.[0];
  if (!pages || !first) return undefined;
  const buckets: unknown[] = first.buckets.map((bucket) => {
    const matching = pages.flatMap((page) =>
      page.buckets.filter((candidate) => candidate.field === bucket.field),
    );
    const options: unknown[] = [];
    for (const candidate of matching) options.push(...candidate.options);
    return {
      ...bucket,
      options,
      nextCursor: matching.at(-1)?.nextCursor ?? null,
    };
  });
  return parseFacetResponse(target, {
    target,
    buckets,
    distinctCount: first.distinctCount,
  });
}

interface FetchFacetPageInput<TTarget extends ViewTarget> {
  readonly organizationId: string;
  readonly target: TTarget;
  readonly facetRequest: FacetRequestFor<TTarget> | null;
  readonly facetRequestKey: string;
  readonly cursor: string | undefined;
  readonly operations: Map<string, FacetOperationRecord>;
}

function fetchFacetPage<TTarget extends ViewTarget>(input: FetchFacetPageInput<TTarget>) {
  if (!input.facetRequest) {
    throw new UserFacingError('Choose a filter field before loading its options.');
  }
  const pageRequest = parseFacetRequest(input.target, {
    ...input.facetRequest,
    ...(input.cursor ? { cursor: input.cursor } : {}),
  });
  input.operations.set(input.facetRequestKey, {
    operation: input.cursor ? 'continuation' : 'initial',
    cursor: input.cursor ?? null,
  });
  return validatedRpcResponse(
    () =>
      api.v1.orgs[':orgId']['work-views'].facets.$post({
        param: { orgId: input.organizationId },
        json: pageRequest,
      }),
    { parse: (value) => parseFacetResponse(input.target, value) },
  );
}

interface UseFacetQueryInput<TTarget extends ViewTarget> {
  readonly organizationId: string;
  readonly target: TTarget;
  readonly instanceKey: ViewInstanceKey;
  readonly timezone: string;
  readonly readyToQuery: boolean;
  readonly facetRequest: FacetRequestFor<TTarget> | null;
  readonly facetRequestKey: string;
}

function useFacetQuery<TTarget extends ViewTarget>(input: UseFacetQueryInput<TTarget>) {
  const [facetRetry, setFacetRetry] = useState<FacetRetryState | null>(null);
  const facetOperations = useRef(new Map<string, FacetOperationRecord>());
  const {
    facetRequest,
    facetRequestKey,
    instanceKey,
    organizationId,
    readyToQuery,
    target,
    timezone,
  } = input;

  const facetQ = useInfiniteApiQuery(
    apiInfiniteQueryOptions<FacetResponseFor<TTarget>>(
      queryKeys.workViewFacets(organizationId, target, instanceKey, facetRequestKey, timezone),
      (cursor) =>
        fetchFacetPage({
          organizationId,
          target,
          facetRequest,
          facetRequestKey,
          cursor,
          operations: facetOperations.current,
        }),
      (lastPage) =>
        lastPage.buckets.find((bucket) => bucket.nextCursor !== null)?.nextCursor ?? undefined,
      'Could not load filter options.',
      { enabled: readyToQuery && facetRequest !== null },
    ),
  );

  useEffect(() => {
    if (!facetQ.error) {
      setFacetRetry((current) => (current?.key === facetRequestKey ? null : current));
      return;
    }
    const operation = facetOperations.current.get(facetRequestKey);
    setFacetRetry({
      key: facetRequestKey,
      operation: operation?.operation ?? 'initial',
      cursor: operation?.cursor ?? null,
    });
  }, [facetQ.error, facetRequestKey]);

  const facetResponse = useMemo(
    () => mergeFacetPages(target, facetQ.data?.pages),
    [facetQ.data?.pages, target],
  );

  const loadMoreFacets = useCallback((): void => {
    if (facetQ.hasNextPage && !facetQ.isFetchingNextPage) {
      void facetQ.fetchNextPage();
    }
  }, [facetQ]);

  const retryFacet = useCallback((): void => {
    const operation =
      facetRetry?.key === facetRequestKey
        ? facetRetry.operation
        : (facetOperations.current.get(facetRequestKey)?.operation ?? 'initial');
    if (operation === 'continuation') {
      void facetQ.fetchNextPage();
      return;
    }
    void facetQ.refetch();
  }, [facetQ, facetRequestKey, facetRetry]);

  return {
    facetResponse,
    facetLoading: facetQ.isPending,
    facetHasMore: facetQ.hasNextPage,
    facetLoadingMore: facetQ.isFetchingNextPage,
    facetError: facetQ.error,
    loadMoreFacets,
    retryFacet,
  };
}

/** Inputs required by {@link useWorkViewFacets}. */
export interface UseWorkViewFacetsInput<TTarget extends ViewTarget> {
  readonly organizationId: string;
  readonly target: TTarget;
  readonly instanceKey: ViewInstanceKey;
  readonly controllerKey: string;
  readonly timezone: string;
  readonly readyToQuery: boolean;
  readonly definition: WorkViewDefinitionFor<TTarget>;
  readonly temporaryFilter: WorkViewFilterFor<TTarget> | null;
  readonly context: QueryRequestFor<TTarget>['context'];
}

/** Facet responses, loading/error flags, and actions exposed on {@link WorkViewController}. */
export interface WorkViewFacetsState<TTarget extends ViewTarget> {
  readonly facetResponse: FacetResponseFor<TTarget> | undefined;
  readonly facetMetadataResponse: FacetResponseFor<TTarget> | undefined;
  readonly facetLoading: boolean;
  readonly facetHasMore: boolean;
  readonly facetLoadingMore: boolean;
  readonly facetError: unknown;
  readonly requestFacet: (field: WorkViewFilterFieldKey<TTarget>, search: string) => void;
  readonly loadMoreFacets: () => void;
  readonly retryFacet: () => void;
}

interface ActiveFacetSelectionInput<TTarget extends ViewTarget> {
  readonly target: TTarget;
  readonly controllerKey: string;
  readonly facetState: FacetInputState<TTarget> | null;
  readonly facetMetadataState: FacetMetadataState | null;
  readonly definition: WorkViewDefinitionFor<TTarget>;
  readonly temporaryFilter: WorkViewFilterFor<TTarget> | null;
  readonly context: QueryRequestFor<TTarget>['context'];
}

function selectActiveFacet<TTarget extends ViewTarget>(input: ActiveFacetSelectionInput<TTarget>) {
  const facetInput = input.facetState?.key === input.controllerKey ? input.facetState : null;
  const facetMetadataResponse =
    input.facetMetadataState?.key === input.controllerKey
      ? parseFacetResponse(input.target, input.facetMetadataState.response)
      : undefined;
  const implicitFacetInputs = relationFilterFields(input.target, input.definition.filter)
    .filter((field) => !facetMetadataResponse?.buckets.some((bucket) => bucket.field === field))
    .map((field) => ({ field, search: '' }));
  const activeFacetInput = facetInput ?? implicitFacetInputs[0] ?? null;
  const facetRequest = activeFacetInput
    ? buildWorkViewFacetRequest({
        target: input.target,
        field: activeFacetInput.field,
        definition: input.definition,
        temporaryFilter: input.temporaryFilter,
        context: input.context,
        search: activeFacetInput.search,
      })
    : null;
  return {
    facetMetadataResponse,
    facetRequest,
    facetRequestKey: facetRequest ? executionRequestKey(facetRequest) : 'idle',
  };
}

/** Manage active and implicit relation facet queries and retain accumulated option labels. */
export function useWorkViewFacets<TTarget extends ViewTarget>(
  input: UseWorkViewFacetsInput<TTarget>,
): WorkViewFacetsState<TTarget> {
  const { context, controllerKey, definition, target, temporaryFilter } = input;
  const [facetState, setFacetState] = useState<FacetInputState<TTarget> | null>(null);
  const [facetMetadataState, setFacetMetadataState] = useState<FacetMetadataState | null>(null);

  const { facetMetadataResponse, facetRequest, facetRequestKey } = selectActiveFacet({
    target,
    controllerKey,
    facetState,
    facetMetadataState,
    definition,
    temporaryFilter,
    context,
  });

  const query = useFacetQuery({
    organizationId: input.organizationId,
    target,
    instanceKey: input.instanceKey,
    timezone: input.timezone,
    readyToQuery: input.readyToQuery,
    facetRequest,
    facetRequestKey,
  });

  useEffect(() => {
    if (!query.facetResponse) return;
    const nextFacetResponse = query.facetResponse;
    setFacetMetadataState((current) => ({
      key: controllerKey,
      response: mergeFacetMetadata(
        target,
        current?.key === controllerKey ? current.response : undefined,
        nextFacetResponse,
      ),
    }));
  }, [controllerKey, query.facetResponse, target]);

  const requestFacet = useCallback(
    (field: WorkViewFilterFieldKey<TTarget>, search: string): void => {
      setFacetState((current) =>
        current?.key === controllerKey &&
        String(current.field) === String(field) &&
        current.search === search
          ? current
          : { key: controllerKey, field, search },
      );
    },
    [controllerKey],
  );

  return useMemo(
    () => ({
      facetResponse: query.facetResponse,
      facetMetadataResponse,
      facetLoading: query.facetLoading,
      facetHasMore: query.facetHasMore,
      facetLoadingMore: query.facetLoadingMore,
      facetError: query.facetError,
      requestFacet,
      loadMoreFacets: query.loadMoreFacets,
      retryFacet: query.retryFacet,
    }),
    [
      facetMetadataResponse,
      query.facetError,
      query.facetHasMore,
      query.facetLoading,
      query.facetLoadingMore,
      query.facetResponse,
      query.loadMoreFacets,
      query.retryFacet,
      requestFacet,
    ],
  );
}
