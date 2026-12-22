/** `@docket/api` — complete a task in its own team's workflow. */
import type { task } from '@docket/db';

import { setTaskState } from '../lib/task-state';
import { teamWorkflows } from '../mcp/workflow-states';

type TaskRow = typeof task.$inferSelect;

/**
 * Move a task to its team's first completed state as `actorId`.
 *
 * @returns the resulting state key, unchanged when the team has no completed state.
 */
export async function completeTask(row: TaskRow, actorId: string): Promise<string> {
  const workflows = await teamWorkflows(row.organizationId, [row.teamId]);
  const done = workflows.get(row.teamId)?.find((state) => state.type === 'completed')?.key;
  if (!done) return row.state;
  const after = await setTaskState({
    organizationId: row.organizationId,
    taskId: row.id,
    state: done,
    actorId,
  });
  return after?.state ?? row.state;
}
