/** What changing one trigger does to its schedule and to the assignment it starts. */
import type { AthenaTriggerUpdate } from '@docket/athena/athena-contract';
import { athenaAssignment, type athenaTrigger, db } from '@docket/db';
import { and, eq } from 'drizzle-orm';

import type { AthenaAssignmentRow, AthenaTriggerRow } from '../agent/assignments';
import { ConflictError } from '../error';

/** Let an enabled trigger start runs again on an assignment that was paused or completed. */
export async function reactivateAssignment(
  ownerUserId: string,
  assignment: AthenaAssignmentRow,
): Promise<void> {
  if (assignment.status === 'active') return;
  await db
    .update(athenaAssignment)
    .set({ status: 'active', pausedReason: null })
    .where(
      and(eq(athenaAssignment.id, assignment.id), eq(athenaAssignment.ownerUserId, ownerUserId)),
    );
}

/**
 * The columns one trigger update changes.
 *
 * @remarks
 * The next run moves with the interval and with a resume. Left alone, a schedule paused past its
 * due time would run the moment it resumed.
 *
 * @throws {ConflictError} When an interval is sent for an event trigger, which has none.
 */
export function triggerPatch(
  row: AthenaTriggerRow,
  update: AthenaTriggerUpdate,
  now: Date,
): Partial<typeof athenaTrigger.$inferInsert> {
  if (update.scheduleMinutes !== undefined && row.type !== 'scheduled') {
    throw new ConflictError('This trigger runs on events and has no interval');
  }
  const scheduleMinutes = update.scheduleMinutes ?? row.scheduleMinutes;
  const enabled = update.enabled ?? row.enabled;
  const rescheduled = update.scheduleMinutes !== undefined || (enabled && !row.enabled);
  return {
    enabled,
    scheduleMinutes,
    ...(scheduleMinutes !== null && rescheduled
      ? { nextRunAt: new Date(now.getTime() + scheduleMinutes * 60_000) }
      : {}),
  };
}
