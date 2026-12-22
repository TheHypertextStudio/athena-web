'use client';

/**
 * `today/agent-reviews` — agent work handed back for review, separated from approvals.
 *
 * @remarks
 * `GET /v1/hub/today` lists a Task an agent submitted as `needs_review` among its approvals, with
 * no word on who did the work or what they did. `GET /v1/hub/needs-you` carries both as
 * `kind: review` items. Today reads that queue to pull those Tasks out of approvals and give each
 * row the agent's name and the first line of its summary, since a person can only judge a review
 * by knowing who did what.
 */
import type { HubTaskItem } from '../../lib/contracts/hub';

import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';

import type { NeedsYouItem } from './needs-you-items';

/** The most items the API returns in one read. */
const QUEUE_LIMIT = '100';
/** One shared empty list, so a pending read does not re-render every row. */
const NOTHING_WAITING: readonly NeedsYouItem[] = [];

/** The part of a `kind: review` Needs you item Today reads. */
export interface AgentReview {
  readonly kind: 'review';
  readonly agent: { readonly name: string };
  readonly task: { readonly id: string };
  readonly summary: string | null;
}

/** Any Needs you item; only its `kind` matters until it is known to be a review. */
export interface NeedsYouKind {
  readonly kind: string;
}

/** Today's approvals with agent reviews moved into their own list. */
export interface SplitReviews {
  readonly reviews: readonly HubTaskItem[];
  readonly approvals: readonly HubTaskItem[];
}

/** The agent's name, then the first non-empty line of its summary when it wrote one. */
export function reviewSubtitle(review: AgentReview): string {
  const firstLine = review.summary
    ?.split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return firstLine ? `${review.agent.name}: ${firstLine}` : `${review.agent.name} finished this`;
}

/**
 * Move each approval that is an agent review into `reviews`, captioned with {@link reviewSubtitle}.
 *
 * @param approvals - Today's approvals, in the order the API returned them.
 * @param items - Needs you items; anything but `kind: review` is ignored.
 * @returns The two lists, each keeping the approvals' order.
 */
export function splitReviews(
  approvals: readonly HubTaskItem[],
  items: readonly (AgentReview | NeedsYouKind)[],
): SplitReviews {
  const byTask = new Map<string, AgentReview>();
  for (const item of items) {
    if (isReview(item)) byTask.set(item.task.id, item);
  }
  const reviews: HubTaskItem[] = [];
  const rest: HubTaskItem[] = [];
  for (const task of approvals) {
    const review = byTask.get(task.id);
    if (review) reviews.push({ ...task, summary: reviewSubtitle(review) });
    else rest.push(task);
  }
  return { reviews, approvals: rest };
}

function isReview(item: NeedsYouKind): item is AgentReview {
  return item.kind === 'review';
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
