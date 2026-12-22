/**
 * `@docket/api` — agent work handed back for review, for Hub Needs you.
 *
 * @remarks
 * An agent that closes a work-queue claim with `needs_review` leaves the Task started and posts its
 * summary there. The Task's assignee, or its creator when it has no assignee, is asked to check it.
 * The review stands until anything changes the Task after the submission (completing, cancelling,
 * reassigning, or editing it) or another claim takes it, which is the same rule that keeps the
 * Task out of the agent queue.
 */
import { actor, db, task, workClaim } from '@docket/db';
import { and, desc, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { z } from 'zod';

import type { HubNeedsYouReview } from '../contracts/hub-decisions';

/** A review before anything the caller did with it: see `services/needs-you/holds`. */
type ReviewItem = Omit<
  z.input<typeof HubNeedsYouReview>,
  'context' | 'contextUnavailable' | 'resources'
>;

/**
 * Work agents submitted for the caller to review, newest submission per Task.
 *
 * @param userId - The authenticated user.
 * @returns one item per Task still waiting for review.
 */
export async function reviewItemsFor(userId: string): Promise<ReviewItem[]> {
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
      summary: workClaim.summary,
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
        eq(workClaim.outcome, 'needs_review'),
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
  const items: ReviewItem[] = [];
  for (const row of rows) {
    if (seen.has(row.taskId) || !row.releasedAt) continue;
    seen.add(row.taskId);
    items.push({
      kind: 'review',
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
    });
  }
  return items;
}
