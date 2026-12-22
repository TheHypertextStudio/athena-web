/** Ask Athena to propose further tasks for an event, beyond the ones its template made. */
import { agentSession, db, eventTaskGeneration, genId, sessionActivity } from '@docket/db';
import { eventTaskSubject } from '@docket/planning/event-tasks';
import { and, eq } from 'drizzle-orm';

import { admitAthenaGeneration } from '../../agent/async-runner';
import { EVENT_SUGGESTION_PREFIX } from '../../agent/event-suggestion-policy';
import { markProvenance } from '../../agent/provenance';
import { runSession } from '../../routes/agent-session-runner';
import { deferAfterResponse } from '../../lib/after-response';
import type { GenerationRow } from './generate';
import type { EventTaskOwner } from './templates';

/** The most of an event's description Athena is given. Invitations can carry pages of boilerplate. */
const MAX_DESCRIPTION = 2000;

/** What Athena is told about the event. */
export interface EventToSuggestFor {
  readonly title: string;
  readonly description: string | null;
  readonly location: string | null;
  readonly date: string;
}

type SessionRow = typeof agentSession.$inferSelect;

/** What Athena is asked to do. The event's own text is marked as not the person's words. */
function suggestionBrief(generation: GenerationRow, event: EventToSuggestFor): string {
  const [root] = generation.baselines.filter((row) => row.taskId === generation.rootTaskId);
  const existing = generation.baselines.map((row) => `- ${row.title}`).join('\n');
  const details = [
    event.title,
    event.location ? `Where: ${event.location}` : null,
    event.description ? event.description.slice(0, MAX_DESCRIPTION) : null,
  ].filter((part) => part !== null);
  return [
    `An event on my calendar on ${event.date} already has these tasks:\n${existing}`,
    'Suggest up to three more tasks that would make it go better, only where they are specific to this event. Read Docket first for anything related, and do not repeat a task that exists. If nothing useful is missing, say so and suggest nothing.',
    `Make one \`organize\` call with orgId ${generation.organizationId}. Its first item is the task "${root?.title ?? eventTaskSubject(event.title)}", exactly as named here, and each suggestion is a task whose parent is that item. Give every item, the first included, a withoutTemplateReason. Give each suggestion a short title that starts with a verb, a description with the concrete steps, and a dueDate.`,
    markProvenance(details.join('\n\n'), 'external_agent', 'Calendar'),
  ].join('\n\n');
}

/** Close a session that could not start, so it does not wait forever. */
async function giveUp(session: SessionRow): Promise<void> {
  await db
    .update(agentSession)
    .set({ status: 'failed', endedAt: new Date() })
    .where(and(eq(agentSession.id, session.id), eq(agentSession.status, 'pending')));
}

async function start(session: SessionRow): Promise<void> {
  try {
    const admission = await admitAthenaGeneration(session, { runnableStatuses: ['pending'] });
    if (admission.mode === 'sync')
      await runSession(session.contextOrganizationId ?? '', session.id);
  } catch (error) {
    await giveUp(session);
    throw error;
  }
}

/**
 * Start one Athena session for an event. Its suggestions arrive in Needs you.
 *
 * @remarks
 * The session runs after the calendar sync has finished, so a slow or missing model never delays
 * the sync or the template's own tasks. It is asked once per event: a failed attempt is not retried.
 */
export async function suggestEventTasks(
  owner: EventTaskOwner,
  generation: GenerationRow,
  event: EventToSuggestFor,
): Promise<void> {
  const session = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(agentSession)
      .values({
        executorKind: 'athena',
        ownerUserId: owner.userId,
        contextOrganizationId: owner.organizationId,
        kind: 'job',
        trigger: 'delegation',
        status: 'pending',
        initiatorId: owner.actorId,
        spawnLabel: `Suggest tasks for ${eventTaskSubject(event.title)}`,
        externalRunRef: `${EVENT_SUGGESTION_PREFIX}${genId()}`,
      })
      .returning();
    /* v8 ignore next -- @preserve defensive: insert always returns a row */
    if (!created) throw new Error('session insert returned no row');
    await tx.insert(sessionActivity).values({
      sessionId: created.id,
      type: 'response',
      body: { text: suggestionBrief(generation, event), author: 'user' },
    });
    await tx
      .update(eventTaskGeneration)
      .set({ sessionId: created.id })
      .where(eq(eventTaskGeneration.id, generation.id));
    return created;
  });
  deferAfterResponse('event-task-suggestions', () => start(session));
}
