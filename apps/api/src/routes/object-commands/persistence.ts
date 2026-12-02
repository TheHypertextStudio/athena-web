/**
 * SQL cycle detection and batch patch writers for Task and Project object commands.
 */
import { project, task, type db } from '@docket/db';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { groupBy } from '../../lib/group-by';
import { rawResultRowCount } from '../../lib/raw-result';
import type { Tx } from '../../services/object-command-targets';

import {
  REPLAY_INTEGER_PROPERTIES,
  REPLAY_TIMESTAMP_PROPERTIES,
  type ObjectKind,
  type ObjectPatch,
} from './shared';

/** Return true if adding `(blockingId -> blockedId)` closes a task dependency cycle. */
export async function taskCycleWouldClose(
  database: Pick<typeof db, 'execute'>,
  orgId: string,
  blockingId: string,
  blockedId: string,
): Promise<boolean> {
  const result = await database.execute(sql`
    WITH RECURSIVE reach AS (
      SELECT blocked_task_id AS n FROM task_dependency
        WHERE blocking_task_id = ${blockedId} AND organization_id = ${orgId}
      UNION
      SELECT d.blocked_task_id FROM task_dependency d
        JOIN reach r ON d.blocking_task_id = r.n WHERE d.organization_id = ${orgId}
    )
    SELECT 1 AS hit FROM reach WHERE n = ${blockingId} LIMIT 1
  `);
  return rawResultRowCount(result) > 0;
}

/** Return true if adding `(blockingId -> blockedId)` closes a project dependency cycle. */
export async function projectCycleWouldClose(
  database: Pick<typeof db, 'execute'>,
  orgId: string,
  blockingId: string,
  blockedId: string,
): Promise<boolean> {
  const result = await database.execute(sql`
    WITH RECURSIVE reach AS (
      SELECT blocked_project_id AS n FROM project_dependency
        WHERE blocking_project_id = ${blockedId} AND organization_id = ${orgId}
      UNION
      SELECT d.blocked_project_id FROM project_dependency d
        JOIN reach r ON d.blocking_project_id = r.n WHERE d.organization_id = ${orgId}
    )
    SELECT 1 AS hit FROM reach WHERE n = ${blockingId} LIMIT 1
  `);
  return rawResultRowCount(result) > 0;
}

/** Return true if setting `parentId` as parent of `taskId` creates a hierarchy cycle. */
export async function taskParentWouldCycle(
  database: Pick<typeof db, 'execute'>,
  orgId: string,
  taskId: string,
  parentId: string,
): Promise<boolean> {
  const result = await database.execute(sql`
    WITH RECURSIVE descendants AS (
      SELECT id FROM task WHERE parent_task_id = ${taskId} AND organization_id = ${orgId}
      UNION
      SELECT t.id FROM task t JOIN descendants d ON t.parent_task_id = d.id
        WHERE t.organization_id = ${orgId}
    ) SELECT 1 AS hit FROM descendants WHERE id = ${parentId} LIMIT 1
  `);
  return rawResultRowCount(result) > 0;
}

/** Return true if `parentId` is a descendant of any task in `taskIds`. */
export async function taskParentWouldCycleAny(
  database: Pick<typeof db, 'execute'>,
  orgId: string,
  taskIds: readonly string[],
  parentId: string,
): Promise<boolean> {
  const ids = sql.join(
    taskIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const result = await database.execute(sql`
    WITH RECURSIVE descendants AS (
      SELECT id FROM task WHERE organization_id = ${orgId} AND id IN (${ids})
      UNION
      SELECT child.id FROM task child
        JOIN descendants parent ON child.parent_task_id = parent.id
        WHERE child.organization_id = ${orgId}
    )
    SELECT 1 AS hit FROM descendants WHERE id = ${parentId} LIMIT 1
  `);
  return rawResultRowCount(result) > 0;
}

/** Batch-update Task status tuples via `jsonb_to_recordset`. */
export async function updateTaskStatuses(
  tx: Tx,
  orgId: string,
  writes: readonly ObjectPatch[],
): Promise<(typeof task.$inferSelect)[]> {
  if (writes.length === 0) return [];
  const payload = JSON.stringify(
    writes.map((write) => ({
      id: write.id,
      state: write.patch['state'],
      status_id: write.patch['statusId'],
      completed_at: write.patch['completedAt'],
      canceled_at: write.patch['canceledAt'],
    })),
  );
  const patches = sql`jsonb_to_recordset(${payload}::jsonb)
    AS status_patch(id text, state text, status_id text, completed_at timestamp, canceled_at timestamp)`;
  return tx
    .update(task)
    .set({
      state: sql`status_patch.state`,
      statusId: sql`status_patch.status_id`,
      completedAt: sql`status_patch.completed_at`,
      canceledAt: sql`status_patch.canceled_at`,
    })
    .from(patches)
    .where(
      and(
        eq(task.organizationId, orgId),
        isNull(task.archivedAt),
        sql`${task.id} = status_patch.id`,
      ),
    )
    .returning();
}

function replayPatchColumnType(property: string): ReturnType<typeof sql.raw> {
  if (property === 'priority') return sql.raw('task_priority');
  if (property === 'health') return sql.raw('health');
  if (['startDateResolution', 'targetDateResolution'].includes(property)) {
    return sql.raw('planning_date_resolution');
  }
  if (REPLAY_INTEGER_PROPERTIES.has(property)) return sql.raw('integer');
  if (REPLAY_TIMESTAMP_PROPERTIES.has(property)) return sql.raw('timestamp');
  return sql.raw('text');
}

function replayPatchSource(
  updates: readonly ObjectPatch[],
  properties: readonly string[],
): ReturnType<typeof sql> {
  const definitions = sql.join(
    [
      sql`${sql.identifier('id')} text`,
      ...properties.map(
        (property) => sql`${sql.identifier(property)} ${replayPatchColumnType(property)}`,
      ),
    ],
    sql`, `,
  );
  return sql`jsonb_to_recordset(${JSON.stringify(
    updates.map((update) => ({ id: update.id, ...update.patch })),
  )}::jsonb) AS replay_patch(${definitions})`;
}

/**
 * Write a per-row patch to each object. Rows are grouped by property set because
 * `jsonb_to_recordset` yields NULL for a column a row's patch omits, and a project move clears the
 * milestone on only some of its tasks.
 */
export async function updateObjectPatches(
  tx: Tx,
  orgId: string,
  kind: ObjectKind,
  updates: readonly ObjectPatch[],
): Promise<readonly (typeof task.$inferSelect | typeof project.$inferSelect)[]> {
  const updated: (typeof task.$inferSelect | typeof project.$inferSelect)[] = [];
  const shapes = groupBy(updates, (update) => Object.keys(update.patch).sort().join('\0'));
  for (const shape of shapes.values()) {
    updated.push(...(await updateObjectPatchShape(tx, orgId, kind, shape)));
  }
  return updated;
}

async function updateObjectPatchShape(
  tx: Tx,
  orgId: string,
  kind: ObjectKind,
  updates: readonly ObjectPatch[],
): Promise<readonly (typeof task.$inferSelect | typeof project.$inferSelect)[]> {
  const properties = [...new Set(updates.flatMap((update) => Object.keys(update.patch)))];
  const patch = Object.fromEntries(
    properties.map((property) => [property, sql`replay_patch.${sql.identifier(property)}`]),
  );
  const source = replayPatchSource(updates, properties);
  return kind === 'task'
    ? tx
        .update(task)
        .set(patch)
        .from(source)
        .where(and(eq(task.organizationId, orgId), sql`${task.id} = replay_patch.id`))
        .returning()
    : tx
        .update(project)
        .set(patch)
        .from(source)
        .where(and(eq(project.organizationId, orgId), sql`${project.id} = replay_patch.id`))
        .returning();
}
