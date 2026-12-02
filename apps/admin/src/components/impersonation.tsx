'use client';

import { useQueryClient } from '@tanstack/react-query';
import { createContext, type JSX, type ReactNode, useCallback, useContext, useMemo } from 'react';

import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, STALE, useApiQuery } from '@/lib/query';

/** A persisted record of the currently-active "viewing as" impersonation session. */
export interface ActiveImpersonation {
  /** The impersonation-session id returned by `POST /admin/impersonations`. */
  id: string;
  /** The id of the user being viewed as. */
  targetUserId: string;
  /** A display label for the target (name or email), shown in the banner. */
  targetLabel: string;
  /** When the session expires (ISO-8601), surfaced in the banner. */
  expiresAt: string;
}

/** The impersonation context value: the active session and its mutators. */
export interface ImpersonationContextValue {
  /** The active impersonation, or `null` when none is in progress. */
  active: ActiveImpersonation | null;
  /** Record a freshly-started impersonation as the active session. */
  start: (session: ActiveImpersonation) => void;
  /** Clear the active session (after it is ended server-side). */
  clear: () => void;
}

const currentImpersonationDef = apiQueryOptions(
  queryKeys.impersonation(),
  () => api.admin.impersonations.current.$get(),
  'Could not check active impersonation session.',
  { staleTime: STALE.volatile },
);

const ImpersonationContext = createContext<ImpersonationContextValue | null>(null);

/** Props for {@link ImpersonationProvider}. */
export interface ImpersonationProviderProps {
  /** The subtree that can read and mutate the active impersonation. */
  children: ReactNode;
}

/**
 * Provider tracking the operator's server-backed "viewing as" impersonation session.
 *
 * @remarks
 * Reads `GET /admin/impersonations/current` (backed by the HTTP-only `docket.impersonation_id`
 * cookie) so active impersonations survive reloads and apply across both `/admin` and `/v1`.
 */
export function ImpersonationProvider({ children }: ImpersonationProviderProps): JSX.Element {
  const queryClient = useQueryClient();
  const { data } = useApiQuery(currentImpersonationDef);
  const active: ActiveImpersonation | null = data?.active
    ? {
        id: data.active.id,
        targetUserId: data.active.targetUserId,
        targetLabel: data.active.targetLabel,
        expiresAt: data.active.expiresAt,
      }
    : null;

  const start = useCallback(
    (session: ActiveImpersonation) => {
      queryClient.setQueryData(queryKeys.impersonation(), { active: session });
      void queryClient.invalidateQueries({ queryKey: queryKeys.impersonation() });
    },
    [queryClient],
  );

  const clear = useCallback(() => {
    queryClient.setQueryData(queryKeys.impersonation(), { active: null });
    void queryClient.invalidateQueries({ queryKey: queryKeys.impersonation() });
  }, [queryClient]);

  const value = useMemo<ImpersonationContextValue>(
    () => ({ active, start, clear }),
    [active, start, clear],
  );

  return <ImpersonationContext.Provider value={value}>{children}</ImpersonationContext.Provider>;
}

/**
 * Read the impersonation context.
 *
 * @returns the active "viewing as" session and its `start`/`clear` mutators.
 * @throws {Error} when called outside an {@link ImpersonationProvider}.
 */
export function useImpersonation(): ImpersonationContextValue {
  const ctx = useContext(ImpersonationContext);
  if (!ctx) throw new Error('useImpersonation must be used within an ImpersonationProvider');
  return ctx;
}
