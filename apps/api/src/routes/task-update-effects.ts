import { db } from '@docket/db';

import { deferAfterResponse } from '../lib/after-response';
import { advanceCompletedProcessTask } from '../lib/recurrence/advance';
import {
  closeCompletingUserTaskTimers,
  emitCompletedTaskTimerStops,
  finishTaskStateTransition,
  type CompletedTaskTimerStop,
  type TaskStateMutation,
} from '../lib/task-state';
import { enqueueSearchUpsert } from '../search/write-through';

import type { resolveStateTransition, TaskRow } from './task-helpers';

type TaskTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Close the current person's matching timer when a patch completes its task. */
export async function closePatchTimers(
  tx: TaskTransaction,
  actorId: string,
  statePatch: Awaited<ReturnType<typeof resolveStateTransition>> | undefined,
  before: TaskRow,
  after: TaskRow,
): Promise<CompletedTaskTimerStop[]> {
  if (statePatch === undefined) return [];
  return closeCompletingUserTaskTimers(tx, actorId, { before, after });
}

/** Publish the side effects that must run only after the task patch commits. */
export async function finishTaskPatch(input: {
  readonly orgId: string;
  readonly actorId: string;
  readonly row: TaskRow;
  readonly completedAt: Date | null | undefined;
  readonly timerStops: readonly CompletedTaskTimerStop[];
  readonly cascades: readonly TaskStateMutation[];
  /** Whether the description moved, so its mention and image edges must be current on return. */
  readonly proseChanged: boolean;
}): Promise<void> {
  const announce = (): Promise<void> => enqueueSearchUpsert(input.orgId, 'task', input.row.id);
  if (input.proseChanged) await announce();
  else deferAfterResponse('task-search-upsert', announce);
  await emitCompletedTaskTimerStops(input.timerStops);
  if (input.completedAt) {
    await advanceCompletedProcessTask(db, {
      organizationId: input.orgId,
      actorId: input.actorId,
      completedTaskId: input.row.id,
      completedOn: input.completedAt.toISOString().slice(0, 10),
    });
  }
  for (const cascade of input.cascades) {
    await finishTaskStateTransition({ actorId: null, afterResponse: true }, cascade);
  }
}
