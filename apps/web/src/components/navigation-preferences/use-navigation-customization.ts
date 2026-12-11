/**
 * `navigation` — the signed-in person's sidebar arrangement, read from Hub preferences.
 *
 * @remarks
 * The arrangement lives in Hub preferences (`navigation`) so every client follows it: the web
 * sidebar and rail, and the Android Work screen. It shares the `hubPreferences` query key with the
 * settings sections, so a change saved on the Profile page re-renders the sidebar at once.
 */
import type { NavigationPreferences } from '@docket/planning/hub-preferences-contract';

import { api } from '@/lib/api';
import { useDraftCount } from '@/lib/drafts/defs';
import { STALE, apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';

const LOAD_FALLBACK = 'Could not load your sidebar.';

/**
 * The person's sidebar arrangement, or `undefined` while it loads or when none is saved.
 *
 * @param enabled - Whether the signed-in identity is known; reads wait until it is.
 * @returns The stored arrangement; the sidebar shows the product default without it.
 */
export function useNavigationCustomization(enabled: boolean): NavigationPreferences | undefined {
  const preferencesQ = useApiQuery(
    apiQueryOptions(
      queryKeys.hubPreferences(),
      () => api.v1.hub.preferences.$get(),
      LOAD_FALLBACK,
      {
        enabled,
        staleTime: STALE.static,
      },
    ),
  );
  return preferencesQ.data?.navigation;
}

/** What the sidebar needs to reflect this person rather than the product default. */
export interface SidebarPersonalization {
  /** How many drafts the person has saved; the Drafts entry shows only when this is above zero. */
  draftCount: number;
  /** The person's stored arrangement, or `undefined` while it loads or when none is saved. */
  navigationCustomization: NavigationPreferences | undefined;
}

/**
 * The sidebar's per-person inputs, read together so the shell passes them as one value.
 *
 * @remarks
 * The Drafts entry exists only while there is a draft to return to. The composers keep the same
 * list current as they save, so the sidebar never has to poll for it.
 *
 * @param enabled - Whether the signed-in identity is known; reads wait until it is.
 * @returns The draft count and the stored sidebar arrangement.
 */
export function useSidebarPersonalization(enabled: boolean): SidebarPersonalization {
  return {
    draftCount: useDraftCount(enabled),
    navigationCustomization: useNavigationCustomization(enabled),
  };
}
