/**
 * Push `docket://hub/active-work` changes to the person's subscribed MCP sessions.
 *
 * @remarks
 * Curfew and other clients subscribe to the active-work resource to learn what the person is
 * working on. Without a push they poll, and a block keyed to the current task lags by a polling
 * interval. Every Time Ledger lifecycle change (start, switch, resume, pause, stop, and the stop a
 * task completion causes) and every edit to a record's title or task announces the change to that
 * person's own sessions only.
 */
import { notifyHubResourceUpdated } from './notify';

/** The caller-scoped resource naming the person's current Time Ledger record and task. */
export const ACTIVE_WORK_URI = 'docket://hub/active-work';

/**
 * Tell one person's subscribed sessions that their active work changed.
 *
 * @remarks
 * Never throws: a missed notification must not fail the timer write that caused it. Subscribers
 * still see the change on their next read.
 *
 * @param userId - The person whose Time Ledger changed.
 */
export async function announceActiveWorkChanged(userId: string): Promise<void> {
  try {
    await notifyHubResourceUpdated(userId, ACTIVE_WORK_URI);
  } catch (err) {
    console.error(`active-work notification failed for user ${userId}:`, err);
  }
}
