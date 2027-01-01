/**
 * `@docket/api` — the one rule for whether a Task is blocked.
 *
 * @remarks
 * Lists, Today, the agent work queue and the work graph all ask this question. They read it from
 * here so that the same Task never shows as blocked in one place and free in another.
 *
 * A Task is blocked when it is open and either of these holds:
 *
 * 1. Another open Task blocks it directly.
 * 2. A Task it is a subtask of, at any depth, is blocked by another open Task.
 *
 * Open means not completed, not canceled and not archived. A closed blocker blocks nothing.
 *
 * The second case has one exception. A parent's blocker does not pass down when that blocker is
 * itself waiting on the parent or on work inside it. Otherwise a parent that is blocked by one of
 * its own subtasks would block that subtask too, and none of them could ever start.
 */
import { task, type Database } from '@docket/db';
import { inArray, sql, type SQL } from 'drizzle-orm';

/**
 * Whether the Task with the given id is blocked, as a correlated SQL predicate.
 *
 * @param taskId - A Task id column from the surrounding query, qualified by its table or alias.
 */
export function taskIsBlockedSql(taskId: SQL): SQL {
  // `lineage` is the Task and the open Tasks above it. `ahead` is everything a blocker waits on,
  // following both its blockers and its parents, and is only read for a blocker found on a parent.
  return sql`exists (
    with recursive lineage(id, parent_task_id, inherited) as (
      select own.id, own.parent_task_id, false from task own
      where own.id = ${taskId} and ${isOpen('own')}
      union
      select above.id, above.parent_task_id, true
      from lineage below join task above on above.id = below.parent_task_id
      where ${isOpen('above')}
    )
    select 1 from lineage
    join task_dependency waits on waits.blocked_task_id = lineage.id
    join task blocker on blocker.id = waits.blocking_task_id and ${isOpen('blocker')}
    where not lineage.inherited or not exists (
      with recursive ahead(id) as (
        select blocker.id
        union
        select step.id from ahead
        join task waiting on waiting.id = ahead.id
        cross join lateral (
          select earlier.id from task_dependency link
          join task earlier on earlier.id = link.blocking_task_id and ${isOpen('earlier')}
          where link.blocked_task_id = waiting.id
          union all
          select container.id from task container
          where container.id = waiting.parent_task_id and ${isOpen('container')}
        ) step
      )
      select 1 from ahead where ahead.id = lineage.id
    )
  )`;
}

/**
 * {@link taskIsBlockedSql} for a query that reads `task` itself, and reads many rows of it.
 *
 * @remarks
 * A Task with no parent can only be blocked directly, which one join answers. Walking a lineage for
 * each of them took five of the six seconds a 20,000-Task graph needed. Subtasks take the full rule.
 */
export function taskRowIsBlockedSql(): SQL {
  return sql`case when ${task.parentTaskId} is null then ${isOpen('task')} and exists (
    select 1 from task_dependency waits
    join task blocker on blocker.id = waits.blocking_task_id and ${isOpen('blocker')}
    where waits.blocked_task_id = ${task.id}
  ) else ${taskIsBlockedSql(sql`${task.id}`)} end`;
}

/**
 * Whether the Task with the given id is open and blocks at least one other open Task directly.
 *
 * @param taskId - A Task id column from the surrounding query, qualified by its table or alias.
 */
export function taskIsBlockingSql(taskId: SQL): SQL {
  return sql`exists (
    select 1 from task blocking
    join task_dependency holds on holds.blocking_task_id = blocking.id
    join task waiting on waiting.id = holds.blocked_task_id and ${isOpen('waiting')}
    where blocking.id = ${taskId} and ${isOpen('blocking')}
  )`;
}

/**
 * Find which of the given Tasks are blocked.
 *
 * @param reader - Database or open transaction to read through.
 * @param taskIds - Tasks to check. The caller has already decided who may see them.
 */
export async function loadBlockedTaskIds(
  reader: Reader,
  taskIds: readonly string[],
): Promise<Set<string>> {
  if (taskIds.length === 0) return new Set();
  const rows = await reader
    .select({ id: task.id })
    .from(task)
    .where(sql`${inArray(task.id, [...taskIds])} and ${taskIsBlockedSql(sql`${task.id}`)}`);
  return new Set(rows.map((row) => row.id));
}

/** Anything that can read rows: the database client or an open transaction. */
type Reader = Pick<Database, 'select'>;

/** The columns that decide whether one aliased Task is open. */
function isOpen(alias: string): SQL {
  const row = sql.identifier(alias);
  return sql`${row}.completed_at is null and ${row}.canceled_at is null and ${row}.archived_at is null`;
}
