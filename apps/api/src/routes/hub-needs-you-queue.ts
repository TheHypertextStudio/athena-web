/**
 * `@docket/api` — the items behind Hub Needs you, before what the caller did with them.
 *
 * @remarks
 * Decisions, questions, reviews and blockers are derived from their own records on every read. Deferring an
 * item or asking someone for context lives in `needs_you_hold` and is laid over this list by
 * {@link ../services/needs-you/holds}, so an item settled anywhere disappears here first and a hold
 * can never keep it alive.
 */
import { agentSession, db } from '@docket/db';
import { inArray } from 'drizzle-orm';
import type { z } from 'zod';

import type {
  HubNeedsYouBlocked,
  HubNeedsYouDecision,
  HubNeedsYouQuestion,
  HubNeedsYouRef,
  HubNeedsYouReview,
} from '../contracts/hub-decisions';
import { pendingElicitationsFor, toElicitationOut } from '../services/elicitation-service';
import { agentCard, buildHubDecisions, loadAgentNames } from './hub-decisions';
import { handedBackItemsFor } from './hub-reviews';

/** The fields added to an item after it is read. */
type HoldFields = 'context' | 'contextUnavailable' | 'resources';
/** One decision, question, review or blocker as its own records describe it. */
export type NeedsYouSourceItem =
  | Omit<z.input<typeof HubNeedsYouDecision>, HoldFields>
  | Omit<z.input<typeof HubNeedsYouQuestion>, HoldFields>
  | Omit<z.input<typeof HubNeedsYouReview>, HoldFields>
  | Omit<z.input<typeof HubNeedsYouBlocked>, HoldFields>;
type QuestionItem = Extract<NeedsYouSourceItem, { kind: 'question' }>;
type ElicitationEntry = Awaited<ReturnType<typeof pendingElicitationsFor>>[number];

/** The asking session's agent identity for each question. */
async function questionItems(entries: readonly ElicitationEntry[]): Promise<QuestionItem[]> {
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

/** The key a hold stores for the item a client named. */
export function needsYouRefKey(ref: HubNeedsYouRef): string {
  switch (ref.kind) {
    case 'decision':
      return `decision:${ref.sessionId}:${ref.proposalGroupId}`;
    case 'question':
      return `question:${ref.elicitationId}`;
    case 'review':
      return `review:${ref.claimId}`;
    case 'blocked':
      return `blocked:${ref.claimId}`;
    case 'context_request':
      return `context:${ref.requestId}`;
  }
}

/** The key a hold stores for one item in the queue. */
export function needsYouItemKey(item: NeedsYouSourceItem): string {
  if (item.kind === 'decision') return `decision:${item.sessionId}:${item.proposalGroupId}`;
  return item.kind === 'question' ? `question:${item.question.id}` : `${item.kind}:${item.claimId}`;
}

/** The Task an item is about, when there is one. */
export function needsYouTaskId(item: NeedsYouSourceItem): string | null {
  return item.kind === 'question' ? item.question.task.id : (item.task?.id ?? null);
}

/**
 * Everything waiting on one person, including items they set aside.
 *
 * @param userId - The person whose queue to read.
 * @returns decisions, questions, reviews, and blockers, unsorted.
 */
export async function loadNeedsYouItems(userId: string): Promise<NeedsYouSourceItem[]> {
  const [decisions, questions, handedBack] = await Promise.all([
    buildHubDecisions(userId),
    pendingElicitationsFor(userId).then(questionItems),
    handedBackItemsFor(userId),
  ]);
  return [
    ...decisions.map((decision) => ({ kind: 'decision' as const, ...decision })),
    ...questions,
    ...handedBack,
  ];
}
