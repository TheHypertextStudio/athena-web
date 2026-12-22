/**
 * `@docket/api` — what happens to a task an agent submitted as `blocked`.
 *
 * @remarks
 * A blocker is one of two things. When the agent names another task, the task waits for it through
 * an ordinary dependency and comes back by itself when that task closes. Otherwise the reason is a
 * question for a person: it waits in Needs you, and the answer puts the task back in the queue and
 * travels with it to the next agent.
 */
import { canActor } from '@docket/authz';
import { actor, comment, db, task, workClaim } from '@docket/db';
import { and, desc, eq, exists, gt, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';

import type { AnsweredBlocker } from '../contracts/claimed-work';
import { CapabilityError, ConflictError, NotFoundError, ValidationError } from '../error';
import { authoredContent } from '../lib/provenance/authored-content';
import { projectCommentWrite } from '../routes/comments';
import { activeCallerActors } from '../routes/hub-helpers';
import { assertTaskCapability, buildTaskViewFilter, loadTask } from '../routes/task-helpers';
import { addTaskDependency } from './task-dependency';

type TaskRow = typeof task.$inferSelect;

/** The task a claim blocks, the one it names, and who says so. */
export interface NamedBlocker {
  readonly organizationId: string;
  readonly actorId: string;
  readonly blocked: TaskRow;
  readonly blockerTaskId: string;
}

/** One person's answer to a blocked claim. */
export interface BlockerAnswer {
  readonly userId: string;
  readonly claimId: string;
  readonly answer: string;
}

/**
 * Whether a task was handed back and nothing has happened to it since.
 *
 * @remarks
 * A blocker that names another task never holds the task here: the dependency does that until the
 * other task closes.
 */
export function isHandedBack(): SQL {
  const waitsForPerson = and(
    eq(workClaim.outcome, 'blocked'),
    isNotNull(workClaim.blockerReason),
    isNull(workClaim.blockerTaskId),
    isNull(workClaim.blockerAnsweredAt),
  );
  return exists(
    db
      .select({ one: sql`1` })
      .from(workClaim)
      .where(
        and(
          eq(workClaim.taskId, task.id),
          or(eq(workClaim.outcome, 'needs_review'), waitsForPerson),
          gt(workClaim.releasedAt, task.updatedAt),
        ),
      ),
  );
}

/**
 * Make a claimed task wait for the task that blocks it.
 *
 * @throws {NotFoundError} When the claimant cannot see the named task.
 * @throws {ValidationError} When it names itself or a task that is already closed.
 * @throws {CycleError} When the named task already waits for this one.
 */
export async function waitForTask(blocker: NamedBlocker): Promise<void> {
  const { organizationId: orgId, actorId, blocked, blockerTaskId } = blocker;
  const blocking = await loadTask(orgId, blockerTaskId);
  const canView = await buildTaskViewFilter(orgId, actorId);
  if (!canView(blocking)) throw new NotFoundError('Task not found');
  const path = ['blockerTaskId'];
  if (blocking.id === blocked.id) {
    throw new ValidationError([{ message: 'A task cannot block itself', path }]);
  }
  if (blocking.completedAt !== null || blocking.canceledAt !== null) {
    throw new ValidationError([{ message: 'That task is already closed', path }]);
  }
  await assertTaskCapability(orgId, actorId, blocking, 'contribute');
  await addTaskDependency({ orgId, actorId, blocking, blocked });
}

/** The newest answer to a blocker on this task, for the agent that takes it next. */
export async function answeredBlocker(taskId: string): Promise<AnsweredBlocker | null> {
  const [row] = await db
    .select({
      reason: workClaim.blockerReason,
      answer: workClaim.blockerAnswer,
      answeredBy: actor.displayName,
    })
    .from(workClaim)
    .leftJoin(actor, eq(actor.id, workClaim.blockerAnsweredBy))
    .where(and(eq(workClaim.taskId, taskId), isNotNull(workClaim.blockerAnsweredAt)))
    .orderBy(desc(workClaim.blockerAnsweredAt))
    .limit(1);
  if (!row?.answer) return null;
  return { reason: row.reason ?? '', answer: row.answer, answeredBy: row.answeredBy };
}

/** The person's own actor in the claim's workspace, when they may change its task. */
async function answeringActor(userId: string, claim: typeof workClaim.$inferSelect) {
  const { organizationId: orgId, taskId } = claim;
  const caller = (await activeCallerActors(userId)).find((row) => row.organizationId === orgId);
  if (!caller) throw new NotFoundError('This item is no longer waiting on you');
  const grant = await canActor(caller.id, 'contribute', { kind: 'task', id: taskId, orgId }, db);
  if (!grant.allow) throw new CapabilityError('You cannot change this task');
  return caller.id;
}

/**
 * Answer a blocked claim, which puts its task back in the queue.
 *
 * @remarks
 * The answer is also posted on the task, under the person's name, so it stays with the work after
 * the claim is gone. The caller first checks that the claim is in this person's Needs you.
 *
 * @throws {ConflictError} When someone answered first.
 */
export async function answerBlocker({ userId, claimId, answer }: BlockerAnswer): Promise<void> {
  const [claim] = await db.select().from(workClaim).where(eq(workClaim.id, claimId)).limit(1);
  if (!claim) throw new NotFoundError('This item is no longer waiting on you');
  const actorId = await answeringActor(userId, claim);
  const { organizationId, taskId } = claim;
  const post = await db.transaction(async (tx) => {
    const [answered] = await tx
      .update(workClaim)
      .set({ blockerAnswer: answer, blockerAnsweredBy: actorId, blockerAnsweredAt: new Date() })
      .where(and(eq(workClaim.id, claimId), isNull(workClaim.blockerAnsweredAt)))
      .returning({ id: workClaim.id });
    if (!answered) throw new ConflictError('Someone already answered this');
    const [row] = await tx
      .insert(comment)
      .values({
        organizationId,
        ...authoredContent(actorId, 'comment'),
        subjectType: 'task',
        subjectId: taskId,
        body: answer,
        createdBy: actorId,
      })
      .returning();
    /* v8 ignore next -- @preserve defensive: insert always returns a row */
    if (!row) throw new Error('comment insert returned no row');
    return row;
  });
  await projectCommentWrite(organizationId, post);
}
