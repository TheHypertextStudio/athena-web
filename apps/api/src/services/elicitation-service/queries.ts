/**
 * `@docket/api` — read queries and wire serializers for persisted elicitations.
 *
 * @remarks
 * Joins `agent_elicitation` with `task` so callers always receive the linked task's title and
 * link target without a follow-up query.
 */
import type { ElicitationOut } from '@docket/athena/elicitation-api';
import { agentElicitation, db, task } from '@docket/db';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import { NotFoundError } from '../../error';
import { elicitationTaskHref, type ElicitationWithTask } from './types';

/**
 * Load one question addressed to a person, joined with its linked task title.
 *
 * @param elicitationId - Target elicitation id.
 * @param userId - Expected owner being asked.
 * @returns The elicitation row and task title.
 * @throws {NotFoundError} When the question does not exist or is not addressed to `userId`.
 */
export async function loadElicitation(
  elicitationId: string,
  userId: string,
): Promise<ElicitationWithTask> {
  const rows = await db
    .select({ row: agentElicitation, taskTitle: task.title })
    .from(agentElicitation)
    .innerJoin(task, eq(task.id, agentElicitation.taskId))
    .where(and(eq(agentElicitation.id, elicitationId), eq(agentElicitation.askedUserId, userId)))
    .limit(1);
  const found = rows[0];
  if (!found) throw new NotFoundError('Question not found');
  return found;
}

/**
 * Load every question currently addressed to a person.
 *
 * @remarks
 * Pending questions first and oldest-first within that, because the one that has been blocking
 * longest is the one that costs the most to keep ignoring. Recently settled questions follow so a
 * surface can show the answer that was just given without a second round trip.
 *
 * @param userId - The person being asked.
 * @param limit - How many rows to return.
 * @returns Elicitations ordered with pending deadlines first.
 */
export async function listElicitationsFor(
  userId: string,
  limit = 50,
): Promise<readonly ElicitationWithTask[]> {
  return db
    .select({ row: agentElicitation, taskTitle: task.title })
    .from(agentElicitation)
    .innerJoin(task, eq(task.id, agentElicitation.taskId))
    .where(eq(agentElicitation.askedUserId, userId))
    .orderBy(
      sql`case when ${agentElicitation.status} = 'pending' then 0 else 1 end`,
      asc(agentElicitation.expiresAt),
    )
    .limit(limit);
}

/**
 * Load the questions still waiting on a person, oldest first.
 *
 * @remarks
 * Hub Needs you lists these beside pending decisions, and Working now points at them from the
 * asking session, so both read this one query rather than filtering {@link listElicitationsFor}.
 *
 * @param userId - The person being asked.
 * @returns Pending elicitations with their task titles, oldest first.
 */
export async function pendingElicitationsFor(
  userId: string,
): Promise<readonly ElicitationWithTask[]> {
  return db
    .select({ row: agentElicitation, taskTitle: task.title })
    .from(agentElicitation)
    .innerJoin(task, eq(task.id, agentElicitation.taskId))
    .where(and(eq(agentElicitation.askedUserId, userId), eq(agentElicitation.status, 'pending')))
    .orderBy(asc(agentElicitation.createdAt), asc(agentElicitation.id));
}

/**
 * Load the questions attached to a set of sessions, for transcript rendering.
 *
 * @param sessionIds - Session identifiers to fetch questions for.
 * @returns Matching elicitations ordered chronologically.
 */
export async function elicitationsForSessions(
  sessionIds: readonly string[],
): Promise<readonly ElicitationWithTask[]> {
  if (sessionIds.length === 0) return [];
  return db
    .select({ row: agentElicitation, taskTitle: task.title })
    .from(agentElicitation)
    .innerJoin(task, eq(task.id, agentElicitation.taskId))
    .where(inArray(agentElicitation.sessionId, [...sessionIds]))
    .orderBy(asc(agentElicitation.createdAt));
}

/**
 * Serialize one question and its linked task for the API wire format.
 *
 * @param entry - Joined elicitation and task title.
 * @returns Wire DTO matching {@link ElicitationOut}.
 */
export function toElicitationOut(entry: ElicitationWithTask): ElicitationOut {
  const { row, taskTitle } = entry;
  return {
    id: row.id,
    sessionId: row.sessionId,
    task: {
      id: row.taskId,
      title: taskTitle,
      href: elicitationTaskHref(row.organizationId, row.taskId),
    },
    question: row.question,
    actionSummary: row.actionSummary,
    spec: row.spec,
    status: row.status,
    timeoutPolicy: row.timeoutPolicy,
    timeSensitive: row.timeSensitive,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    settledAt: row.settledAt ? row.settledAt.toISOString() : null,
    resolver: row.resolver,
    answer: row.answer ?? null,
    autoResolveReason: row.autoResolveReason,
    live: row.live,
  };
}
