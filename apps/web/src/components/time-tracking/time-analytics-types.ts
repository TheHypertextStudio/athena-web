/** Helper types for `time-analytics.tsx`. */

/** Minimal id/name option rendered in time analytics filters. */
export interface NamedFilterOption {
  id: string;
  name: string;
}

/** Task option rendered in the time analytics filter bar. */
export interface TimeFilterTaskOption {
  id: string;
  title: string;
  projectId?: string | null | undefined;
}

/** Cycle option rendered in the time analytics filter bar. */
export interface TimeFilterCycleOption {
  id: string;
  workspaceId: string;
  workspaceName: string;
  name: string;
  startsAt: string;
  endsAt: string;
}
