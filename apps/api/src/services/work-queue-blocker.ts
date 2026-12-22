/**
 * `@docket/api` — a task that waits for another task because an agent said so.
 *
 * @remarks
 * An agent that submits `blocked` either names the task that has to finish first, handled here, or
 * asks a person a question (see `work-queue-handback.ts`). A named task becomes an ordinary
 * dependency, so the waiting task comes back by itself when that one closes.
 */
import type { task } from '@docket/db';

import { NotFoundError, ValidationError } from '../error';
import { assertTaskCapability, buildTaskViewFilter, loadTask } from '../routes/task-helpers';
import { addTaskDependency } from './task-dependency';

type TaskRow = typeof task.$inferSelect;

/** The task a claim blocks, the one it names, and who says so. */
export interface NamedBlocker {
  readonly organizationId: string;
  readonly actorId: string;
  readonly blocked: TaskRow;
  readonly blockerTaskId: string;
}

/**
 * Make a claimed task wait for the task that blocks it.
 *
 * @throws {NotFoundError} When the claimant cannot see the named task.
 * @throws {ValidationError} When it names itself or a task that is already closed.
 * @throws {CycleError} When the named task already waits for this one.
 */
export async function waitForTask(blocker: NamedBlocker): Promise<void> {
  const { organizationId: orgId, actorId, blocked, blockerTaskId } = blocker;
  const blocking = await loadTask(orgId, blockerTaskId);
  const canView = await buildTaskViewFilter(orgId, actorId);
  if (!canView(blocking)) throw new NotFoundError('Task not found');
  const path = ['blockerTaskId'];
  if (blocking.id === blocked.id) {
    throw new ValidationError([{ message: 'A task cannot block itself', path }]);
  }
  if (blocking.completedAt !== null || blocking.canceledAt !== null) {
    throw new ValidationError([{ message: 'That task is already closed', path }]);
  }
  await assertTaskCapability(orgId, actorId, blocking, 'contribute');
  await addTaskDependency({ orgId, actorId, blocking, blocked });
}
