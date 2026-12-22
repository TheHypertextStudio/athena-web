/** Agent work-queue claims: which agent holds which task, and what it submitted. */
import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

import { genId } from '../id';
import { actor, organization } from './identity';
import { task } from './work';

/** How a claim ended; `null` while it is live. */
export const WORK_CLAIM_OUTCOMES = ['done', 'needs_review', 'blocked', 'expired'] as const;
/** One {@link WORK_CLAIM_OUTCOMES} value. */
export type WorkClaimOutcome = (typeof WORK_CLAIM_OUTCOMES)[number];

/**
 * One agent's hold on one task from the work queue (`next_work` / `submit_work`).
 *
 * @remarks
 * At most one live claim exists per task; the partial unique index is what makes two concurrent
 * `next_work` calls unable to take the same task. A claim with no activity for 30 minutes expires
 * and the task returns to the pool. The claimant is the caller's actor in the workspace plus,
 * when present, the OAuth client and activity-session key it worked under, so two agent sessions
 * of one person hold separate claims.
 */
export const workClaim = pgTable(
  'work_claim',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    taskId: text('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    claimantActorId: text('claimant_actor_id')
      .notNull()
      .references(() => actor.id, { onDelete: 'cascade' }),
    clientId: text('client_id'),
    clientName: text('client_name'),
    sessionKey: text('session_key'),
    claimedAt: timestamp('claimed_at', { withTimezone: true }).notNull().defaultNow(),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).notNull().defaultNow(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    outcome: text('outcome').$type<WorkClaimOutcome>(),
    summary: text('summary'),
    blockerReason: text('blocker_reason'),
    /** The task this one waits for, when that is what blocks it. Nobody is asked about it. */
    blockerTaskId: text('blocker_task_id').references(() => task.id, { onDelete: 'set null' }),
    /**
     * What a person replied: the answer to `blockerReason`, or for `needs_review` the changes they
     * want. The task is back in the queue once it is set.
     */
    blockerAnswer: text('blocker_answer'),
    blockerAnsweredBy: text('blocker_answered_by').references(() => actor.id, {
      onDelete: 'set null',
    }),
    blockerAnsweredAt: timestamp('blocker_answered_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('work_claim_live_task_uq')
      .on(t.taskId)
      .where(sql`${t.releasedAt} is null`),
    index('work_claim_claimant_idx').on(t.claimantActorId, t.releasedAt),
    index('work_claim_review_idx').on(t.organizationId, t.outcome),
    check(
      'work_claim_outcome_check',
      sql`${t.outcome} is null or ${t.outcome} in ('done', 'needs_review', 'blocked', 'expired')`,
    ),
    check(
      'work_claim_released_outcome_check',
      sql`(${t.releasedAt} is null) = (${t.outcome} is null)`,
    ),
    check(
      'work_claim_blocker_answer_check',
      sql`(${t.blockerAnswer} is null) = (${t.blockerAnsweredAt} is null)`,
    ),
  ],
);
