/**
 * `@docket/api` — which open tasks are free for an agent to start.
 *
 * @remarks
 * `next_work` and Lattice routing both choose work with these conditions, so a task one of them
 * would refuse is never started by the other.
 */
import {
  agentSession,
  athenaAssignment,
  db,
  label,
  task,
  taskDependency,
  taskLabel,
  workClaim,
} from '@docket/db';
import {
  and,
  asc,
  eq,
  exists,
  inArray,
  isNull,
  not,
  notExists,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { isHandedBack } from './work-queue-handback';

/**
 * Labels that name a capability a claimant must declare before it may take the task.
 *
 * @remarks
 * `lattice` marks work that needs a Lattice-connected machine (local models, a build host).
 */
export const CAPABILITY_LABELS = ['lattice'] as const;
/** The most candidates one search examines. */
const CANDIDATE_LIMIT = 50;

/** One open task as the database holds it. */
export type TaskRow = typeof task.$inferSelect;

/** The order agents take work in: priority, due date, then age. */
export function workOrder(): SQL[] {
  return [
    sql`case ${task.priority}
      when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end`,
    sql`${task.dueDate} asc nulls last`,
    asc(task.createdAt),
  ];
}

/**
 * Athena is working on the task, or waits for its owner to decide on the result.
 *
 * @remarks
 * An assignment stays active after its run fails or is canceled. That run left nothing to wait
 * for, so the task is free again.
 */
function heldByAthena(): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(athenaAssignment)
      .leftJoin(agentSession, eq(agentSession.id, athenaAssignment.activeSessionId))
      .where(
        and(
          eq(athenaAssignment.entityType, 'task'),
          eq(athenaAssignment.entityId, task.id),
          eq(athenaAssignment.status, 'active'),
          or(isNull(agentSession.id), notInArray(agentSession.status, ['failed', 'canceled'])),
        ),
      ),
  );
}

/** Another task that has to close first is still open. */
function hasOpenBlocker(): SQL {
  const blocker = alias(task, 'blocker');
  return exists(
    db
      .select({ one: sql`1` })
      .from(taskDependency)
      .innerJoin(blocker, eq(blocker.id, taskDependency.blockingTaskId))
      .where(
        and(
          eq(taskDependency.blockedTaskId, task.id),
          isNull(blocker.completedAt),
          isNull(blocker.canceledAt),
          isNull(blocker.archivedAt),
        ),
      ),
  );
}

/** Open, held by nobody, waiting for nothing. */
export function isFree(): SQL | undefined {
  return and(
    isNull(task.archivedAt),
    isNull(task.completedAt),
    isNull(task.canceledAt),
    notExists(
      db
        .select({ one: sql`1` })
        .from(workClaim)
        .where(and(eq(workClaim.taskId, task.id), isNull(workClaim.releasedAt))),
    ),
    not(heldByAthena()),
    not(hasOpenBlocker()),
    not(isHandedBack()),
  );
}

/** Tasks carrying a capability label this claimant did not declare. */
function lacksCapability(capabilities: readonly string[]): SQL {
  const missing = CAPABILITY_LABELS.filter((name) => !capabilities.includes(name));
  if (missing.length === 0) return sql`false`;
  return exists(
    db
      .select({ one: sql`1` })
      .from(taskLabel)
      .innerJoin(label, eq(label.id, taskLabel.labelId))
      .where(and(eq(taskLabel.taskId, task.id), inArray(label.name, missing))),
  );
}

/** What {@link candidateTasks} looks for. */
export interface CandidateSearch {
  readonly organizationId: string;
  /** Capability labels the claimant can serve, such as `lattice`. */
  readonly capabilities: readonly string[];
  /** Which free tasks the claimant may be offered. */
  readonly eligible: SQL | undefined;
}

/** Free tasks in one workspace that match `eligible`, best first. */
export async function candidateTasks(search: CandidateSearch): Promise<TaskRow[]> {
  return db
    .select()
    .from(task)
    .where(
      and(
        eq(task.organizationId, search.organizationId),
        isFree(),
        search.eligible,
        not(lacksCapability(search.capabilities)),
      ),
    )
    .orderBy(...workOrder())
    .limit(CANDIDATE_LIMIT);
}
