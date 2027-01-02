/**
 * `@docket/api` — work an agent handed back to a person, and what the person says to it.
 *
 * @remarks
 * An agent hands a task back in two ways: `needs_review` asks a person to check the work, and
 * `blocked` with a reason asks them a question. Either way the task stays out of the queue until
 * the person replies. A reply is a comment on the task that also travels to the next agent that
 * takes it: the answer to its question, or the changes the person wants. Accepting reviewed work
 * completes the task instead.
 */
import { canActor } from '@docket/authz';
import { actor, comment, db, task, workClaim } from '@docket/db';
import { and, desc, eq, exists, gt, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';

import type { ClaimedWork } from '../contracts/claimed-work';
import { CapabilityError, ConflictError, NotFoundError } from '../error';
import { authoredContent } from '../lib/provenance/authored-content';
import { projectCommentWrite } from '../routes/comments';
import { activeCallerActors } from '../routes/hub-helpers';
import { completeTask } from './complete-task';

const GONE = 'This item is no longer waiting on you';

/** One person's reply to work an agent handed back. */
export interface HandbackReply {
  readonly userId: string;
  readonly claimId: string;
  readonly answer: string;
}

/** What people replied to earlier claims on a task. */
export type ClaimReplies = Pick<ClaimedWork, 'answeredBlocker' | 'requestedChanges'>;

/**
 * Whether a closed claim asks a person something they have not replied to.
 *
 * @remarks
 * A blocker that names another task asks nobody: the dependency holds the task until that one
 * closes.
 */
export function awaitsReply(): SQL | undefined {
  return and(
    isNull(workClaim.blockerAnsweredAt),
    or(
      eq(workClaim.outcome, 'needs_review'),
      and(
        eq(workClaim.outcome, 'blocked'),
        isNotNull(workClaim.blockerReason),
        isNull(workClaim.blockerTaskId),
      ),
    ),
  );
}

/** Whether a task was handed back and nothing has happened to it since. */
export function isHandedBack(): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(workClaim)
      .where(
        and(eq(workClaim.taskId, task.id), awaitsReply(), gt(workClaim.releasedAt, task.updatedAt)),
      ),
  );
}

/** The newest reply of each kind on this task, for the agent that takes it next. */
export async function claimReplies(taskId: string): Promise<ClaimReplies> {
  const rows = await db
    .select({
      outcome: workClaim.outcome,
      reason: workClaim.blockerReason,
      summary: workClaim.summary,
      reply: workClaim.blockerAnswer,
      by: actor.displayName,
    })
    .from(workClaim)
    .leftJoin(actor, eq(actor.id, workClaim.blockerAnsweredBy))
    .where(and(eq(workClaim.taskId, taskId), isNotNull(workClaim.blockerAnsweredAt)))
    .orderBy(desc(workClaim.blockerAnsweredAt));
  const answered = rows.find((row) => row.outcome === 'blocked');
  const returned = rows.find((row) => row.outcome === 'needs_review');
  return {
    answeredBlocker: answered
      ? { reason: answered.reason ?? '', answer: answered.reply ?? '', answeredBy: answered.by }
      : null,
    requestedChanges: returned
      ? { summary: returned.summary, changes: returned.reply ?? '', requestedBy: returned.by }
      : null,
  };
}

/** The claim, and the person's own actor in its workspace when they may change its task. */
async function claimToSettle(userId: string, claimId: string) {
  const [claim] = await db.select().from(workClaim).where(eq(workClaim.id, claimId)).limit(1);
  const orgId = claim?.organizationId;
  const caller = (await activeCallerActors(userId)).find((row) => row.organizationId === orgId);
  if (!claim || !orgId || !caller) throw new NotFoundError(GONE);
  const resource = { kind: 'task' as const, id: claim.taskId, orgId };
  const grant = await canActor(caller.id, 'contribute', resource, db);
  if (!grant.allow) throw new CapabilityError('You cannot change this task');
  return { claim, actorId: caller.id };
}

/**
 * Reply to work an agent handed back, which puts its task back in the queue.
 *
 * @remarks
 * The reply is also posted on the task, under the person's name, so it stays with the work after
 * the claim is gone. The caller first checks that the claim is in this person's Needs you.
 *
 * @throws {ConflictError} When someone replied first.
 */
export async function replyToHandback({ userId, claimId, answer }: HandbackReply): Promise<void> {
  const { claim, actorId } = await claimToSettle(userId, claimId);
  const { organizationId, taskId } = claim;
  const post = await db.transaction(async (tx) => {
    const [answered] = await tx
      .update(workClaim)
      .set({ blockerAnswer: answer, blockerAnsweredBy: actorId, blockerAnsweredAt: new Date() })
      .where(and(eq(workClaim.id, claimId), isNull(workClaim.blockerAnsweredAt)))
      .returning({ id: workClaim.id });
    if (!answered) throw new ConflictError('Someone already answered this', 'already_answered');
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

/**
 * Accept work an agent submitted for review, which completes its task.
 *
 * @remarks
 * The caller first checks that the review is in this person's Needs you.
 */
export async function acceptHandback(userId: string, claimId: string): Promise<void> {
  const { claim, actorId } = await claimToSettle(userId, claimId);
  const [row] = await db.select().from(task).where(eq(task.id, claim.taskId)).limit(1);
  /* v8 ignore next -- @preserve defensive: the claim's foreign key cascades on task delete */
  if (!row) throw new NotFoundError(GONE);
  await completeTask(row, actorId);
}
