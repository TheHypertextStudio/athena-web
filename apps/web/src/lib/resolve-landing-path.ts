import type { HubLanding } from '@docket/planning/hub-preferences-contract';

import { appHomeUrl } from '@/lib/marketing-links';

/** Cookie mirroring the last-used org so the server root redirect can honor `landing: 'last'`. */
export const LAST_ORG_COOKIE_NAME = 'docket_last_org';

/** Inputs for resolving an authenticated visitor's landing route from `/`. */
export interface ResolveLandingPathInput {
  /** Saved `HubPreferences.landing` value, if any. */
  readonly landing: HubLanding | undefined;
  /** Last-used workspace id read from the `docket_last_org` cookie, if present. */
  readonly lastOrgId: string | null | undefined;
  /** Organization ids the signed-in caller currently belongs to. */
  readonly accessibleOrgIds: ReadonlySet<string>;
}

/**
 * Resolve the in-app redirect path for an authenticated visit to `/`.
 *
 * Always falls back to {@link appHomeUrl} (`/today`) when no preference is set or when the
 * referenced workspace is missing or no longer accessible.
 *
 * @param input - The {@link ResolveLandingPathInput}.
 * @returns a safe in-app redirect path.
 */
export function resolveLandingPath({
  landing,
  lastOrgId,
  accessibleOrgIds,
}: ResolveLandingPathInput): string {
  if (!landing || landing === 'hub') return appHomeUrl;
  if (landing === 'last') {
    return lastOrgId && accessibleOrgIds.has(lastOrgId) ? `/orgs/${lastOrgId}/my-work` : appHomeUrl;
  }
  return accessibleOrgIds.has(landing.orgId) ? `/orgs/${landing.orgId}/my-work` : appHomeUrl;
}
