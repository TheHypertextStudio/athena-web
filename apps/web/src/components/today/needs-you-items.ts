/**
 * `today/needs-you-items` — the Needs you queue as Today uses it: which waiting items belong to a
 * Task row, how the API names each one, and the times a person can defer one to.
 */
import { addDays, instantAt } from '@docket/planning/zoned-time';
import type { InferRequestType, InferResponseType } from 'hono/client';

import { toLocalInputValue } from '@/components/calendar/datetime-input';
import type { api } from '@/lib/api';

type NeedsYouRoutes = (typeof api.v1.hub)['needs-you'];

/** The Needs you queue as the API returns it. */
export type NeedsYouQueue = InferResponseType<NeedsYouRoutes['$get'], 200>;
/** One thing waiting on the signed-in person. */
export type NeedsYouItem = NeedsYouQueue['items'][number];
/** Another person asking the signed-in person for context. */
export type ContextRequestItem = Extract<NeedsYouItem, { kind: 'context_request' }>;
/** An agent that had to stop until this person answers its question. */
export type BlockedItem = Extract<NeedsYouItem, { kind: 'blocked' }>;
/** Work an agent finished and handed back to check. */
export type ReviewItem = Extract<NeedsYouItem, { kind: 'review' }>;
/** An item answered in writing, in its own row. */
export type ReplyItem = ContextRequestItem | BlockedItem;
/** An item a person decides, so one they can defer or ask for context on. */
export type DecidableItem = Exclude<NeedsYouItem, ContextRequestItem>;
/** How the API names an item a person decides. */
export type DecidableRef = InferRequestType<NeedsYouRoutes['delegations']['$post']>['json']['item'];

const MINUTES_PER_HOUR = 60;
const HOUR_MS = 3_600_000;
const EVENING_HOUR = 19;
const MORNING_HOUR = 8;

/** Whether another person is asking for context, rather than an agent waiting on a decision. */
export function isContextRequest(item: NeedsYouItem): item is ContextRequestItem {
  return item.kind === 'context_request';
}

/** Whether an item wants a written answer. */
export function isReplyItem(item: NeedsYouItem): item is ReplyItem {
  return isContextRequest(item) || item.kind === 'blocked';
}

/** Whether an agent finished this and wants it checked. */
export function isReviewItem(item: NeedsYouItem): item is ReviewItem {
  return item.kind === 'review';
}

/** Name an item the way the defer, delegate, and resume routes expect. */
export function decidableRef(item: DecidableItem): DecidableRef {
  switch (item.kind) {
    case 'decision':
      return {
        kind: 'decision',
        sessionId: item.sessionId,
        proposalGroupId: item.proposalGroupId,
      };
    case 'question':
      return { kind: 'question', elicitationId: item.question.id };
    case 'review':
    case 'blocked':
      return { kind: item.kind, claimId: item.claimId };
  }
}

/** The Task an item is about, or null when it has none. */
export function decidableTaskId(item: DecidableItem): string | null {
  return item.kind === 'question' ? item.question.task.id : (item.task?.id ?? null);
}

/** Group what a person decides by the Task row that shows it. Reviews and replies have their own rows. */
export function decidableByTask(
  items: readonly NeedsYouItem[],
): ReadonlyMap<string, readonly DecidableItem[]> {
  const byTask = new Map<string, DecidableItem[]>();
  for (const item of items) {
    if (isReplyItem(item) || isReviewItem(item)) continue;
    const taskId = decidableTaskId(item);
    if (taskId === null) continue;
    const group = byTask.get(taskId);
    if (group) group.push(item);
    else byTask.set(taskId, [item]);
  }
  return byTask;
}

/** The earliest moment one of these items stops waiting, or null when none has a deadline. */
export function earliestExpiry(items: readonly DecidableItem[]): string | null {
  const deadlines = items.flatMap((item) =>
    item.kind === 'question' ? [item.question.expiresAt] : [],
  );
  return deadlines.reduce<string | null>(
    (first, next) => (first === null || Date.parse(next) < Date.parse(first) ? next : first),
    null,
  );
}

/** One ready-made time to defer to. */
export interface DeferTime {
  readonly label: string;
  /** ISO-8601 instant. */
  readonly until: string;
}

/** What {@link deferTimes} reads. */
export interface DeferTimesInput {
  readonly now: Date;
  readonly displayTimezone: string;
  /** Times at or after this are left out: the item would be gone by then. */
  readonly before: string | null;
}

/**
 * The ready-made defer times still ahead of `now` and ahead of the item's own deadline.
 *
 * @returns "For 1 hour", "Until tonight" (7 PM) while it is over an hour away, and "Until tomorrow
 *   morning" (8 AM), in that order. Each reads on from the menu's heading, "Snooze".
 */
export function deferTimes({ now, displayTimezone, before }: DeferTimesInput): DeferTime[] {
  const today = toLocalInputValue(now.toISOString(), displayTimezone).slice(0, 10);
  const inAnHour = new Date(now.getTime() + HOUR_MS);
  const tonight = instantAt(today, EVENING_HOUR * MINUTES_PER_HOUR, displayTimezone);
  const morning = instantAt(addDays(today, 1), MORNING_HOUR * MINUTES_PER_HOUR, displayTimezone);
  const times = [
    { label: 'For 1 hour', at: inAnHour },
    ...(tonight > inAnHour ? [{ label: 'Until tonight', at: tonight }] : []),
    { label: 'Until tomorrow morning', at: morning },
  ];
  const limit = before === null ? Number.POSITIVE_INFINITY : Date.parse(before);
  return times
    .filter(({ at }) => at.getTime() < limit)
    .map(({ label, at }) => ({ label, until: at.toISOString() }));
}

/** What {@link formatDeferTime} reads. */
export interface FormatDeferTimeInput {
  readonly until: string;
  readonly now: Date;
  readonly displayTimezone: string;
}

/** A time as a person reads it: the clock today, with the weekday and date on any other day. */
export function formatDeferTime({ until, now, displayTimezone }: FormatDeferTimeInput): string {
  const dayOf = (iso: string): string => toLocalInputValue(iso, displayTimezone).slice(0, 10);
  const sameDay = dayOf(until) === dayOf(now.toISOString());
  return new Intl.DateTimeFormat(undefined, {
    timeZone: displayTimezone,
    hour: 'numeric',
    minute: '2-digit',
    ...(sameDay ? {} : { weekday: 'short', month: 'short', day: 'numeric' }),
  }).format(new Date(until));
}
