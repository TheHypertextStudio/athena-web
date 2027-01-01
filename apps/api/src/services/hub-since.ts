/**
 * `@docket/api` — Hub Since: what changed for the caller since they last looked.
 *
 * @remarks
 * Reads the events that concern the caller through `event_recipient` (the relevance fan-out the
 * live stream already uses), drops their own actions and anything on a Task they cannot see,
 * groups the rest into one story per subject with the narrated day's shared grouping
 * ({@link groupSubjectEpisodes}), and ranks the stories by consequence. Before this, Android
 * grouped and ranked the workspace firehose on the device, where per-person relevance never
 * arrived, and kept its read marker on the phone. The marker now lives on `hub` so every device
 * agrees on where the person left off.
 */
import { groupSubjectEpisodes, type Episode } from '@docket/athena/digest-episodes';
import { db, event, eventRecipient, hub } from '@docket/db';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import type { z } from 'zod';

import type { HubSinceOut, HubSinceStoryOut } from '../contracts/hub-since';
import type { StreamRelevance } from '../contracts/stream';
import { activeCallerActors } from '../routes/hub-helpers';
import { buildTaskBearingEventVisibility, toStreamEventOut } from '../routes/stream-helpers';
import { filterMutedStreamRows } from '../routes/stream-subscriptions';

/** How far back Since looks before the person has read it once. */
export const FIRST_LOOK_MS = 24 * 60 * 60 * 1000;
/** The most events one read considers; older ones in a very busy window fall off the end. */
const MAX_EVENTS = 500;
/** The most events a story carries for checking the record. */
const MAX_STORY_EVENTS = 12;
/** A headline is cut at a word near this many characters. */
const MAX_HEADLINE = 64;

type EventRow = typeof event.$inferSelect;
type SinceEvent = ReturnType<typeof toEpisodeEvent>;

/** How much each reason an event reached the caller weighs. `awaiting_you` is a halt. */
const RELEVANCE_WEIGHT: Record<StreamRelevance, number> = {
  awaiting_you: 6,
  mention: 4,
  assignment: 3,
  owned: 2,
  participant: 1,
  followed: 0,
};
/** Agent outcomes that mean work stopped. */
const RISK_KINDS: ReadonlySet<string> = new Set([
  'agent_failed',
  'agent_blocked',
  'elicitation_expired',
]);
const HEALTH_WEIGHT = { off_track: 4, at_risk: 3, on_track: 0 } as const;
const RISK_WEIGHT = 3;

/** Project one joined row onto the shared grouping contract, carrying the row through. */
function toEpisodeEvent(row: EventRow, reason: StreamRelevance) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    system: row.sourceSystem,
    kind: row.kind,
    occurredAt: row.occurredAt.toISOString(),
    entityKind: row.entityKind,
    entityExternalId: row.entity?.externalId ?? null,
    entityDocketId: row.docketEntityId,
    actorDocketId: row.actor?.docketActorId ?? null,
    actorSource: row.actor?.source ?? null,
    actorExternalId: row.actor?.externalId ?? null,
    actorName: row.actor?.displayName ?? null,
    detail: row.detail,
    row,
    reason,
  };
}

/** The health the newest status Update in the story set, if any. */
function healthOf(events: readonly SinceEvent[]): HubSinceStoryOut['health'] {
  for (const item of [...events].reverse()) {
    const detail = item.row.detail;
    if (item.kind !== 'status_change' || detail?.schema !== 'docket.state_change') continue;
    const state = detail.toState;
    if (state === 'on_track' || state === 'at_risk' || state === 'off_track') return state;
  }
  return null;
}

/** `text` trimmed, or null when it is missing or blank. */
function nonBlank(text: string | null | undefined): string | null {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/**
 * A story's headline: the first sentence of what happened most recently, in the event's own
 * words, without its full stop, cut at a word near {@link MAX_HEADLINE} characters.
 */
export function storyHeadline(summary: string | null, title: string): string {
  const lead = nonBlank(summary) ?? title.trim();
  const sentence = (lead.split(/(?<=[.!?])\s/)[0] ?? lead).trim().replace(/\.$/, '');
  if (sentence.length <= MAX_HEADLINE) return sentence;
  const cut = sentence.slice(0, MAX_HEADLINE);
  const atWord = cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut;
  return `${atWord.replace(/[,;:]$/, '')}…`;
}

/** Score a story by consequence; higher first. */
function consequence(story: Pick<HubSinceStoryOut, 'relevance' | 'health' | 'risk'>): number {
  const health = story.health ? HEALTH_WEIGHT[story.health] : 0;
  return RELEVANCE_WEIGHT[story.relevance] + health + (story.risk ? RISK_WEIGHT : 0);
}

/** Project one episode into its story. */
function toStory(
  episode: Episode<SinceEvent>,
  viewerActorIds: ReadonlySet<string>,
): z.input<typeof HubSinceStoryOut> {
  const shown = episode.minorOnly ? episode.allEvents : episode.visibleEvents;
  const newest = [...shown].reverse();
  const latest = newest[0] ?? episode.allEvents[episode.allEvents.length - 1];
  if (!latest) throw new Error('An episode always holds at least one event.');
  const relevance = episode.allEvents.reduce<StreamRelevance>(
    (best, item) => (RELEVANCE_WEIGHT[item.reason] > RELEVANCE_WEIGHT[best] ? item.reason : best),
    'followed',
  );
  const health = healthOf(episode.allEvents);
  const risk =
    health === 'at_risk' ||
    health === 'off_track' ||
    episode.allEvents.some((item) => RISK_KINDS.has(item.kind));
  return {
    key: episode.key,
    organizationId: latest.organizationId,
    subject: {
      kind: latest.row.entityKind,
      docketId: latest.row.docketEntityId,
      title: nonBlank(latest.row.entity?.title) ?? latest.row.title,
    },
    headline: storyHeadline(latest.row.summary, latest.row.title),
    relevance,
    health,
    risk,
    latestAt: latest.occurredAt,
    eventCount: episode.allEvents.length,
    events: newest
      .slice(0, MAX_STORY_EVENTS)
      .map((item) => toStreamEventOut(item.row, item.reason, viewerActorIds)),
  };
}

/** The caller's read marker, or null before their first read. */
async function seenThrough(userId: string): Promise<Date | null> {
  const [row] = await db
    .select({ seenThrough: hub.sinceSeenThrough })
    .from(hub)
    .where(eq(hub.userId, userId))
    .limit(1);
  return row?.seenThrough ?? null;
}

/**
 * Build what changed for the caller since they last looked.
 *
 * @param userId - The authenticated user.
 * @param limit - The most stories to return; `total` still counts all of them.
 * @param now - The current instant.
 */
export async function buildHubSince(
  userId: string,
  limit: number,
  now: Date,
): Promise<z.input<typeof HubSinceOut>> {
  const marker = await seenThrough(userId);
  const since = marker ?? new Date(now.getTime() - FIRST_LOOK_MS);
  const callers = await activeCallerActors(userId);
  const orgIds = new Set(callers.map((caller) => caller.organizationId));
  const viewerActorIds = new Set(callers.map((caller) => caller.id));
  const empty = {
    since: since.toISOString(),
    seenThrough: marker?.toISOString() ?? null,
    newest: null,
    eventCount: 0,
    items: [],
    total: 0,
  };
  if (orgIds.size === 0) return empty;

  const rows = await db
    .select({ row: event, reason: eventRecipient.reason })
    .from(eventRecipient)
    .innerJoin(event, eq(event.id, eventRecipient.eventId))
    .where(and(eq(eventRecipient.userId, userId), gt(eventRecipient.occurredAt, since)))
    .orderBy(desc(eventRecipient.occurredAt), desc(eventRecipient.eventId))
    .limit(MAX_EVENTS);
  // A membership that ended keeps its old recipient rows; only current workspaces count. The
  // caller's own actions are not news to them.
  const current = rows.filter(
    ({ row }) =>
      orgIds.has(row.organizationId) &&
      !(row.actor?.docketActorId && viewerActorIds.has(row.actor.docketActorId)),
  );
  const visibility = await buildTaskBearingEventVisibility(
    callers.map((caller) => ({ organizationId: caller.organizationId, actorId: caller.id })),
  );
  const visibleRowList = await visibility.filterStreamEvents(current.map(({ row }) => row));
  const unmutedRows = new Set(await filterMutedStreamRows(userId, visibleRowList));
  const events = current
    .filter(({ row }) => unmutedRows.has(row))
    .map(({ row, reason }) => toEpisodeEvent(row, reason));
  if (events.length === 0) return empty;

  const stories = groupSubjectEpisodes(events, (subjectKey) => `since:${subjectKey}`)
    .map((episode) => toStory(episode, viewerActorIds))
    .sort(
      (a, b) =>
        consequence(b) - consequence(a) ||
        b.eventCount - a.eventCount ||
        b.latestAt.localeCompare(a.latestAt) ||
        a.key.localeCompare(b.key),
    );
  const newest = events.reduce((max, item) => (item.occurredAt > max ? item.occurredAt : max), '');
  return {
    ...empty,
    newest,
    eventCount: events.length,
    items: stories.slice(0, limit),
    total: stories.length,
  };
}

/**
 * Move the caller's read marker forward to `through`, never backward and never past `now`.
 *
 * @returns The marker now stored.
 */
export async function markHubSinceSeen(userId: string, through: Date, now: Date): Promise<Date> {
  const target = through.getTime() > now.getTime() ? now : through;
  const [row] = await db
    .update(hub)
    .set({
      sinceSeenThrough: sql`greatest(coalesce(${hub.sinceSeenThrough}, ${target}), ${target})`,
    })
    .where(eq(hub.userId, userId))
    .returning({ seenThrough: hub.sinceSeenThrough });
  return row?.seenThrough ?? target;
}
