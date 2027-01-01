/**
 * `@docket/api` — what a person did with their Needs you items, laid over the live queue.
 *
 * @remarks
 * A hold hides an item in two cases: it was deferred and the time has not come, or context was
 * asked for and is still on its way. Every hidden item has an instant at which it returns, so
 * nothing can be set aside and forgotten. Athena's context is read from its session here rather
 * than copied when it finishes, so there is no completion hook to miss.
 */
import { actor, agentSession, db, needsYouHold, sessionActivity } from '@docket/db';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import type { z } from 'zod';

import type {
  HubNeedsYouContext,
  HubNeedsYouContextRequest,
  HubNeedsYouItem,
} from '../../contracts/hub-decisions';
import {
  needsYouItemKey,
  type NeedsYouSourceItem,
  needsYouTaskId,
} from '../../routes/hub-needs-you-queue';
import { taskPages, taskResources } from './resources';

type Item = z.input<typeof HubNeedsYouItem>;
type ContextRequest = z.input<typeof HubNeedsYouContextRequest>;
type Context = z.input<typeof HubNeedsYouContext>;
type HoldRow = typeof needsYouHold.$inferSelect;

/** Holds untouched for this long belong to items nobody is waiting on any more. */
const HOLD_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** Session states after which Athena will add nothing more. */
const SETTLED = new Set(['completed', 'failed', 'canceled']);
/** A Markdown link to a web page: `[title](https://…)`. */
const MARKDOWN_LINK = /\[([^\]\n]{1,300})\]\((https?:\/\/[^\s)]{1,2000})\)/g;

/** One hold with whatever context it has produced so far. */
interface LoadedHold {
  readonly row: HoldRow;
  readonly context: Context | null;
  /** Athena finished, with or without an answer. */
  readonly settled: boolean;
}

/** The web links a summary cites, first mention first. */
export function citedSources(summary: string): Context['sources'] {
  const byUrl = new Map<string, string>();
  for (const [, title, url] of summary.matchAll(MARKDOWN_LINK)) {
    if (title && url && !byUrl.has(url)) byUrl.set(url, title);
  }
  return [...byUrl].map(([url, title]) => ({ title, url }));
}

/** Each settled session's closing message from Athena, keyed by session id. */
async function loadAthenaAnswers(
  sessionIds: readonly string[],
): Promise<Map<string, { readonly text: string; readonly at: Date }>> {
  if (sessionIds.length === 0) return new Map();
  const text = sql<string>`btrim(${sessionActivity.body}->>'text')`;
  const rows = await db
    .selectDistinctOn([sessionActivity.sessionId], {
      sessionId: sessionActivity.sessionId,
      text,
      at: sessionActivity.createdAt,
    })
    .from(sessionActivity)
    .where(
      and(
        inArray(sessionActivity.sessionId, [...sessionIds]),
        eq(sessionActivity.type, 'response'),
        sql`${sessionActivity.body}->>'author' = 'athena'`,
        sql`nullif(${text}, '') IS NOT NULL`,
      ),
    )
    .orderBy(sessionActivity.sessionId, desc(sessionActivity.createdAt), desc(sessionActivity.id));
  return new Map(rows.map((row) => [row.sessionId, { text: row.text, at: row.at }]));
}

/** The caller's holds, keyed by item. */
async function loadHolds(userId: string): Promise<Map<string, LoadedHold>> {
  const rows = await db
    .select({
      hold: needsYouHold,
      sessionStatus: agentSession.status,
      memberName: actor.displayName,
    })
    .from(needsYouHold)
    .leftJoin(agentSession, eq(agentSession.id, needsYouHold.sessionId))
    .leftJoin(actor, eq(actor.id, needsYouHold.askedActorId))
    .where(eq(needsYouHold.ownerUserId, userId));
  const finished = rows.flatMap((row) =>
    row.hold.sessionId && row.sessionStatus === 'completed' ? [row.hold.sessionId] : [],
  );
  const answers = await loadAthenaAnswers(finished);
  return new Map(
    rows.map(({ hold, sessionStatus, memberName }) => {
      const athena = hold.sessionId ? answers.get(hold.sessionId) : undefined;
      const summary = hold.answer ?? athena?.text;
      const at = hold.answeredAt ?? athena?.at;
      const context =
        summary && at
          ? {
              from: { actorId: hold.askedActorId, name: memberName ?? 'Athena' },
              summary,
              at: at.toISOString(),
              sources: citedSources(summary),
            }
          : null;
      const settled = sessionStatus !== null && SETTLED.has(sessionStatus);
      return [hold.itemKey, { row: hold, context, settled }];
    }),
  );
}

/** Whether context is still on its way. */
function awaitingContext(hold: LoadedHold, now: Date): boolean {
  const { waitUntil } = hold.row;
  return !hold.context && !hold.settled && waitUntil !== null && waitUntil > now;
}

/** Whether a hold keeps its item out of the queue. */
function hides(hold: LoadedHold, now: Date): boolean {
  const { deferredUntil } = hold.row;
  return (deferredUntil !== null && deferredUntil > now) || awaitingContext(hold, now);
}

/** Whether context was asked for and did not come. Bringing an item back early is not a failure. */
function contextUnavailable(hold: LoadedHold, now: Date): boolean {
  if (hold.context || hold.row.contextTarget === null) return false;
  return hold.settled || (hold.row.waitUntil !== null && hold.row.waitUntil <= now);
}

/**
 * Drop the items the caller set aside, and add gathered context and the Task's resources to the rest.
 *
 * @param userId - Whose queue this is.
 * @param sources - Their live decisions, questions, and reviews.
 * @param requests - Other people's requests for their context.
 * @param now - The instant to judge holds against.
 * @returns the items to show, unsorted.
 */
export async function applyNeedsYouHolds(
  userId: string,
  sources: readonly NeedsYouSourceItem[],
  requests: readonly ContextRequest[],
  now: Date,
): Promise<Item[]> {
  const holds = await loadHolds(userId);
  const shown = (key: string): boolean => {
    const hold = holds.get(key);
    return !hold || !hides(hold, now);
  };
  const waiting = sources.filter((item) => shown(needsYouItemKey(item)));
  const taskIds = waiting.flatMap((item) => needsYouTaskId(item) ?? []);
  const [resources, pages] = await Promise.all([taskResources(taskIds), taskPages(taskIds)]);
  return [
    ...waiting.map((item): Item => {
      const hold = holds.get(needsYouItemKey(item));
      return {
        ...item,
        context: hold?.context ?? null,
        contextUnavailable: hold ? contextUnavailable(hold, now) : false,
        resources: [...(resources.get(needsYouTaskId(item) ?? '') ?? [])],
        pages: [...(pages.get(needsYouTaskId(item) ?? '') ?? [])],
        deferCount: hold?.row.deferCount ?? 0,
      };
    }),
    ...requests
      .filter((request) => shown(`context:${request.requestId}`))
      .map((request) => ({
        ...request,
        deferCount: holds.get(`context:${request.requestId}`)?.row.deferCount ?? 0,
      })),
  ];
}

/** Delete holds nobody has touched for a month. */
export async function sweepNeedsYouHolds(now: Date): Promise<number> {
  const removed = await db
    .delete(needsYouHold)
    .where(lt(needsYouHold.updatedAt, new Date(now.getTime() - HOLD_RETENTION_MS)))
    .returning({ id: needsYouHold.id });
  return removed.length;
}
