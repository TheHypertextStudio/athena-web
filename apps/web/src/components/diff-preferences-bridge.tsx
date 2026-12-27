'use client';

/**
 * Bridges the signed-in person's `HubPreferences.diffStyle` into `@docket/ui`'s
 * {@link DiffPreferencesProvider} so every text diff starts in the chosen layout.
 */
import { DiffPreferencesProvider } from '@docket/ui/components';
import type { JSX, ReactNode } from 'react';

import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';

const LOAD_FALLBACK = 'Could not load your diff preferences.';

/** Props for {@link DiffPreferencesBridge}. */
export interface DiffPreferencesBridgeProps {
  readonly children: ReactNode;
}

/** Provides the caller's default text diff style to authenticated surfaces. */
export function DiffPreferencesBridge({ children }: DiffPreferencesBridgeProps): JSX.Element {
  const preferencesQ = useApiQuery(
    apiQueryOptions(queryKeys.hubPreferences(), () => api.v1.hub.preferences.$get(), LOAD_FALLBACK),
  );
  return (
    <DiffPreferencesProvider defaultStyle={preferencesQ.data?.diffStyle ?? 'inline'}>
      {children}
    </DiffPreferencesProvider>
  );
}
