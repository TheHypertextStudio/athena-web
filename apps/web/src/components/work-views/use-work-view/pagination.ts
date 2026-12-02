'use client';

/**
 * Group and root cursor continuation state for {@link useWorkView}.
 */
import type { ViewTarget } from '@docket/work/view-contract';
import type { ViewInstanceKey } from '@docket/work/work-view-contract';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { UserFacingError } from '@/lib/problem';
import { apiQueryOptions, queryKeys } from '@/lib/query';

import type { WorkViewGroupPage, WorkViewRowFor } from '../renderer-types';
import {
  emptyWorkViewPages,
  mergeWorkViewPageRows,
  orderedWorkViewPages,
  reduceWorkViewPages,
  workViewPageForPath,
  type WorkViewPages,
} from '../use-work-view-pages';
import type { WorkViewDefinitionFor } from '../view-state';
import {
  executionRequestKey,
  parseQueryRequest,
  type QueryRequestFor,
  type QueryResponseFor,
} from './contracts';
import { postWorkViewQuery } from './query';

interface ScopedPagesState<TTarget extends ViewTarget> {
  readonly key: string;
  readonly pages: WorkViewPages<WorkViewRowFor<TTarget>>;
}

interface FetchWorkViewPageInput<TTarget extends ViewTarget> {
  readonly queryClient: QueryClient;
  readonly organizationId: string;
  readonly target: TTarget;
  readonly instanceKey: ViewInstanceKey;
  readonly timezone: string;
  readonly pageRequest: QueryRequestFor<TTarget>;
  readonly requestKey: string;
  readonly errorMessage: string;
}

function fetchWorkViewPage<TTarget extends ViewTarget>(
  input: FetchWorkViewPageInput<TTarget>,
): Promise<QueryResponseFor<TTarget>> {
  return input.queryClient.fetchQuery(
    apiQueryOptions<QueryResponseFor<TTarget>>(
      queryKeys.workView(
        input.organizationId,
        input.target,
        input.instanceKey,
        input.requestKey,
        input.timezone,
      ),
      () =>
        postWorkViewQuery({
          organizationId: input.organizationId,
          target: input.target,
          request: input.pageRequest,
        }),
      input.errorMessage,
    ),
  );
}

function applyPageResult<TTarget extends ViewTarget>(
  current: ScopedPagesState<TTarget> | null,
  executionKey: string,
  path: readonly string[],
  cursor: string | null,
  page: QueryResponseFor<TTarget>,
): ScopedPagesState<TTarget> | null {
  if (current?.key !== executionKey) return current;
  // `postWorkViewQuery` validated the target discriminator on the response. TypeScript cannot
  // retain that correlation through an indexed generic union, so restore it at this boundary.
  const pageRows = page.rows as unknown as readonly WorkViewRowFor<TTarget>[];
  return {
    ...current,
    pages: reduceWorkViewPages(current.pages, {
      type: 'success',
      path,
      cursor,
      rows: pageRows,
      nextCursor: page.nextCursor,
    }),
  };
}

function applyPageError<TTarget extends ViewTarget>(
  current: ScopedPagesState<TTarget> | null,
  executionKey: string,
  path: readonly string[],
  cursor: string | null,
  message: string,
): ScopedPagesState<TTarget> | null {
  if (current?.key !== executionKey) return current;
  return {
    ...current,
    pages: reduceWorkViewPages(current.pages, {
      type: 'failure',
      path,
      cursor,
      error: new UserFacingError(message),
    }),
  };
}

/** Inputs required by {@link useWorkViewPagination}. */
export interface UseWorkViewPaginationInput<TTarget extends ViewTarget> {
  readonly organizationId: string;
  readonly target: TTarget;
  readonly instanceKey: ViewInstanceKey;
  readonly executionKey: string;
  readonly timezone: string;
  readonly definition: WorkViewDefinitionFor<TTarget>;
  readonly request: QueryRequestFor<TTarget>;
  readonly queryData: QueryResponseFor<TTarget> | undefined;
  readonly isPlaceholderData: boolean;
}

/** Merged root response, ordered group pages, and continuation handlers. */
export interface WorkViewPaginationState<TTarget extends ViewTarget> {
  readonly response: QueryResponseFor<TTarget> | undefined;
  readonly groupPages: readonly WorkViewGroupPage<TTarget>[];
  readonly loadingMoreRows: boolean;
  readonly rootContinuationError: unknown;
  readonly loadMoreGroup: (path: readonly string[]) => void;
  readonly loadMoreRows: () => void;
}

function useGroupAutoFetch<TTarget extends ViewTarget>(
  input: UseWorkViewPaginationInput<TTarget>,
  groupPageState: ScopedPagesState<TTarget> | null,
  fetchGroupPage: (path: readonly string[], cursor: string | null) => Promise<void>,
): void {
  useEffect(() => {
    const groupField = input.definition.arrangement.groupBy as string | null;
    const subGroupField = input.definition.arrangement.subGroupBy as string | null;
    if (!input.queryData || groupField === null) return;
    const depth = subGroupField === null ? 1 : 2;
    const current =
      groupPageState?.key === input.executionKey
        ? groupPageState.pages
        : emptyWorkViewPages<WorkViewRowFor<TTarget>>();
    for (const group of input.queryData.groups) {
      if (group.path.length !== depth || workViewPageForPath(current, group.path)) continue;
      void fetchGroupPage(group.path, null);
    }
  }, [
    input.definition.arrangement.groupBy,
    input.definition.arrangement.subGroupBy,
    input.executionKey,
    fetchGroupPage,
    groupPageState,
    input.queryData,
  ]);
}

function useGroupPagination<TTarget extends ViewTarget>(
  input: UseWorkViewPaginationInput<TTarget>,
) {
  const queryClient = useQueryClient();
  const [groupPageState, setGroupPageState] = useState<ScopedPagesState<TTarget> | null>(null);
  const { executionKey, instanceKey, organizationId, request, target, timezone } = input;

  const fetchGroupPage = useCallback(
    async (path: readonly string[], cursor: string | null): Promise<void> => {
      const errorMessage = `Could not load ${target}s in this group.`;
      setGroupPageState((current) => {
        const pages =
          current?.key === executionKey
            ? current.pages
            : emptyWorkViewPages<WorkViewRowFor<TTarget>>();
        return {
          key: executionKey,
          pages: reduceWorkViewPages(pages, { type: 'request', path, cursor }),
        };
      });
      const pageRequest = parseQueryRequest(target, {
        ...request,
        groupPath: path,
        ...(cursor ? { cursor } : {}),
      });
      try {
        const page = await fetchWorkViewPage({
          queryClient,
          organizationId,
          target,
          instanceKey,
          timezone,
          pageRequest,
          requestKey: executionRequestKey(pageRequest),
          errorMessage,
        });
        setGroupPageState((current) => applyPageResult(current, executionKey, path, cursor, page));
      } catch {
        setGroupPageState((current) =>
          applyPageError(current, executionKey, path, cursor, errorMessage),
        );
      }
    },
    [executionKey, instanceKey, organizationId, queryClient, request, target, timezone],
  );

  useGroupAutoFetch(input, groupPageState, fetchGroupPage);

  const loadMoreGroup = useCallback(
    (path: readonly string[]): void => {
      const page =
        groupPageState?.key === executionKey
          ? workViewPageForPath(groupPageState.pages, path)
          : undefined;
      if (!page || page.loading) return;
      const cursor = page.error ? page.retryCursor : page.nextCursor;
      if (cursor === null && !page.error) return;
      void fetchGroupPage(path, cursor ?? null);
    },
    [executionKey, fetchGroupPage, groupPageState],
  );

  const groupPages = useMemo<readonly WorkViewGroupPage<TTarget>[]>(() => {
    if (groupPageState?.key !== executionKey) return [];
    return orderedWorkViewPages(input.queryData?.groups ?? [], groupPageState.pages).map(
      (page) => ({
        path: page.path,
        rows: page.rows,
        nextCursor: page.nextCursor,
        loading: page.loading,
        retryCursor: page.retryCursor,
        error: page.error,
      }),
    );
  }, [executionKey, groupPageState, input.queryData?.groups]);

  return { groupPages, loadMoreGroup };
}

function useRootPagination<TTarget extends ViewTarget>(input: UseWorkViewPaginationInput<TTarget>) {
  const queryClient = useQueryClient();
  const [rootPageState, setRootPageState] = useState<ScopedPagesState<TTarget> | null>(null);
  const { executionKey, instanceKey, organizationId, queryData, request, target, timezone } = input;

  const loadMoreRows = useCallback((): void => {
    const pages =
      rootPageState?.key === executionKey
        ? rootPageState.pages
        : emptyWorkViewPages<WorkViewRowFor<TTarget>>();
    const current = workViewPageForPath(pages, []);
    const cursor = current?.nextCursor ?? queryData?.nextCursor ?? null;
    const groupField = input.definition.arrangement.groupBy as string | null;
    if (!queryData || groupField !== null || cursor === null || current?.loading === true) return;
    const errorMessage = `Could not load more ${target}s.`;
    setRootPageState({
      key: executionKey,
      pages: reduceWorkViewPages(pages, { type: 'request', path: [], cursor }),
    });
    const pageRequest = parseQueryRequest(target, { ...request, cursor });
    void fetchWorkViewPage({
      queryClient,
      organizationId,
      target,
      instanceKey,
      timezone,
      pageRequest,
      requestKey: JSON.stringify(pageRequest),
      errorMessage,
    })
      .then((page) => {
        setRootPageState((latest) => applyPageResult(latest, executionKey, [], cursor, page));
      })
      .catch(() => {
        setRootPageState((latest) =>
          applyPageError(latest, executionKey, [], cursor, errorMessage),
        );
      });
  }, [
    input.definition.arrangement.groupBy,
    executionKey,
    instanceKey,
    organizationId,
    queryClient,
    queryData,
    request,
    rootPageState,
    target,
    timezone,
  ]);

  const response = useMemo<QueryResponseFor<TTarget> | undefined>(() => {
    const first = input.isPlaceholderData ? undefined : queryData;
    const continuation =
      rootPageState?.key === executionKey ? workViewPageForPath(rootPageState.pages, []) : null;
    if (!first || !continuation) return first;
    return {
      ...first,
      rows: mergeWorkViewPageRows<WorkViewRowFor<TTarget>>(
        first.rows as unknown as readonly WorkViewRowFor<TTarget>[],
        continuation.rows,
      ) as unknown as QueryResponseFor<TTarget>['rows'],
      nextCursor: continuation.nextCursor,
    };
  }, [executionKey, input.isPlaceholderData, queryData, rootPageState]);

  const rootPage =
    rootPageState?.key === executionKey ? workViewPageForPath(rootPageState.pages, []) : undefined;

  return {
    response,
    loadingMoreRows: rootPage?.loading ?? false,
    rootContinuationError: rootPage?.error ?? null,
    loadMoreRows,
  };
}

/** Coordinate independent cursor pagination for grouped rows and flat root lists. */
export function useWorkViewPagination<TTarget extends ViewTarget>(
  input: UseWorkViewPaginationInput<TTarget>,
): WorkViewPaginationState<TTarget> {
  const group = useGroupPagination(input);
  const root = useRootPagination(input);

  return useMemo(
    () => ({
      response: root.response,
      groupPages: group.groupPages,
      loadingMoreRows: root.loadingMoreRows,
      rootContinuationError: root.rootContinuationError,
      loadMoreGroup: group.loadMoreGroup,
      loadMoreRows: root.loadMoreRows,
    }),
    [
      group.groupPages,
      group.loadMoreGroup,
      root.loadMoreRows,
      root.loadingMoreRows,
      root.response,
      root.rootContinuationError,
    ],
  );
}
