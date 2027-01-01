/**
 * `@docket/api` — hands a stored Slack Events API delivery to the handler that answers it.
 *
 * @remarks
 * The ingest edge only verifies and stores a delivery. The inbound-event drain calls this so App
 * Home, link previews, mentions, thread replies and the other handlers in `router.ts` run.
 */
import { db, inboundEvent } from '@docket/db';
import { and, asc, eq, like } from 'drizzle-orm';

import { asRecord, readString } from './router-context';
import { routeSlackInboundEvent } from './router';

/** Event types a person is waiting on, which cannot wait for the next scheduled drain. */
const SLACK_EVENTS_ANSWERED_AT_ONCE: ReadonlySet<string> = new Set([
  'app_home_opened',
  'link_shared',
  'function_executed',
]);

/** The stored fields of one Slack delivery that answering it needs. */
export interface SlackDeliveryRow {
  readonly id: string;
  readonly externalEventId: string;
  readonly payload: Record<string, unknown>;
}

/**
 * Whether someone is looking at Slack and waiting for this event's answer.
 *
 * @param eventType - The inner Slack event type.
 */
export function isSlackEventAnsweredAtOnce(eventType: string): boolean {
  return SLACK_EVENTS_ANSWERED_AT_ONCE.has(eventType);
}

/**
 * Answer one stored Slack delivery.
 *
 * @remarks
 * A Slack workspace linked to several Docket organizations stores one row per organization, each
 * keyed `<event id>:<organization id>`. The handlers find the organization from the Slack user, so
 * only the first of those rows answers; otherwise Slack would get the same reply once per
 * organization.
 *
 * @param row - The stored delivery.
 * @param now - The drain's reference time.
 */
export async function answerSlackDelivery(row: SlackDeliveryRow, now: Date): Promise<void> {
  const teamId = readString(row.payload, 'team_id');
  const event = asRecord(row.payload['event']);
  if (!teamId || !event) return;

  const deliveryId = row.externalEventId.slice(0, row.externalEventId.lastIndexOf(':'));
  const [first] = await db
    .select({ id: inboundEvent.id })
    .from(inboundEvent)
    .where(
      and(
        eq(inboundEvent.provider, 'slack'),
        like(inboundEvent.externalEventId, `${deliveryId}:%`),
      ),
    )
    .orderBy(asc(inboundEvent.externalEventId))
    .limit(1);
  if (first?.id !== row.id) return;

  await routeSlackInboundEvent({ teamId, event, nowMs: now.getTime() });
}
