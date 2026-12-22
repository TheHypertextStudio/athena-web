/** `@docket/api` — add a dependency between two tasks, with its activity and change set. */
import { taskDependency, type db, type task } from '@docket/db';
import type { TaskActivityChange } from '@docket/connections/activity-contract';
import { and, eq } from 'drizzle-orm';

import { CycleError } from '../error';
import { insertAuditEvents } from '../lib/provenance/audit-events';
import { recordTaskDependency } from '../lib/provenance/task-change-sets';
import { serializableTx } from '../lib/serializable-tx';
import { taskActivityRows } from '../lib/task-audit';
import { wouldCreateCycle } from '../routes/task-helpers';

/** An open database transaction. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type TaskRow = typeof task.$inferSelect;

/** One endpoint's activity entry for a dependency edge. */
export interface DependencyActivity {
  readonly taskId: string;
  readonly title: string;
  readonly change: TaskActivityChange;
}

/** A dependency to add, and who adds it. */
export interface NewTaskDependency {
  readonly orgId: string;
  readonly actorId: string;
  /** The task that must finish first. */
  readonly blocking: TaskRow;
  /** The task that waits. */
  readonly blocked: TaskRow;
}

/** Write the activity rows for both endpoints of a dependency edge through its transaction. */
export async function writeDependencyActivity(
  tx: Tx,
  tool: string,
  orgId: string,
  actorId: string,
  activity: readonly DependencyActivity[],
): Promise<void> {
  await insertAuditEvents(
    tx,
    tool,
    activity.flatMap((entry) =>
      taskActivityRows({
        organizationId: orgId,
        taskId: entry.taskId,
        title: entry.title,
        actorId,
        changes: [entry.change],
      }),
    ),
  );
}

/** What each end of a new edge says in its activity. */
function addedActivity({ blocking, blocked }: NewTaskDependency): DependencyActivity[] {
  const change = (to: string) => ({ field: 'dependency', label: 'Dependency', from: null, to });
  return [
    { taskId: blocking.id, title: blocking.title, change: change(`Blocks ${blocked.title}`) },
    { taskId: blocked.id, title: blocked.title, change: change(`Blocked by ${blocking.title}`) },
  ];
}

/**
 * Make one task wait for another.
 *
 * @remarks
 * The duplicate check, the acyclic reachability check, and the insert run in one SERIALIZABLE
 * transaction (data-model §7.4): READ COMMITTED lets two concurrent inserts of A→B and B→A each
 * pass the guard and both commit, producing a 2-cycle. The caller checks that the actor may change
 * both tasks.
 *
 * @returns false when the edge was already there.
 * @throws {CycleError} When the blocking task already waits for the blocked one.
 */
export async function addTaskDependency(edge: NewTaskDependency): Promise<boolean> {
  const { orgId, actorId } = edge;
  const blockingTaskId = edge.blocking.id;
  const blockedTaskId = edge.blocked.id;
  return serializableTx(async (tx) => {
    const existing = await tx
      .select({ id: taskDependency.blockedTaskId })
      .from(taskDependency)
      .where(
        and(
          eq(taskDependency.blockingTaskId, blockingTaskId),
          eq(taskDependency.blockedTaskId, blockedTaskId),
          eq(taskDependency.organizationId, orgId),
        ),
      )
      .limit(1);
    if (existing[0]) return false;
    if (await wouldCreateCycle(tx, orgId, blockingTaskId, blockedTaskId)) throw new CycleError();
    await tx
      .insert(taskDependency)
      .values({ blockingTaskId, blockedTaskId, organizationId: orgId });
    await writeDependencyActivity(tx, 'add_dependency', orgId, actorId, addedActivity(edge));
    await recordTaskDependency(tx, {
      orgId,
      actorId,
      blockingTaskId,
      blockedTaskId,
      linked: true,
    });
    return true;
  });
}
