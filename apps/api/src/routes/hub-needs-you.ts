/**
 * `@docket/api` — Hub Needs you: everything waiting on the caller's decision or answer.
 *
 * @remarks
 * One queue across the caller's personal Athena and every workspace they belong to: pending
 * proposal groups they can decide ({@link buildHubDecisions}) and agent questions addressed to
 * them ({@link pendingElicitationsFor}), and agent work handed back for review
 * ({@link reviewItemsFor}). Before this read, decisions and questions reached
 * clients through separate surfaces (`/hub/decisions`, `/hub/today` approvals, the elicitation
 * list, and an "asks you" line in Working now), so every client rebuilt its own idea of what was
 * waiting. Acting stays on the existing routes, so each action keeps one code path.
 */
import { agentSession, db } from '@docket/db';
import { inArray } from 'drizzle-orm';
import type { z } from 'zod';

import type { HubNeedsYouItem, HubNeedsYouOut } from '../contracts/hub-decisions';
import { pendingElicitationsFor, toElicitationOut } from '../services/elicitation-service';
import { agentCard, buildHubDecisions, loadAgentNames } from './hub-decisions';
import { reviewItemsFor } from './hub-reviews';

type Item = z.input<typeof HubNeedsYouItem>;
type ElicitationEntry = Awaited<ReturnType<typeof pendingElicitationsFor>>[number];

/** The asking session's agent identity for each question. */
async function questionItems(entries: readonly ElicitationEntry[]): Promise<Item[]> {
  if (entries.length === 0) return [];
  const sessions = await db
    .select({
      id: agentSession.id,
      agentId: agentSession.agentId,
      spawnLabel: agentSession.spawnLabel,
    })
    .from(agentSession)
    .where(inArray(agentSession.id, [...new Set(entries.map((entry) => entry.row.sessionId))]));
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const agents = await loadAgentNames([
    ...new Set(sessions.flatMap((session) => (session.agentId ? [session.agentId] : []))),
  ]);
  return entries.map((entry) => {
    const session = byId.get(entry.row.sessionId) ?? { agentId: null, spawnLabel: null };
    return {
      kind: 'question',
      organizationId: entry.row.organizationId,
      agent: agentCard(session, agents),
      requestedAt: entry.row.createdAt.toISOString(),
      question: toElicitationOut(entry),
    };
  });
}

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
  return item.kind === 'question' ? item.question.id : item.claimId;
}

/**
 * Build the caller's Needs you queue.
 *
 * @param userId - The authenticated user.
 * @param limit - The most items to return; `total` still counts all of them.
 * @returns Decisions, questions, and reviews waiting on the caller, in {@link compareNeedsYou} order.
 */
export async function buildHubNeedsYou(
  userId: string,
  limit: number,
): Promise<z.input<typeof HubNeedsYouOut>> {
  const [decisions, questions, reviews] = await Promise.all([
    buildHubDecisions(userId),
    pendingElicitationsFor(userId).then(questionItems),
    reviewItemsFor(userId),
  ]);
  const items: Item[] = [
    ...decisions.map((decision) => ({ kind: 'decision' as const, ...decision })),
    ...questions,
    ...reviews,
  ].sort(compareNeedsYou);
  return { items: items.slice(0, limit), total: items.length };
}

/**
 * The Tasks the caller's Needs you items are about, for Today's approvals pane, so Today and Needs
 * you can never disagree about what is waiting.
 *
 * @param userId - The authenticated user.
 */
export async function needsYouTaskIds(userId: string): Promise<string[]> {
  const { items } = await buildHubNeedsYou(userId, Number.MAX_SAFE_INTEGER);
  const ids = items.flatMap((item) => {
    if (item.kind === 'question') return [item.question.task.id];
    if (item.kind === 'review') return [item.task.id];
    return item.task ? [item.task.id] : [];
  });
  return [...new Set(ids)];
}
