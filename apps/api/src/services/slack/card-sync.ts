/**
 * Bring a task's posted Slack cards up to date after the task changes.
 */
import { db, slackAnchorCard, type Database } from '@docket/db';
import type { SlackClient } from '@docket/integrations';
import { and, eq } from 'drizzle-orm';

import { flushPendingAnchorCardUpdates, type FlushAnchorCardUpdatesResult } from './anchor-cards';
import { defaultResolveBotClient } from './router-context';

/**
 * Edit every card posted for one task so it shows the task's current state.
 *
 * @remarks
 * A card whose visible content did not change is left alone, so this is safe to call on any write.
 *
 * @param organizationId - Organization that owns the task.
 * @param taskId - The task that changed.
 * @param database - Database handle.
 * @returns Counts of cards inspected, updated, skipped and failed.
 */
export async function syncTaskAnchorCards(
  organizationId: string,
  taskId: string,
  database: Database = db,
): Promise<FlushAnchorCardUpdatesResult> {
  const nowMs = Date.now();
  const due = await database
    .update(slackAnchorCard)
    .set({ pendingSyncAt: new Date(nowMs) })
    .where(
      and(eq(slackAnchorCard.organizationId, organizationId), eq(slackAnchorCard.taskId, taskId)),
    )
    .returning({ id: slackAnchorCard.id });
  if (due.length === 0) return { inspected: 0, updated: 0, skipped: 0, failed: 0 };
  return flushPendingAnchorCardUpdates({
    organizationId,
    nowMs,
    database,
    resolveSlackClient: ({ teamId }) => requireBotClient(teamId),
  });
}

async function requireBotClient(teamId: string): Promise<SlackClient> {
  const client = await defaultResolveBotClient(teamId);
  if (!client) throw new Error('Slack bot is not connected for this workspace');
  return client;
}
