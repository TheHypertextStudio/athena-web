/**
 * Server-safe core of the dynamic-data layer — no React, no `'use client'`.
 *
 * @remarks
 * Holds the parts of the data layer that are pure (no hooks): the {@link QueryClient} factory, the
 * Hono-RPC→TanStack bridge ({@link unwrap}), the staleness tiers ({@link STALE}), and the typed
 * query-definition builder ({@link apiQueryOptions}). Splitting these out of `query.ts` (which is
 * `'use client'`) lets React Server Components build/prefetch the very same query definitions and a
 * request-scoped client for SSR hydration, without importing the client-only hooks. The public
 * surface and every client hook re-export from here via `query.ts`, so consumers still import
 * everything from `@/lib/query`.
 *
 * @see `docs/engineering/specs/data-layer.md` for the full standard.
 */
import type { Problem } from './contracts/errors';
import { ZodError } from 'zod';
import {
  infiniteQueryOptions,
  MutationCache,
  QueryCache,
  QueryClient,
  type QueryKey,
  queryOptions,
  type UseQueryOptions,
} from '@tanstack/react-query';

import { readProblemError, UserFacingError } from '@/lib/problem';

/**
 * Thrown by {@link unwrap} when the API rejects a request with `401 Unauthorized` — i.e. the session
 * expired or was revoked mid-use.
 *
 * @remarks
 * A distinct type (not a bare `Error`) so a global handler can tell "your session ended, sign in
 * again" apart from ordinary request failures and drive the sign-out + redirect exactly once,
 * rather than surfacing a generic inline "could not load" on whatever surface made the call.
 */
export class AuthenticationRequiredError extends UserFacingError {
  constructor(
    details: {
      message?: string | undefined;
      status?: number | undefined;
      code?: Problem['code'] | undefined;
    } = {},
  ) {
    super(details.message ?? 'Authentication is required. Please sign in again.', {
      status: details.status ?? 401,
      code: details.code ?? 'unauthorized',
    });
    this.name = 'AuthenticationRequiredError';
  }
}

/** User-safe authentication error for a previously valid session that has expired. */
export class SessionExpiredError extends AuthenticationRequiredError {
  constructor(message = 'Your session has expired. Please sign in again.') {
    super({ message, status: 401, code: 'unauthorized' });
    this.name = 'SessionExpiredError';
  }
}

/**
 * Staleness tiers (ms). Every query picks one based on how fast its data changes, rather than a
 * single flat default: `standard` is the {@link createQueryClient} default; pass
 * `{ staleTime: STALE.volatile }` to a read for fast-moving data (task state, in-flight sessions,
 * counts) and `STALE.static` for data that rarely changes within a session (members, teams,
 * vocabulary, roles). See `docs/engineering/specs/data-layer.md`.
 */
export const STALE = {
  /** Always considered stale — refetch eagerly (poll targets / hyper-volatile reads). */
  realtime: 0,
  /** Fast-moving: task state, in-flight sessions, pending counts. */
  volatile: 5_000,
  /** The default for most lists and detail reads. */
  standard: 30_000,
  /** Rarely changes within a session: members, teams, vocabulary, roles. */
  static: 300_000,
} as const;

/** How long an unused request stays in memory before TanStack Query collects it. */
const DEFAULT_GC_TIME_MS = 5 * 60_000;

/**
 * A response the server sent successfully and this client could not read.
 *
 * @remarks
 * Schema validation runs inside the query's own fetcher, so a 200 whose body the client's contract
 * rejects used to be indistinguishable from a dropped connection: both surfaced as `status: 0`, so
 * a deploy skew told people to check their network and retried four times for an answer that was
 * never going to change. This names it instead. `status` stays 0 because no usable response
 * arrived, and the distinct type is what {@link isWorthRetrying} and the failure copy branch on.
 */
export class ContractMismatchError extends UserFacingError {
  constructor(message: string, cause?: unknown) {
    super(message, { status: 0, cause });
    this.name = 'ContractMismatchError';
  }
}

/**
 * How many times a transient failure is re-attempted before the surface hears about it.
 *
 * @remarks
 * TanStack passes `failureCount` starting at 0 and increments after the decision, so this is the
 * number of *retries*: 2 here means at most three attempts in total.
 *
 * The previous policy was `failureCount < 1` — one retry, two attempts. One more absorbs a blip
 * that the first retry lands in the middle of, which matters because there is no persisted cache
 * behind these reads and nothing to fall back on. It stops there because every attempt after the
 * first is also load on a service that may already be failing, and because the surface shows a
 * skeleton for the whole sequence: two retries is ~1.5–3s of backoff, four would be 3.5–7s.
 */
const MAX_RETRIES = 2;

/**
 * Whether re-issuing the identical request could plausibly succeed.
 *
 * @remarks
 * Retrying is for failures that are about the moment, not about the request. A transport failure, a
 * rate limit, or a server fault may be gone a second later; a refusal, a missing row, or a rejected
 * body will answer exactly the same way however many times it is asked, and retrying those only
 * delays the message and multiplies the load. An expired session fails fastest of all, so the
 * interlock can redirect.
 *
 * Anything that is not a {@link UserFacingError} reached here by escaping the problem boundary — a
 * `TypeError` in a `select`, a `SyntaxError` from a body that was not JSON. Those are deterministic
 * bugs, not weather, so they fail on the first attempt rather than costing four round trips and
 * seconds of skeleton to arrive at the same answer.
 */
export function isWorthRetrying(error: unknown): boolean {
  if (error instanceof AuthenticationRequiredError) return false;
  if (!(error instanceof UserFacingError)) return false;
  if (error instanceof ContractMismatchError) return false;
  const status = error.status;
  if (status === undefined) return false;
  // 0 is this layer's convention for a transport failure: no response arrived at all.
  if (status === 0) return true;
  if (status === 408 || status === 429) return true;
  return status >= 500;
}

/**
 * Exponential backoff with jitter, so a recovering server is not hit by every client at once.
 *
 * @param failureCount - TanStack's 0-based attempt index for the retry about to be scheduled.
 * @returns milliseconds to wait, between half and all of the current backoff step.
 */
function retryDelayMs(failureCount: number): number {
  const backoff = Math.min(1000 * 2 ** failureCount, 8000);
  return backoff / 2 + Math.random() * (backoff / 2);
}

/**
 * Create the shared {@link QueryClient} with this app's defaults.
 *
 * @remarks
 * On the client this is called once via a `useState` lazy initializer in `providers.tsx` so a
 * single, stable client survives re-renders without leaking across requests. On the server a fresh
 * one is created per request for SSR prefetch (see `getServerQueryClient` in `query-server.ts`).
 * The defaults make every surface dynamic by default: a 30s `staleTime` avoids refetch storms while
 * keeping data live, `refetchOnWindowFocus` pulls fresh data when the user returns to the tab
 * (replacing manual "Refresh" buttons), and {@link MAX_RETRIES} rides out a transient blip.
 *
 * An optional `onError` (injected by the client providers) is invoked for every failed query AND
 * mutation. A {@link SessionExpiredError} reaching it does **not** sign anyone out: it prompts a
 * confirming read of the session endpoint, and only a confirmed "no session" purges local state and
 * asks for sign-in (see `UnauthorizedWatcher` in `components/providers.tsx`). One endpoint's `401`
 * is not evidence that a session ended — reacting to it destructively is what used to sign people
 * out of perfectly valid sessions. It is intentionally a parameter (not baked in) so the server-safe
 * core stays free of browser/router coupling — the SSR client passes nothing.
 *
 * @param handlers - Optional global cache handlers (`onError`), wired by the client providers.
 * @returns a configured {@link QueryClient}.
 */
export function createQueryClient(handlers?: {
  onError?: ((error: unknown) => void) | undefined;
}): QueryClient {
  const onError = handlers?.onError;
  return new QueryClient({
    ...(onError
      ? {
          queryCache: new QueryCache({ onError }),
          mutationCache: new MutationCache({ onError }),
        }
      : {}),
    defaultOptions: {
      queries: {
        staleTime: STALE.standard,
        gcTime: DEFAULT_GC_TIME_MS,
        refetchOnWindowFocus: true,
        retry: (failureCount, error) => failureCount < MAX_RETRIES && isWorthRetrying(error),
        retryDelay: retryDelayMs,
      },
      mutations: {
        // Counter-intuitive but deliberate, and now load-bearing for the offline queue. The
        // DEFAULT ('online') *pauses* a mutation while offline and resumes it later with no
        // record, no expiry, no attempt limit and nothing on screen — a write landing hours later
        // against a server whose state has moved on, with nobody watching. 'always' attempts it,
        // so the request actually reaches `withOfflineOutbox` in `lib/api.ts`, which stores it as
        // an inspectable, expiring, visible entry (see `components/pwa/outbox-model.ts`). Without
        // 'always' there is nothing for that wrapper to catch.
        //
        // Queries stay on the default 'online' on purpose: switching them would make every mounted
        // surface fire and fail the instant signal drops, spraying error banners across the app.
        networkMode: 'always',
      },
    },
  });
}

/**
 * The minimal structural shape this layer needs from a Hono RPC response.
 *
 * @remarks
 * The Hono client returns a `ClientResponse<T>` whose `.json()` resolves to the typed body `T`.
 * Constraining to this minimal interface (rather than Hono's deep internal `ClientResponse`
 * generic) keeps the hooks ergonomic and lets tests pass a lightweight mock, while `T` is still
 * inferred end-to-end from the real client call — so there is no loss of type safety and no
 * `as any`. The real `Response` is structurally assignable to it.
 */
export interface RpcResponse<T> {
  /** Whether the request succeeded (HTTP 2xx). */
  readonly ok: boolean;
  /** The HTTP status code. */
  readonly status: number;
  /** Final request URL when the transport exposes it. */
  readonly url?: string | undefined;
  /** Parse the JSON body as the typed payload `T`. */
  json(): Promise<T>;
}

/**
 * Adapt a failed upstream RPC response to the success-typed {@link RpcResponse} shape.
 *
 * @remarks
 * Composite fetchers promise the assembled success body (`T`) but still need to forward an
 * upstream problem response when their primary read fails. `unwrap` reads the failed JSON only to
 * extract problem details; it never treats that body as `T`. Keeping this adaptation here avoids
 * scattering casts through every composite fetcher.
 */
export function rpcErrorResponse<T>(response: {
  readonly status: number;
  json(): Promise<unknown>;
}): RpcResponse<T> {
  return {
    ok: false,
    status: response.status,
    json: async () => (await response.json()) as T,
  };
}

/**
 * A read could not be attempted because the browser is offline.
 *
 * @remarks
 * Distinct from {@link ApiRequestError}: nothing was sent, so there is no status and no problem
 * code — the request was *paused*, not failed. It exists so a surface can say "you're offline"
 * instead of the two dishonest alternatives it would otherwise be stuck with: an infinite loading
 * skeleton (TanStack keeps a paused query `pending` forever), or an empty state claiming there is
 * nothing to show when the truth is that nobody asked.
 *
 * `status` is 0, matching the convention `unwrap` already uses for a network-level failure.
 */
export class OfflineError extends UserFacingError {
  /** Always 0 — no response was ever received. */
  override readonly status: number;

  constructor(message = "You're offline, so this couldn't be loaded.") {
    super(message, { status: 0 });
    this.name = 'OfflineError';
    this.status = 0;
  }
}

/**
 * The error {@link unwrap} throws for a non-OK API response.
 *
 * @remarks
 * An `Error` subclass (so it satisfies TanStack's `DefaultError`) carrying application-owned copy,
 * the HTTP `status`, and, when the body parsed as a {@link Problem}, its machine-readable `code`.
 * A caller can
 * `instanceof`-narrow to this type to distinguish ONE specific failure (e.g. the Linear
 * write-scope 409 on `PATCH /integrations/:id`) from any other failure on the same endpoint (e.g.
 * a 422 from an unrelated validation error) — the message string alone can't do that, since two
 * different failures can produce unrelated messages that both need distinct handling, or (less
 * commonly) similar-looking ones that don't.
 *
 * @see `IntegrationConfigPanel`'s two-way re-auth notice for the motivating use.
 */
export class ApiRequestError extends UserFacingError {
  /** The response's HTTP status code. */
  override readonly status: number;
  /** The closed problem code, when the body parsed as a {@link Problem}. */
  override readonly code?: Problem['code'] | undefined;
  /** Organization named by an org-scoped failed request URL. */
  readonly organizationId?: string | undefined;

  constructor(details: {
    message: string;
    status: number;
    code?: Problem['code'] | undefined;
    organizationId?: string | undefined;
    fieldErrors?: UserFacingError['fieldErrors'];
    cause?: unknown;
  }) {
    super(details.message, {
      status: details.status,
      ...(details.code ? { code: details.code } : {}),
      fieldErrors: details.fieldErrors,
      cause: details.cause,
    });
    this.name = 'ApiRequestError';
    this.status = details.status;
    this.code = details.code;
    this.organizationId = details.organizationId;
  }
}

/** Read an organization id only from the canonical `/v1/orgs/:orgId` API path. */
function organizationIdFromRequestUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const segments = new URL(value, 'https://api.docket.invalid').pathname.split('/');
    const versionIndex = segments.findIndex(
      (segment, index) => segment === 'v1' && segments[index + 1] === 'orgs',
    );
    const encoded = versionIndex === -1 ? undefined : segments[versionIndex + 2];
    return encoded ? decodeURIComponent(encoded) : undefined;
  } catch {
    return undefined;
  }
}

type RpcResponseBody<TResponse extends RpcResponse<unknown>> = Awaited<
  ReturnType<TResponse['json']>
>;

/**
 * Await a Hono RPC call and return its parsed body, throwing a readable error on failure.
 *
 * @remarks
 * The bridge between the Hono RPC convention (a `Response` whose `.ok` is checked, with errors
 * emitted as `application/problem+json`) and TanStack Query's throw-to-signal-error convention.
 * On a non-OK response it throws an {@link ApiRequestError} with caller-owned copy and a structured
 * `status`/`code`; response `title`/`detail` are ignored. A network rejection becomes the same safe
 * error type with status `0` and the original value retained only as its diagnostic cause.
 *
 * @typeParam TResponse - The RPC response type whose JSON body is inferred without flattening
 * discriminated response unions.
 * @param call - A thunk performing exactly one Hono RPC call.
 * @param fallbackMessage - Application-owned copy for this operation.
 * @returns the parsed response body, or `undefined` for a 204, which has none.
 * @throws {ApiRequestError} when the response is non-OK.
 * @throws {ApiRequestError} when the request itself rejects (network failure).
 */
export function unwrap<TResponse extends RpcResponse<unknown>>(
  call: () => Promise<TResponse>,
  fallbackMessage: string,
): Promise<RpcResponseBody<TResponse>>;
/** Keep the runtime implementation erased while the public overload preserves each RPC body. */
export async function unwrap(
  call: () => Promise<RpcResponse<unknown>>,
  fallbackMessage: string,
): Promise<unknown> {
  let response: RpcResponse<unknown>;
  try {
    response = await call();
  } catch (caught) {
    // Callers validate the body inside this thunk, so a schema rejection lands here alongside a
    // genuine transport failure. They need different words and different retry behaviour: one is
    // weather, the other is a deploy skew that will answer identically forever.
    if (caught instanceof ZodError) throw new ContractMismatchError(fallbackMessage, caught);
    throw new ApiRequestError({
      message: fallbackMessage,
      status: 0,
      cause: caught,
    });
  }
  if (!response.ok) {
    const error = await readProblemError(response as unknown as Response, fallbackMessage);
    // A 401 with no readable problem body is still an expired session. Requiring the `unauthorized`
    // code let a proxy-level or HTML 401 slip past the interlock: it became an ordinary request
    // error, was retried once, and left every read on the surface reporting its own "could not
    // load" instead of sending the viewer to sign in.
    //
    // A 401 that *does* carry some other code is a different statement — `reauth_required` asks a
    // still-valid session to step up for one sensitive operation — so those keep their code and
    // reach the surface that knows what to do with them.
    if (response.status === 401 && (error.code === undefined || error.code === 'unauthorized')) {
      throw new SessionExpiredError();
    }
    const organizationId = organizationIdFromRequestUrl(response.url);
    throw new ApiRequestError({
      message: error.message,
      status: response.status,
      ...(error.code ? { code: error.code } : {}),
      ...(organizationId ? { organizationId } : {}),
      ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
    });
  }
  // A 204 has no body to parse. The write happened, so an empty answer is not a contract mismatch.
  if (response.status === 204) return undefined;
  try {
    return await response.json();
  } catch (caught) {
    // A 200 whose body is not the JSON it claimed to be. Outside the try above this escaped as a
    // raw `SyntaxError`, bypassing the problem boundary entirely.
    throw new ContractMismatchError(fallbackMessage, caught);
  }
}

/** Extra options forwarded to a read (everything `useQuery` accepts but the key/fn). */
export type ApiQueryOptions<T> = Omit<UseQueryOptions<T>, 'queryKey' | 'queryFn'>;

/**
 * Build a **typed query definition** — the standard way to declare a read.
 *
 * @remarks
 * Returns a TanStack `queryOptions` object whose `queryKey` carries its data type (a `DataTag`), so
 * `useApiQuery(def)`, `queryClient.prefetchQuery(def)`, and especially
 * `queryClient.setQueryData(def.queryKey, value)` / cache priming are all **type-checked against
 * `T`** — no `unknown`, no untyped keys that let cache writes drift from the read's type. The
 * RPC error handling (problem-detail → readable message via {@link unwrap}) is baked into the
 * query fn, and a {@link STALE} tier can be passed through `options`. Pure (no React), so a Server
 * Component can build the same definition to prefetch into a request-scoped client for hydration.
 *
 * @example
 * ```ts
 * const taskDef = (orgId: string, id: string) =>
 *   apiQueryOptions(
 *     queryKeys.task(orgId, id),
 *     () => api.v1.orgs[':orgId'].tasks[':id'].$get({ param: { orgId, id } }),
 *     'Could not load the task.',
 *     { staleTime: STALE.volatile },
 *   );
 *
 * const q = useApiQuery(taskDef(orgId, id));                  // q.data: TaskOut | undefined
 * queryClient.setQueryData(taskDef(orgId, id).queryKey, row); // type error unless `row` is TaskOut
 * ```
 *
 * @typeParam T - The parsed response body type, inferred from `call`.
 */
export function apiQueryOptions<T>(
  key: QueryKey,
  call: () => Promise<RpcResponse<T>>,
  fallbackMessage: string,
  options?: ApiQueryOptions<T>,
) {
  return queryOptions<T>({
    queryKey: key,
    queryFn: () => unwrap(call, fallbackMessage),
    ...options,
  });
}

/** Tunables forwarded to an infinite read (staleness + polling for the live seam). */
export interface ApiInfiniteOptions {
  /** Disable the read until all request inputs exist. */
  readonly enabled?: boolean | undefined;
  /** Override the {@link STALE} tier. */
  readonly staleTime?: number | undefined;
  /** Focus-gated poll interval (ms); set by the live variant for the stream seam. */
  readonly refetchInterval?: number | undefined;
}

/**
 * Build a **typed cursor-paginated query definition** — the standard way to declare an
 * infinite read (the Stream firehose).
 *
 * @remarks
 * Wraps TanStack `infiniteQueryOptions`: the fetcher takes the opaque `cursor` page-param and
 * and the query cancellation signal, and returns one page; `getNextPageParam` reads the page's
 * `nextCursor` (absent → end). The same
 * RPC error handling as {@link apiQueryOptions} is baked in via {@link unwrap}. The page param
 * is `string | undefined` (the first page passes `undefined`).
 *
 * @typeParam TPage - The page response shape (e.g. `StreamPageOut`).
 * @param key - The query key (carries the serialized filter params so each variant caches apart).
 * @param call - Performs one page fetch for the given cursor and cancellation signal.
 * @param getNextPageParam - Returns the next cursor from a page, or `undefined` when exhausted.
 * @param fallbackMessage - Application-owned copy for this operation.
 * @param options - Optional staleness / poll interval.
 */
export function apiInfiniteQueryOptions<TPage>(
  key: QueryKey,
  call: (cursor: string | undefined, signal: AbortSignal) => Promise<RpcResponse<TPage>>,
  getNextPageParam: (lastPage: TPage) => string | undefined,
  fallbackMessage: string,
  options?: ApiInfiniteOptions,
) {
  return infiniteQueryOptions({
    queryKey: key,
    queryFn: ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) =>
      unwrap(() => call(pageParam, signal), fallbackMessage),
    initialPageParam: undefined as string | undefined,
    getNextPageParam,
    ...(options?.enabled !== undefined ? { enabled: options.enabled } : {}),
    ...(options?.staleTime !== undefined ? { staleTime: options.staleTime } : {}),
    ...(options?.refetchInterval !== undefined ? { refetchInterval: options.refetchInterval } : {}),
  });
}

/** The typed definition returned by {@link apiInfiniteQueryOptions} for a page shape `TPage`. */
export type ApiInfiniteDef<TPage> = ReturnType<typeof apiInfiniteQueryOptions<TPage>>;
