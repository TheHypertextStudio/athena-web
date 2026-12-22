/**
 * `@docket/api` — work agents handed back to a person, for Hub Needs you.
 *
 * @remarks
 * An agent that closes a work-queue claim with `needs_review` leaves the Task started and posts its
 * summary there. One that closes it with `blocked` and a reason has a question. The Task's
 * assignee, or its creator when it has no assignee, is asked to check the work or answer. A Task
 * that waits for another Task asks nobody.
 * The item stands until it is answered, or until anything changes the Task after the submission (completing, cancelling,
 * reassigning, or editing it) or another claim takes it, which is the same rule that keeps the
 * Task out of the agent queue.
 */
import { actor, db, task, workClaim } from '@docket/db';
import { and, desc, eq, gt, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { z } from 'zod';

import type { HubNeedsYouBlocked, HubNeedsYouReview } from '../contracts/hub-decisions';

/** The fields {@link ../services/needs-you/holds} adds. */
type HoldFields = 'context' | 'contextUnavailable' | 'resources';
type ReviewItem = Omit<z.input<typeof HubNeedsYouReview>, HoldFields>;
type BlockedItem = Omit<z.input<typeof HubNeedsYouBlocked>, HoldFields>;

/**
 * Work agents handed back to the caller to review or unblock, newest submission per Task.
 *
 * @param userId - The authenticated user.
 * @returns one item per Task still waiting on the caller.
 */
export async function handedBackItemsFor(userId: string): Promise<(ReviewItem | BlockedItem)[]> {
  const callerActors = db
    .select({ id: actor.id })
    .from(actor)
    .where(and(eq(actor.userId, userId), eq(actor.kind, 'human')));
  const claimant = alias(actor, 'claimant');
  const later = alias(workClaim, 'later_claim');
  const rows = await db
    .select({
      claimId: workClaim.id,
      releasedAt: workClaim.releasedAt,
      outcome: workClaim.outcome,
      summary: workClaim.summary,
      reason: workClaim.blockerReason,
      clientName: workClaim.clientName,
      taskId: task.id,
      organizationId: task.organizationId,
      title: task.title,
      claimantActorId: claimant.id,
      claimantName: claimant.displayName,
    })
    .from(workClaim)
    .innerJoin(task, eq(task.id, workClaim.taskId))
    .innerJoin(claimant, eq(claimant.id, workClaim.claimantActorId))
    .leftJoin(
      later,
      and(eq(later.taskId, workClaim.taskId), gt(later.claimedAt, workClaim.claimedAt)),
    )
    .where(
      and(
        or(
          eq(workClaim.outcome, 'needs_review'),
          and(
            eq(workClaim.outcome, 'blocked'),
            isNotNull(workClaim.blockerReason),
            isNull(workClaim.blockerTaskId),
            isNull(workClaim.blockerAnsweredAt),
          ),
        ),
        gt(workClaim.releasedAt, task.updatedAt),
        isNull(later.id),
        isNull(task.archivedAt),
        isNull(task.completedAt),
        isNull(task.canceledAt),
        or(
          inArray(task.assigneeId, callerActors),
          and(isNull(task.assigneeId), inArray(task.createdBy, callerActors)),
        ),
      ),
    )
    .orderBy(desc(workClaim.releasedAt));
  const seen = new Set<string>();
  const items: (ReviewItem | BlockedItem)[] = [];
  for (const row of rows) {
    if (seen.has(row.taskId) || !row.releasedAt) continue;
    seen.add(row.taskId);
    const shared = {
      claimId: row.claimId,
      organizationId: row.organizationId,
      agent: {
        actorId: row.claimantActorId,
        name: row.clientName ?? row.claimantName,
        spawnLabel: null,
      },
      task: { id: row.taskId, organizationId: row.organizationId, title: row.title },
      requestedAt: row.releasedAt.toISOString(),
      summary: row.summary,
    };
    items.push(
      row.outcome === 'blocked'
        ? { kind: 'blocked', reason: row.reason ?? '', ...shared }
        : { kind: 'review', ...shared },
    );
  }
  return items;
}
