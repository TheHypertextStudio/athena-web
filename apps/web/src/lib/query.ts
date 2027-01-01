'use client';

/**
 * The dynamic-data layer for the Docket product app — a thin, fully-typed wrapper around
 * TanStack Query v5 and the Hono RPC {@link api} client. This module is the public entry point: it
 * re-exports the server-safe core ({@link STALE}, {@link apiQueryOptions}, {@link unwrap},
 * {@link createQueryClient}) from `query-core.ts` and adds the client-only React hooks.
 *
 * @remarks
 * Every data surface used to hand-roll `useEffect` + `useState` + a manual `load()`/`refresh()`,
 * which left data stale and forced dead "Refresh"/"Plan day" buttons that only re-pulled. This
 * module is the single contract those surfaces migrate onto:
 *
 * - {@link apiQueryOptions} (from `query-core`) builds a **typed query definition** (key + fetcher +
 *   optional {@link STALE} tier) whose key carries its data type, so reads, prefetches, and cache
 *   writes (`setQueryData`) are all type-checked against the response shape.
 * - {@link useApiQuery} is the read hook: hand it a definition and it resolves the parsed body,
 *   surfacing the server's `application/problem+json` message as `error`/`isError`.
 *   {@link useApiListQuery} adds `keepPreviousData` for flicker-free lists, and
 *   {@link useLiveApiQuery} layers a focus-only `refetchInterval` for session/agent-activity polling.
 * - {@link useApiMutation} is the write hook. It supports an optimistic cache update (via
 *   {@link optimisticPatch}) with automatic rollback on failure, and invalidates a set of related
 *   {@link QueryKey}s on settle so dependent surfaces re-fetch.
 *
 * The query-key convention lives in {@link queryKeys}: every key is org-scoped and hierarchical,
 * so invalidating a coarse key (e.g. an org's projects list) is a prefix match that also covers
 * finer keys (a single project's detail). All of it is typed off the Hono client's response
 * shapes via generics — no `as any`, no placeholder types.
 *
 * @see `docs/engineering/specs/data-layer.md` for the full standard (the seven rules, tiers,
 * optimistic recipe, prefetch/prime, SSR hydration, and pitfalls).
 * @see {@link api} for the underlying typed Hono RPC client.
 */
import { useCallback, useEffect, useRef } from 'react';

import {
  type DefaultError,
  type InfiniteData,
  keepPreviousData,
  type QueryClient,
  type QueryKey,
  type UseInfiniteQueryResult,
  type UseMutationOptions,
  type UseMutationResult,
  type UseQueryOptions,
  type UseQueryResult,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import { useOptionalAuthenticationRecovery } from '@/components/authentication-interlock';
import { presentFailure } from '@/components/feedback/failure-toast';
import { queuedOfflineWrite } from '@/components/pwa/offline-write';
import { toUserFacingError } from './problem';
import { type ApiInfiniteDef, OfflineError } from './query-core';

export * from './query-core';
export { queryKeys } from './query-keys';

/**
 * Present a query that is paused for want of a network as an error rather than as "loading".
 *
 * @remarks
 * This is the single point that keeps the app usable offline. With TanStack's default
 * `networkMode: 'online'`, a query with no connection sits at `status: 'pending'` /
 * `fetchStatus: 'paused'` **indefinitely** — and every surface in this app gates its skeleton on
 * `isPending`, so without this an offline Docket would show ~72 surfaces spinning forever. A
 * permanent spinner is the worst of all outcomes: it looks like the app is broken and gives the
 * person nothing to act on.
 *
 * Surfaces already render an inline `role="alert"` with a retry for `isError`, so re-presenting the
 * paused state as an {@link OfflineError} gives every one of them an honest, non-blocking offline
 * treatment with no per-surface changes.
 *
 * Only applies when there is **no data**. A query holding cached (including persisted) data stays
 * on the success path and keeps rendering it, with the refetch quietly paused in the background —
 * which is exactly the progressive-enhancement behaviour we want.
 *
 * @param result - The raw TanStack result.
 * @returns The result, or an error-shaped view of it when paused with nothing to show.
 */
function withOfflineError<T>(result: UseQueryResult<T>): UseQueryResult<T> {
  if (result.fetchStatus !== 'paused' || result.data !== undefined) return result;
  return {
    ...result,
    status: 'error',
    isPending: false,
    isLoading: false,
    isError: true,
    isSuccess: false,
    error: new OfflineError(),
  } as UseQueryResult<T>;
}

/**
 * Read hook: subscribe a component to a typed query {@link apiQueryOptions | definition}.
 *
 * @remarks
 * The one read primitive — always pass a definition from {@link apiQueryOptions} (key + fetcher +
 * optional {@link STALE} tier). The hook's `data` is the parsed body and its `error` carries only
 * app-owned copy plus structured status/problem code on failure. It inherits the
 * {@link createQueryClient} defaults (refetch-on-focus, one retry), so the surface stays fresh
 * without a manual refresh button.
 *
 * @typeParam T - The parsed response body type, carried by the definition.
 * @param def - A typed definition from {@link apiQueryOptions}.
 * @returns the {@link UseQueryResult} for the parsed body.
 */
export function useApiQuery<T>(def: UseQueryOptions<T>): UseQueryResult<T> {
  return withOfflineError(useQuery(def));
}

/**
 * Read hook for LIST surfaces — {@link useApiQuery} that keeps the previous data on screen while a
 * refetch is in flight (filter change, pagination, focus refetch) instead of blanking to a
 * skeleton. Use this for every list/table query so the UI never flickers; the first ever load
 * still shows the loading state (there is nothing to keep yet).
 *
 * @typeParam T - The parsed response body type, carried by the definition.
 * @param def - A typed definition from {@link apiQueryOptions}.
 * @returns the {@link UseQueryResult} for the parsed body.
 */
export function useApiListQuery<T>(def: UseQueryOptions<T>): UseQueryResult<T> {
  return useApiQuery({ placeholderData: keepPreviousData, ...def });
}

/**
 * Live read hook: a {@link useApiQuery} that polls on an interval.
 *
 * @remarks
 * For surfaces whose data changes out-of-band — agent activity, an in-flight session — where
 * focus-only refetch is not enough. It layers a `refetchInterval` on top of {@link useApiQuery},
 * and (via `refetchIntervalInBackground: false`, TanStack's default) only polls while the tab is
 * focused, so a backgrounded tab does not burn requests.
 *
 * @typeParam T - The parsed response body type, carried by the definition.
 * @param def - A typed definition from {@link apiQueryOptions}.
 * @param intervalMs - The polling interval in milliseconds.
 * @returns the {@link UseQueryResult} for the parsed body.
 */
export function useLiveApiQuery<T>(def: UseQueryOptions<T>, intervalMs: number): UseQueryResult<T> {
  return useApiQuery({ refetchInterval: intervalMs, ...def });
}

/**
 * Read hook for CURSOR-PAGINATED surfaces — subscribe to an {@link apiInfiniteQueryOptions}
 * definition. The Stream firehose's one read primitive: `data.pages` holds each fetched page,
 * and `fetchNextPage()`/`hasNextPage` drive infinite scroll off the page's `nextCursor`.
 *
 * @typeParam TPage - The page response shape (carried by the definition).
 * @param def - A typed definition from {@link apiInfiniteQueryOptions}.
 * @returns the {@link UseInfiniteQueryResult} over `InfiniteData<TPage>`.
 */
export function useInfiniteApiQuery<TPage>(
  def: ApiInfiniteDef<TPage>,
): UseInfiniteQueryResult<InfiniteData<TPage>> {
  return useInfiniteQuery(def);
}

/**
 * Read hook for cursor-paginated lists that keeps the previous corpus visible while its query key
 * changes.
 *
 * @remarks
 * The returned `isPlaceholderData` flag marks pages that belong to the previous query key. A
 * caller must not request another cursor page until that flag clears because the visible cursor
 * belongs to the previous corpus.
 *
 * @typeParam TPage - The page response shape carried by the definition.
 * @param def - A typed definition from {@link apiInfiniteQueryOptions}.
 * @returns the {@link UseInfiniteQueryResult} over `InfiniteData<TPage>`.
 */
export function useInfiniteApiListQuery<TPage>(
  def: ApiInfiniteDef<TPage>,
): UseInfiniteQueryResult<InfiniteData<TPage>> {
  return useInfiniteQuery({ placeholderData: keepPreviousData, ...def });
}

/**
 * Live cursor-paginated read: {@link useInfiniteApiQuery} that polls page 1 on an interval
 * (focus-gated, like {@link useLiveApiQuery}). The Stream's polling-now / SSE-later seam — the
 * interval is the only thing that changes when SSE lands.
 *
 * @typeParam TPage - The page response shape (carried by the definition).
 * @param def - A typed definition from {@link apiInfiniteQueryOptions}.
 * @param intervalMs - The polling interval in milliseconds.
 * @returns the {@link UseInfiniteQueryResult} over `InfiniteData<TPage>`.
 */
export function useLiveInfiniteApiQuery<TPage>(
  def: ApiInfiniteDef<TPage>,
  intervalMs: number,
): UseInfiniteQueryResult<InfiniteData<TPage>> {
  return useInfiniteQuery(Object.assign({}, def, { refetchInterval: intervalMs }));
}

/**
 * Returns a prefetch function that warms a query {@link apiQueryOptions | definition} into the
 * cache — call it on a row's hover/focus (`onMouseEnter`/`onFocus`) so the subsequent navigation
 * renders from cache instead of fetching after paint. Pass the SAME definition the destination
 * reads with, so there is one source of truth. A no-op when the data is already fresh.
 *
 * @returns a `(def) => void` prefetcher bound to the active query client.
 */
export function usePrefetchApi(): <T>(def: UseQueryOptions<T, DefaultError, T>) => void {
  const queryClient = useQueryClient();
  // Stable identity (only `queryClient` is captured) so callers can list the prefetcher in effect
  // deps without the effect refiring every render.
  return useCallback(
    <T>(def: UseQueryOptions<T, DefaultError, T>) => {
      void queryClient.prefetchQuery(def);
    },
    [queryClient],
  );
}

/** Options for {@link useApiMutation}. */
export interface ApiMutationOptions<TData, TVariables, TContext> extends Omit<
  UseMutationOptions<TData, DefaultError, TVariables, TContext>,
  'mutationFn'
> {
  /**
   * Query keys to invalidate once the mutation settles (success or rollback).
   *
   * @remarks
   * Each key is matched by prefix, so passing a list key (e.g. `queryKeys.projects(orgId)`)
   * also refetches every detail key beneath it. Pass the keys for every surface the write
   * affects so they re-fetch the authoritative server state.
   */
  invalidateKeys?: readonly QueryKey[];
  /**
   * Hold the mutation open until the invalidated queries have finished refetching.
   *
   * @remarks
   * Off by default, and rarely the right thing. Invalidation reconciles the cache with the
   * server; it is not part of the write, and waiting for it means the mutation stays `pending`
   * for a second round trip after the change is already saved — with every control bound to
   * `isPending` disabled for the duration.
   *
   * Turn it on only for a caller that must not act again until the refreshed data is on the
   * client — a flow that immediately reads what it just wrote, or a confirmation step gated on
   * server-derived state.
   */
  awaitInvalidation?: boolean;
  /**
   * How a rejected write reaches the person.
   *
   * @remarks
   * `toast` (the default) presents the classified failure once as a notice, after the caller's
   * `onError` so an optimistic rollback runs first, with "Try again" when retrying could succeed.
   * `silent` is for a caller that owns presentation: a validation failure attributable to one
   * control, or a flow that shows its own state.
   */
  failure?: 'toast' | 'silent';
  /** Application-owned copy naming the operation, used when the failure carries no code. */
  failureTitle?: string;
}

/** What a failed write says when it carries nothing more specific and the caller named nothing. */
const DEFAULT_FAILURE_TITLE = "That change didn't save.";

/** Whether the server refused a write only because another one was saved first. */
function lostToAnotherWrite(error: unknown): boolean {
  return toUserFacingError(error, DEFAULT_FAILURE_TITLE).code === 'changed_elsewhere';
}

/**
 * Write hook: a typed Hono RPC mutation with optimistic update, rollback, and invalidation.
 *
 * @remarks
 * The single contract for every create/update/delete. Provide a `mutationFn` (typically wrapping
 * one Hono RPC call through {@link unwrap}) and, optionally:
 *
 * - an `onMutate(variables, context)` that applies an optimistic cache change and returns the
 *   rollback snapshot (`TContext`);
 * - an `onError(error, variables, onMutateResult, context)` where `onMutateResult` is that
 *   rollback snapshot, used to restore the pre-mutation cache (TanStack Query v5 callback arity);
 * - `invalidateKeys`, the related keys to refetch on settle.
 *
 * Invalidation runs in `onSettled` after any caller-supplied `onSettled`, so a successful write
 * reconciles the optimistic cache with the server's response and a failed one repairs it.
 *
 * One case is neither: a write the offline queue has taken responsibility for. That is not a
 * failure — the change exists, on the device, and will be sent — so the caller's `onError` and the
 * invalidation are both skipped, leaving the optimistic cache exactly as the person left it. The
 * mutation still settles in an error state carrying the queue's own copy ("Saved on this device…"),
 * so a surface that reads it through `userErrorMessage` says something true rather than claiming the save
 * failed. See `components/pwa/offline-write.ts`.
 *
 * All
 * generics are inferred from `mutationFn`, so the variables and result stay fully typed. A known
 * `unauthorized` response from this foreground operation opens the authentication interlock; it
 * does not redirect or sign the person out, and other 401 codes (including `reauth_required`)
 * remain contextual errors for the initiating screen.
 *
 * @typeParam TData - The mutation result type (inferred from `mutationFn`).
 * @typeParam TVariables - The mutation input type (inferred from `mutationFn`).
 * @typeParam TContext - The rollback context returned by `onMutate`.
 * @param options - The mutation behavior, including `mutationFn` and optional `invalidateKeys`.
 * @returns the {@link UseMutationResult}.
 */
export function useApiMutation<TData, TVariables, TContext = unknown>(
  options: ApiMutationOptions<TData, TVariables, TContext> & {
    mutationFn: (variables: TVariables) => Promise<TData>;
  },
): UseMutationResult<TData, DefaultError, TVariables, TContext> {
  const queryClient = useQueryClient();
  const recoverAuthentication = useOptionalAuthenticationRecovery();
  const {
    awaitInvalidation = false,
    invalidateKeys,
    mutationFn,
    onError,
    onSettled,
    failure = 'toast',
    failureTitle = DEFAULT_FAILURE_TITLE,
    ...rest
  } = options;
  // "Try again" on the notice re-issues the same variables through this very mutation.
  const retryRef = useRef<((variables: TVariables) => void) | null>(null);
  const mutation = useMutation<TData, DefaultError, TVariables, TContext>({
    // A write that lost to another one saved nothing, and sending it again usually settles it.
    retry: (failureCount, error) => failureCount < 2 && lostToAnotherWrite(error),
    ...rest,
    mutationFn: async (variables) => {
      try {
        return await recoverAuthentication(() => mutationFn(variables));
      } catch (caught) {
        // `unwrap` wraps a rejected request in an `ApiRequestError` carrying this operation's
        // "could not save" copy. For a change the offline queue has taken responsibility for, that
        // copy is simply false, so the queued error is surfaced in its own right — its message says
        // the change is on the device and will sync.
        throw queuedOfflineWrite(caught) ?? caught;
      }
    },
    onError: (error, variables, onMutateResult, context) => {
      // A queued write is not a failure. Running the caller's `onError` here would roll the
      // optimistic cache back — undoing on screen the very change the queue has promised to
      // deliver, which is the one outcome worse than not queueing at all.
      // Nothing is announced either: the unsent changes bar already lists it.
      if (queuedOfflineWrite(error)) return;
      onError?.(error, variables, onMutateResult, context);
      // It kept losing, so something on screen is old. Read it all again so the person sees what is there.
      if (lostToAnotherWrite(error)) void queryClient.invalidateQueries();
      if (failure === 'silent') return;
      presentFailure(error, failureTitle, {
        retry: () => {
          retryRef.current?.(variables);
        },
      });
    },
    onSettled: async (data, error, variables, onMutateResult, context) => {
      if (queuedOfflineWrite(error)) return;
      await onSettled?.(data, error, variables, onMutateResult, context);
      if (!invalidateKeys || invalidateKeys.length === 0) return;
      // Started, not awaited. `invalidateQueries` resolves only once every matching active query
      // has refetched, and the mutation does not leave `pending` until this callback returns — so
      // awaiting it kept every control bound to `isPending` disabled for a second round trip
      // after the write had already succeeded. The refetch still happens and still reconciles the
      // cache; the person who made the change is simply no longer waiting on it.
      const reconciled = Promise.all(
        invalidateKeys.map((key) => queryClient.invalidateQueries({ queryKey: key })),
      );
      if (awaitInvalidation) await reconciled;
    },
  });
  useEffect(() => {
    retryRef.current = mutation.mutate;
  }, [mutation.mutate]);
  return mutation;
}

/**
 * Put a row the server just returned into a cached `{ items }` list.
 *
 * @remarks
 * The companion to {@link optimisticPatch} for list keys, and deliberately not the same tool.
 * `optimisticPatch` is for a guess made *before* the server answers — it snapshots so the guess can
 * be rolled back, and it no-ops when the key is not cached yet. This is for the row the server has
 * already returned: there is nothing to roll back, and it must work before the first list response
 * has landed, which is exactly the window between a create and the refetch that will confirm it.
 *
 * A row already in the list is replaced in place rather than moved, so re-saving something does not
 * shuffle it up the page; a new row goes to the front. Either way the server's own ordering
 * reasserts itself on the next refetch, so this only governs the gap.
 *
 * Pair it with `invalidateKeys` on the same mutation — this closes the window, the refetch closes
 * the question.
 *
 * @example
 * ```ts
 * useApiMutation({
 *   mutationFn: () => unwrap(() => api.v1.orgs[':orgId'].views.$post(...), '…'),
 *   onSuccess: (created) => { seedListItem(queryClient, savedViewsKey, created); },
 *   invalidateKeys: [savedViewsKey],
 * });
 * ```
 *
 * @typeParam T - The row type, which must carry a stable `id`.
 * @param queryClient - The active client (from `useQueryClient`).
 * @param key - The list query key to seed.
 * @param item - The row the server returned.
 * @returns the list as it now stands in the cache.
 */
export function seedListItem<T extends { readonly id: string }>(
  queryClient: QueryClient,
  key: QueryKey,
  item: T,
): readonly T[] {
  const previous = queryClient.getQueryData<{ items: T[] }>(key);
  const items = previous?.items ?? [];
  const next = items.some((existing) => existing.id === item.id)
    ? items.map((existing) => (existing.id === item.id ? item : existing))
    : [item, ...items];
  queryClient.setQueryData<{ items: T[] }>(key, { ...previous, items: next });
  return next;
}

/**
 * Optimistically patch one cached query and return a rollback — the easy path for making a write
 * feel instant. Call it from a {@link useApiMutation} `onMutate` and return its result as the
 * mutation context; call `rollback()` from `onError` to restore the pre-mutation cache if the
 * server rejects the write. Pair with `invalidateKeys` so the cache reconciles with the server on
 * settle. No-ops when the query is not cached yet.
 *
 * @example
 * ```ts
 * useApiMutation({
 *   mutationFn: (vars) => unwrap(() => api.v1.orgs[':orgId'].tasks[':id'].$patch(...), '…'),
 *   onMutate: (vars) =>
 *     optimisticPatch<TaskOut>(queryClient, queryKeys.task(orgId, vars.id), (prev) => ({
 *       ...prev,
 *       state: vars.state,
 *     })),
 *   onError: (_e, _vars, ctx) => ctx?.rollback(),
 *   invalidateKeys: [queryKeys.task(orgId, id)],
 * });
 * ```
 *
 * @typeParam T - The cached data type at `key`.
 * @param queryClient - The active client (from `useQueryClient`).
 * @param key - The query key to patch.
 * @param recipe - Pure function producing the next cached value from the previous one.
 * @returns `{ rollback }` restoring the snapshot taken before the patch.
 */
export function optimisticPatch<T>(
  queryClient: QueryClient,
  key: QueryKey,
  recipe: (previous: T) => T,
): { rollback: () => void } {
  const previous = queryClient.getQueryData<T>(key);
  if (previous !== undefined) queryClient.setQueryData<T>(key, recipe(previous));
  return {
    rollback: () => {
      queryClient.setQueryData<T>(key, previous);
    },
  };
}
