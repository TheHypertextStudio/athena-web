/**
 * `@docket/api` — which open tasks the agent work queue may offer to an agent.
 *
 * @remarks
 * A task delegated to the agent or labeled {@link AGENT_READY_LABEL} is always offered. A
 * workspace whose `agent_pickup` is `unassigned` also offers tasks nobody has taken. These
 * conditions only choose tasks; `work-queue.ts` still checks claims, blockers, capabilities and
 * permission for every one of them.
 */
import { db, label, organization, task, taskLabel, workClaim, workStatus } from '@docket/db';
import { and, eq, exists, isNull, ne, not, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

/** The label that puts a task in every agent's queue without delegating it to one. */
export const AGENT_READY_LABEL = 'agent-ready';

/** The workspace's rule for tasks nobody delegated to an agent. */
type PickupRule = typeof organization.$inferSelect.agentPickup;

/** Read the workspace's pickup rule. */
export async function pickupRule(organizationId: string): Promise<PickupRule> {
  const [row] = await db
    .select({ rule: organization.agentPickup })
    .from(organization)
    .where(eq(organization.id, organizationId))
    .limit(1);
  return row?.rule ?? 'labeled';
}

/** The task says what to do beyond its title. */
const isDescribed = sql`coalesce(btrim(${task.description}), '') <> ''`;

/** Delegated to this agent, or labeled for any agent. */
function offeredToAgents(actorId: string): SQL | undefined {
  return or(
    eq(task.delegateId, actorId),
    exists(
      db
        .select({ one: sql`1` })
        .from(taskLabel)
        .innerJoin(label, eq(label.id, taskLabel.labelId))
        .where(and(eq(taskLabel.taskId, task.id), eq(label.name, AGENT_READY_LABEL))),
    ),
  );
}

/**
 * Nobody has taken the task: no assignee, no open subtasks, and either untouched or handed back
 * by an earlier claim.
 *
 * @remarks
 * A claim leaves its task started, and delegated when an agent principal made it. Without the
 * second case, a task whose claim expired would never be offered again.
 */
function isUntaken(): SQL | undefined {
  const subtask = alias(task, 'subtask');
  const untouched = and(
    isNull(task.delegateId),
    exists(
      db
        .select({ one: sql`1` })
        .from(workStatus)
        .where(and(eq(workStatus.id, task.statusId), ne(workStatus.category, 'started'))),
    ),
  );
  const handedBack = exists(
    db
      .select({ one: sql`1` })
      .from(workClaim)
      .where(
        and(
          eq(workClaim.taskId, task.id),
          or(isNull(task.delegateId), eq(workClaim.claimantActorId, task.delegateId)),
        ),
      ),
  );
  const openSubtask = exists(
    db
      .select({ one: sql`1` })
      .from(subtask)
      .where(
        and(
          eq(subtask.parentTaskId, task.id),
          isNull(subtask.completedAt),
          isNull(subtask.canceledAt),
          isNull(subtask.archivedAt),
        ),
      ),
  );
  return and(isNull(task.assigneeId), or(untouched, handedBack), not(openSubtask));
}

/** The tasks this workspace lets `actorId` be handed. */
export function mayPickUp(rule: PickupRule, actorId: string): SQL | undefined {
  const offered = offeredToAgents(actorId);
  return rule === 'unassigned' ? or(offered, and(isUntaken(), isDescribed)) : offered;
}

/** The untaken tasks left out of the queue only because they have no description. */
export function lacksOnlyDescription(actorId: string): SQL | undefined {
  const offered = offeredToAgents(actorId);
  // `is not true`, because comparing an absent delegate gives null rather than false.
  return and(isUntaken(), not(isDescribed), sql`(${offered}) is not true`);
}
