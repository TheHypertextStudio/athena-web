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
 * Every blocked Task in the given workspaces, as a subquery of ids: `task.id in (…)`.
 *
 * @remarks
 * The subquery never mentions the surrounding row, so the database works it out once per query. The
 * same rule asked about one Task at a time took 16 seconds to filter 20,000 Tasks.
 *
 * @param orgIds - Workspaces whose Tasks to check.
 */
export function blockedTaskIdsSql(orgIds: readonly string[]): SQL {
  const scope = sql`array[${sql.join(
    orgIds.map((id) => sql`${id}`),
    sql`, `,
  )}]::text[]`;
  // `waiting` is every open Task with an open blocker. `held` starts from the ones whose blocker
  // also holds up their subtasks, and walks down through the open subtasks.
  return sql`(
    with recursive waiting(id, blocker_id) as materialized (
      select blocked.id, blocker.id from task_dependency waits
      join task blocked on blocked.id = waits.blocked_task_id and ${isOpen('blocked')}
      join task blocker on blocker.id = waits.blocking_task_id and ${isOpen('blocker')}
      where blocked.organization_id = any(${scope})
    ), held(id) as (
      select waiting.id from waiting
      where exists (
        select 1 from task child where child.parent_task_id = waiting.id and ${isOpen('child')}
      ) and not ${waitsOnSql(sql`waiting.blocker_id`, sql`waiting.id`)}
      union
      select child.id from held
      join task child on child.parent_task_id = held.id and ${isOpen('child')}
    )
    select id from waiting union select id from held
  )`;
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
 * @param orgIds - Workspaces the Tasks belong to.
 * @param taskIds - Tasks to check. The caller has already decided who may see them.
 */
export async function loadBlockedTaskIds(
  reader: Reader,
  orgIds: readonly string[],
  taskIds: readonly string[],
): Promise<Set<string>> {
  if (taskIds.length === 0) return new Set();
  const rows = await reader
    .select({ id: task.id })
    .from(task)
    .where(sql`${inArray(task.id, [...taskIds])} and ${task.id} in ${blockedTaskIdsSql(orgIds)}`);
  return new Set(rows.map((row) => row.id));
}

/**
 * Whether one Task waits on another, through any chain of open blockers and open parents.
 *
 * @param from - The Task that may be waiting, usually a blocker.
 * @param target - The Task it may be waiting on.
 */
function waitsOnSql(from: SQL, target: SQL): SQL {
  return sql`exists (
    with recursive ahead(id) as (
      select ${from}
      union
      select step.id from ahead
      join task passing on passing.id = ahead.id
      cross join lateral (
        select earlier.id from task_dependency link
        join task earlier on earlier.id = link.blocking_task_id and ${isOpen('earlier')}
        where link.blocked_task_id = passing.id
        union all
        select container.id from task container
        where container.id = passing.parent_task_id and ${isOpen('container')}
      ) step
    )
    select 1 from ahead where ahead.id = ${target}
  )`;
}

/** Anything that can read rows: the database client or an open transaction. */
type Reader = Pick<Database, 'select'>;

/** The columns that decide whether one aliased Task is open. */
function isOpen(alias: string): SQL {
  const row = sql.identifier(alias);
  return sql`${row}.completed_at is null and ${row}.canceled_at is null and ${row}.archived_at is null`;
}
