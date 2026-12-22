'use client';

/**
 * `today/agent-reviews` — agent work handed back for review, separated from approvals.
 *
 * @remarks
 * `GET /v1/hub/today` lists a Task an agent submitted as `needs_review` among its approvals, with
 * no word on who did the work or what they did. `GET /v1/hub/needs-you` carries both as
 * `kind: review` items, which have rows of their own (`review-rows.tsx`), so those Tasks are taken
 * out of approvals here.
 */
import type { HubTaskItem } from '../../lib/contracts/hub';

import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';

import { decidableByTask, isReviewItem, type NeedsYouItem } from './needs-you-items';

/** The most items the API returns in one read. */
const QUEUE_LIMIT = '100';
/** One shared empty list, so a pending read does not re-render every row. */
const NOTHING_WAITING: readonly NeedsYouItem[] = [];

/**
 * Today's approvals without the Tasks whose only waiting item is finished work.
 *
 * @param approvals - Today's approvals, in the order the API returned them.
 * @param items - The Needs you queue.
 */
export function withoutReviews(
  approvals: readonly HubTaskItem[],
  items: readonly NeedsYouItem[],
): readonly HubTaskItem[] {
  const reviewed = new Set(items.filter(isReviewItem).map((item) => item.task.id));
  const decided = decidableByTask(items);
  return approvals.filter((task) => !reviewed.has(task.id) || decided.has(task.id));
}

/** Everything waiting on the signed-in person, or an empty list until it loads. */
export function useNeedsYouItems(): readonly NeedsYouItem[] {
  const needsYou = useApiQuery(
    apiQueryOptions(
      queryKeys.hubNeedsYou(),
      () => api.v1.hub['needs-you'].$get({ query: { limit: QUEUE_LIMIT } }),
      'Could not load the work waiting on you.',
    ),
  );
  return needsYou.data?.items ?? NOTHING_WAITING;
}
