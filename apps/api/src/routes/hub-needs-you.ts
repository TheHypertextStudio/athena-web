/**
 * `@docket/api` — Hub Needs you: everything waiting on the caller's decision or answer.
 *
 * @remarks
 * One queue across the caller's personal Athena and every workspace they belong to: pending
 * proposal groups they can decide, agent questions addressed to them, agent work handed back for
 * review or stopped on a question ({@link loadNeedsYouItems}), and other people's requests for context
 * ({@link contextRequestItemsFor}). Items the caller deferred, or is waiting on context for, are
 * left out until they are due ({@link applyNeedsYouHolds}). Before this read, decisions and
 * questions reached clients through separate surfaces (`/hub/decisions`, `/hub/today` approvals, the elicitation
 * list, and an "asks you" line in Working now), so every client rebuilt its own idea of what was
 * waiting. Acting stays on the existing routes, so each action keeps one code path.
 */
import type { z } from 'zod';

import type { HubNeedsYouItem, HubNeedsYouOut } from '../contracts/hub-decisions';
import { applyNeedsYouHolds } from '../services/needs-you/holds';
import { contextRequestItemsFor } from '../services/needs-you/requests';
import { loadNeedsYouItems } from './hub-needs-you-queue';

type Item = z.input<typeof HubNeedsYouItem>;

/** Whether an item has a deadline that makes waiting costly. */
function urgent(item: Item): boolean {
  return item.kind === 'question' && item.question.timeSensitive;
}

/**
 * Order the queue: time-sensitive questions first (soonest deadline first), then everything else
 * longest-waiting first, so one stable order serves the phone deck, widgets, and web Today.
 */
export function compareNeedsYou(a: Item, b: Item): number {
  if (urgent(a) !== urgent(b)) return urgent(a) ? -1 : 1;
  if (urgent(a) && a.kind === 'question' && b.kind === 'question') {
    const byDeadline = a.question.expiresAt.localeCompare(b.question.expiresAt);
    if (byDeadline !== 0) return byDeadline;
  }
  return a.requestedAt.localeCompare(b.requestedAt) || itemId(a).localeCompare(itemId(b));
}

/** A stable id for tie-breaking. */
function itemId(item: Item): string {
  if (item.kind === 'decision') return item.proposalGroupId;
  if (item.kind === 'question') return item.question.id;
  return item.kind === 'context_request' ? item.requestId : item.claimId;
}

/**
 * Build the caller's Needs you queue.
 *
 * @param userId - The authenticated user.
 * @param limit - The most items to return; `total` still counts all of them.
 * @returns Decisions, questions, reviews, and context requests waiting on the caller, in {@link compareNeedsYou} order.
 */
export async function buildHubNeedsYou(
  userId: string,
  limit: number,
): Promise<z.input<typeof HubNeedsYouOut>> {
  const now = new Date();
  const [sources, requests] = await Promise.all([
    loadNeedsYouItems(userId),
    contextRequestItemsFor(userId),
  ]);
  const items = (await applyNeedsYouHolds(userId, sources, requests, now)).sort(compareNeedsYou);
  return { items: items.slice(0, limit), total: items.length };
}

/**
 * The Tasks the caller's Needs you items are about, for Today's approvals pane, so Today and Needs
 * you can never disagree about what is waiting. Requests that want a written answer are not
 * approvals and are left out.
 *
 * @param userId - The authenticated user.
 */
export async function needsYouTaskIds(userId: string): Promise<string[]> {
  const { items } = await buildHubNeedsYou(userId, Number.MAX_SAFE_INTEGER);
  const ids = items.flatMap((item) => {
    if (item.kind === 'question') return [item.question.task.id];
    if (item.kind === 'review') return [item.task.id];
    if (item.kind === 'context_request' || item.kind === 'blocked') return [];
    return item.task ? [item.task.id] : [];
  });
  return [...new Set(ids)];
}
