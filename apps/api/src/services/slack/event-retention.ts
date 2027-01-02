/**
 * `@docket/api` — how long Docket keeps the raw events Slack sends.
 *
 * @remarks
 * Every signed Slack delivery is stored whole in `inbound_event` before Slack is answered (see
 * `routes/ingest.ts`). The privacy policy promises those rows are deleted after
 * {@link SLACK_EVENT_RETENTION_DAYS} days. Only Slack's rows are deleted: the table also holds
 * GitHub, Linear and Notion deliveries, which this promise does not cover. Anything made from a
 * delivery, such as a task or an activity entry, stays; its link back to the delivery is cleared by
 * the foreign key.
 */
import { db, inboundEvent } from '@docket/db';
import { and, inArray, lt } from 'drizzle-orm';

/** Days a stored Slack delivery is kept. The privacy policy states this number. */
export const SLACK_EVENT_RETENTION_DAYS = 30;

/** The `inbound_event.provider` values that hold what Slack sent. */
const SLACK_PROVIDERS = ['slack', 'slack_agent'];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Delete stored Slack deliveries older than the retention period.
 *
 * @param now - The sweep's reference time.
 * @returns how many rows were deleted.
 */
export async function deleteExpiredSlackEvents(now: Date): Promise<{ deleted: number }> {
  const cutoff = new Date(now.getTime() - SLACK_EVENT_RETENTION_DAYS * DAY_MS);
  const rows = await db
    .delete(inboundEvent)
    .where(
      and(inArray(inboundEvent.provider, SLACK_PROVIDERS), lt(inboundEvent.receivedAt, cutoff)),
    )
    .returning({ id: inboundEvent.id });
  return { deleted: rows.length };
}
