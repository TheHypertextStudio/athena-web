'use client';

/**
 * Per-organization attention counts for {@link import('@docket/ui/components').WorkspaceSwitcher}.
 *
 * Composes two existing Hub queries without introducing a new API endpoint:
 * - `GET /v1/me/notifications?unreadOnly=true` (grouped by `organizationId`, excluding
 *   `approval_request` rows so live `needs-you` decisions are not double-counted).
 * - `GET /v1/hub/needs-you` (the live pending-approval, question, review, and blocked queue).
 */
import { useMemo } from 'react';

import type { OrgSummary } from '@/lib/contracts/organization';
import type { Workspace } from '@docket/ui/components';
import { api } from '@/lib/api';
import { STALE, apiQueryOptions, queryKeys, useLiveApiQuery } from '@/lib/query';

const QUEUE_LIMIT = '100';
const ATTENTION_POLL_MS = 60_000;
const EMPTY_COUNTS: ReadonlyMap<string, number> = new Map();

interface AttentionSourceItem {
  readonly organizationId?: string | null | undefined;
  readonly type?: string | undefined;
}

function aggregateAttentionCounts(
  unreadItems: readonly AttentionSourceItem[],
  needsYouItems: readonly AttentionSourceItem[],
): ReadonlyMap<string, number> {
  if (unreadItems.length === 0 && needsYouItems.length === 0) return EMPTY_COUNTS;
  const counts = new Map<string, number>();
  for (const item of unreadItems) {
    if (!item.organizationId || item.type === 'approval_request') continue;
    counts.set(item.organizationId, (counts.get(item.organizationId) ?? 0) + 1);
  }
  for (const item of needsYouItems) {
    if (!item.organizationId) continue;
    counts.set(item.organizationId, (counts.get(item.organizationId) ?? 0) + 1);
  }
  return counts;
}

/**
 * Return a map of `organizationId -> unread + pending approval count` for the signed-in caller.
 *
 * @param enabled - Whether the caller has a resolved session and queries may run.
 * @returns per-organization attention counts; empty while loading or disabled.
 */
export function useWorkspaceAttentionCounts(enabled: boolean): ReadonlyMap<string, number> {
  const unreadQ = useLiveApiQuery(
    apiQueryOptions(
      [...queryKeys.notifications(), 'unread'] as const,
      () => api.v1.me.notifications.$get({ query: { unreadOnly: 'true' } }),
      'Could not load unread notifications.',
      { enabled, staleTime: STALE.volatile },
    ),
    ATTENTION_POLL_MS,
  );
  const needsYouQ = useLiveApiQuery(
    apiQueryOptions(
      queryKeys.hubNeedsYou(),
      () => api.v1.hub['needs-you'].$get({ query: { limit: QUEUE_LIMIT } }),
      'Could not load pending approvals.',
      { enabled, staleTime: STALE.volatile },
    ),
    ATTENTION_POLL_MS,
  );

  return useMemo(
    () => aggregateAttentionCounts(unreadQ.data?.items ?? [], needsYouQ.data?.items ?? []),
    [needsYouQ.data, unreadQ.data],
  );
}

/**
 * Decorate shell workspace entries with their live per-org attention counts.
 *
 * @param orgs - Accessible organizations from {@link import('@/components/active-org').useActiveOrg}.
 * @param enabled - Whether attention queries should run.
 * @returns memoized {@link Workspace} entries ready for `WorkspaceSwitcher`.
 */
export function useShellWorkspaces(
  orgs: readonly OrgSummary[],
  enabled: boolean,
): readonly Workspace[] {
  const attentionCounts = useWorkspaceAttentionCounts(enabled);
  return useMemo(
    () =>
      orgs.map((org) => ({
        id: org.id,
        name: org.name,
        avatar: org.avatar,
        attentionCount: attentionCounts.get(org.id),
      })),
    [attentionCounts, orgs],
  );
}
