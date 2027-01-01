/**
 * `@docket/api` — resolve or create the task an elicitation exists to implement.
 *
 * @remarks
 * `agent_elicitation.task_id` is `NOT NULL`. When a session or its parent dispatcher already owns
 * a task, the question attaches there; otherwise a new task is created in the session's workspace
 * (falling back to the owner's personal workspace) and linked back onto the session.
 */
import { actor, agentSession, db, task } from '@docket/db';
import { and, asc, eq } from 'drizzle-orm';

import { ConflictError } from '../../error';
import { resolveLandingTarget } from '../../lib/task-landing';
import { ownerActorIn } from '../../routes/agent-dispatch';
import { insertElicitationTask } from '../elicitation-task';
import type { ElicitationTaskHome, SessionRow } from './types';

/** The workspace a session's question is attributed to, if any. */
function sessionOrganizationId(session: SessionRow): string | null {
  return session.organizationId ?? session.contextOrganizationId ?? null;
}

/**
 * Find the oldest active human membership for an owner when their session has no workspace focus.
 *
 * @remarks
 * Every Docket person has at least one personal workspace created during onboarding, so this is
 * a fallback rather than a guess. Returns `null` only for an account with no active membership.
 */
async function personalWorkspaceOf(ownerUserId: string): Promise<string | null> {
  const rows = await db
    .select({ organizationId: actor.organizationId })
    .from(actor)
    .where(and(eq(actor.userId, ownerUserId), eq(actor.kind, 'human'), eq(actor.status, 'active')))
    .orderBy(asc(actor.createdAt))
    .limit(1);
  return rows[0]?.organizationId ?? null;
}

/** Read the workspace an existing task lives in. */
async function taskHome(taskId: string): Promise<ElicitationTaskHome> {
  const rows = await db
    .select({ organizationId: task.organizationId })
    .from(task)
    .where(eq(task.id, taskId))
    .limit(1);
  const organizationId = rows[0]?.organizationId;
  if (!organizationId) throw new ConflictError('That work no longer exists.');
  return { taskId, organizationId };
}

/** Attach a child session to its parent session's task when one already exists. */
async function inheritParentTask(
  sessionId: string,
  parentSessionId: string,
): Promise<ElicitationTaskHome | null> {
  const parents = await db
    .select({ taskId: agentSession.taskId })
    .from(agentSession)
    .where(eq(agentSession.id, parentSessionId))
    .limit(1);
  const parentTaskId = parents[0]?.taskId;
  if (!parentTaskId) return null;
  await db.update(agentSession).set({ taskId: parentTaskId }).where(eq(agentSession.id, sessionId));
  return taskHome(parentTaskId);
}

/**
 * Find or create the task one question exists to implement.
 *
 * @remarks
 * Walks the session's own task, then its parent session's — a spawned agent asking a question is
 * asking about the work its dispatcher created — and only creates a new task when neither exists.
 * The created task is titled with the *action* being authorized rather than the question, because
 * the task is the work, and "Which channel?" is not work.
 *
 * @param session - The asking session.
 * @param actionSummary - The action the answer authorizes; becomes the task title if one is made.
 * @param question - The question, kept as the created task's description.
 * @returns The task id and workspace the elicitation will reference.
 * @throws {ConflictError} When there is no workspace or team to create a task in.
 */
export async function ensureElicitationTask(
  session: SessionRow,
  actionSummary: string,
  question: string,
): Promise<ElicitationTaskHome> {
  if (session.taskId) return taskHome(session.taskId);

  if (session.parentSessionId) {
    const inherited = await inheritParentTask(session.id, session.parentSessionId);
    if (inherited) return inherited;
  }

  const ownerUserId = session.ownerUserId;
  // A conversation opened with no workspace focus still has to be able to file the work a question
  // implements, so fall back to the person's own workspace. Without this, the very first question
  // in a fresh conversation would be refused for a reason that is not the person's problem.
  const organizationId =
    sessionOrganizationId(session) ?? (ownerUserId ? await personalWorkspaceOf(ownerUserId) : null);
  if (!organizationId || !ownerUserId) {
    throw new ConflictError(
      'This work has no workspace to track a task in yet.',
      'needs_workspace',
    );
  }
  const actorId = await ownerActorIn(ownerUserId, organizationId);
  if (!actorId)
    throw new ConflictError(
      'This work has no workspace to track a task in yet.',
      'needs_workspace',
    );
  const landing = await resolveLandingTarget(organizationId, actorId);
  if (!landing)
    throw new ConflictError('This workspace has no team to file work into yet.', 'no_team');

  const taskId = await insertElicitationTask({
    organizationId,
    actorId,
    landing,
    actionSummary,
    question,
  });

  // The session now points at the task its question implements. It deliberately does NOT upgrade
  // `work_linkage` to `'task'`: that claim belongs to the dispatcher alone (asserted by
  // `tests/agent/athena-architecture.test.ts`), and a question is not an admission of work — the
  // task exists so the answer has somewhere to live, not because this session was dispatched.
  await db.update(agentSession).set({ taskId }).where(eq(agentSession.id, session.id));
  return { taskId, organizationId };
}
