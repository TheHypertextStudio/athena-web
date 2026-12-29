/**
 * `@docket/api` — Slack DM delivery and durable intent dispatch for the notification service.
 *
 * @remarks
 * Delivers `slack` channel notification intents to a user's verified `slack_dm` contact point
 * through {@link SlackClient.chatPostMessage}, enforcing `notification_preference`, quiet hours,
 * active Focus suppression from `slack_presence_state`, and durable `notification_delivery` status.
 */
import type {
  Database,
  NotificationContent as DbNotificationContent,
  NotificationDestination,
} from '@docket/db';
import {
  contactPoint,
  notificationDelivery,
  notificationIntent,
  notificationPreference,
  notificationRecipient,
  slackPresenceState,
} from '@docket/db';
import type { SlackClient } from '@docket/integrations';
import { expandNotificationAudience } from '@docket/notifications/dispatch';
import {
  canCreateNotification,
  categoryAllowsChannel,
  lockedPreference,
} from '@docket/notifications/policy';
import {
  notificationPreferenceAllowsChannel,
  notificationQuietHoursActive,
} from '@docket/notifications/preferences';
import {
  NotificationAudience,
  NotificationIntentCreate,
  type NotificationCategory,
  type NotificationContent,
  type NotificationIntentCreate as NotificationIntentCreateInput,
  type NotificationPriority,
  type NotificationSuppression,
} from '@docket/notifications/schemas';
import { and, eq, inArray } from 'drizzle-orm';

import { sanitizeSlackMrkdwn } from '../../lib/slack-untrusted';

type ContactPointRow = typeof contactPoint.$inferSelect;
type NotificationDeliveryRow = typeof notificationDelivery.$inferSelect;
type NotificationIntentRow = typeof notificationIntent.$inferSelect;
type NotificationRecipientRow = typeof notificationRecipient.$inferSelect;
type PreferenceRow = typeof notificationPreference.$inferSelect;
type SlackPresenceRow = typeof slackPresenceState.$inferSelect;

const FOCUS_SUPPRESSION_SOURCES: ReadonlySet<string> = new Set(['focus', 'timebox']);

/** Input for checking whether a user's active Slack Focus presence suppresses non-urgent DMs. */
export interface SlackFocusSuppressionOptions {
  /** Instant used when evaluating `statusExpiration`. */
  readonly now?: Date;
}

/** Input for delivering one already-persisted `slack` channel delivery row. */
export interface DeliverSlackDmNotificationInput {
  /** Target `notification_delivery` id. */
  readonly deliveryId: string;
  /** Notification subject line. */
  readonly subject: string;
  /** Intent body content rendered into safe Slack text. */
  readonly body: NotificationContent;
  /** Timestamp recorded on successful send. */
  readonly now: Date;
  /** Bot-scoped Slack client (`chat.postMessage`). */
  readonly slackClient: SlackClient;
}

/** Input for dispatching a durable notification intent across the `slack` DM channel. */
export interface DispatchSlackDmNotificationInput {
  /** Intent definition; must include `'slack'` in `channels`. */
  readonly intent: NotificationIntentCreateInput;
  /** Principal or system label recorded as `createdBy`. */
  readonly createdBy: string;
  /** Bot-scoped Slack client (`chat.postMessage`). */
  readonly slackClient: SlackClient;
  /** Instant used for quiet-hours, Focus expiration, and delivery timestamps. */
  readonly now?: Date;
  /** Whether to honor user category/org preferences, quiet hours, and Focus suppression. */
  readonly preferenceMode?: 'respect_user_preferences' | 'skip_user_preferences';
}

/** Result returned by {@link dispatchSlackDmNotificationIntent}. */
export interface DispatchSlackDmNotificationResult {
  /** Durable notification intent id. */
  readonly intentId: string;
  /** Final intent status after attempted delivery. */
  readonly status: NotificationIntentRow['status'];
  /** True when an idempotency key matched an already-dispatched intent. */
  readonly idempotent: boolean;
  /** Recipient snapshot rows. */
  readonly recipients: readonly NotificationRecipientRow[];
  /** Per-channel delivery rows created or loaded. */
  readonly deliveries: readonly NotificationDeliveryRow[];
}

/** Decision produced for one recipient's `slack` DM channel. */
export interface SlackDmChannelDecision {
  readonly decision: 'send' | 'delay' | 'suppress';
  readonly contactPoint: ContactPointRow | null;
  readonly suppression?: NotificationSuppression;
}

/** Context passed into {@link evaluateSlackDmDecision}. */
interface EvaluateSlackDmContext {
  readonly category: NotificationCategory;
  readonly priority: NotificationPriority;
  readonly organizationId: string | null;
  readonly preference: PreferenceRow | undefined;
  readonly contactPoints: readonly ContactPointRow[];
  readonly focusActive: boolean;
  readonly now: Date;
  readonly preferenceMode: 'respect_user_preferences' | 'skip_user_preferences';
}

/** Context for persisting and delivering one recipient's Slack DM row. */
interface DispatchRecipientContext {
  readonly db: Database;
  readonly intent: NotificationIntentRow;
  readonly userId: string;
  readonly organizationId: string | null;
  readonly reason: NotificationRecipientRow['reason'];
  readonly slackClient: SlackClient;
  readonly now: Date;
  readonly preferenceMode: 'respect_user_preferences' | 'skip_user_preferences';
}

/**
 * Determine whether active Focus or timebox presence suppresses non-urgent Slack DMs.
 *
 * @param db - Database handle.
 * @param userId - Recipient Docket user id.
 * @param options - Optional clock override for deterministic tests.
 * @returns `true` when any unexpired Focus/timebox/DND presence state is active.
 */
export async function isSlackFocusSuppressionActive(
  db: Database,
  userId: string,
  options: SlackFocusSuppressionOptions = {},
): Promise<boolean> {
  const now = options.now ?? new Date();
  const rows = await db
    .select({
      activeSource: slackPresenceState.activeSource,
      dndActive: slackPresenceState.dndActive,
      statusExpiration: slackPresenceState.statusExpiration,
    })
    .from(slackPresenceState)
    .where(eq(slackPresenceState.userId, userId));
  return rows.some((row) => isPresenceRowSuppressing(row, now));
}

function isPresenceRowSuppressing(
  row: Pick<SlackPresenceRow, 'activeSource' | 'dndActive' | 'statusExpiration'>,
  now: Date,
): boolean {
  const activeFlag =
    row.dndActive || (row.activeSource !== null && FOCUS_SUPPRESSION_SOURCES.has(row.activeSource));
  if (!activeFlag) return false;
  if (row.statusExpiration === null) return true;
  return row.statusExpiration > Math.floor(now.getTime() / 1000);
}

/**
 * Deliver one persisted `slack` notification delivery row via `chat.postMessage`.
 *
 * @remarks
 * Never exposes raw Slack API error codes or exception text in `errorMessage`.
 *
 * @param db - Database handle.
 * @param input - Delivery id, message content, clock, and Slack client.
 * @returns The updated `notification_delivery` row.
 */
export async function deliverSlackDmNotification(
  db: Database,
  input: DeliverSlackDmNotificationInput,
): Promise<NotificationDeliveryRow> {
  const [delivery] = await db
    .select()
    .from(notificationDelivery)
    .where(eq(notificationDelivery.id, input.deliveryId))
    .limit(1);
  if (!delivery) throw new Error('Slack notification delivery not found');

  const point = await loadActiveSlackDmContactPoint(db, delivery);
  if (!point) {
    return markSlackDeliveryFailed(db, delivery.id, 'slack_contact_point_not_found');
  }

  const text = formatSlackDmText(input.subject, input.body);
  try {
    const sent = await input.slackClient.chatPostMessage({
      channel: point.value,
      text,
      unfurlLinks: false,
      unfurlMedia: false,
    });
    const [updated] = await db
      .update(notificationDelivery)
      .set({
        status: 'sent',
        sentAt: input.now,
        providerMessageId: sent.ts,
        providerPayload: { channel: sent.channel, ts: sent.ts },
        errorCode: null,
        errorMessage: null,
      })
      .where(eq(notificationDelivery.id, delivery.id))
      .returning();
    if (!updated) throw new Error('Failed to update sent Slack notification delivery');
    return updated;
  } catch {
    return markSlackDeliveryFailed(db, delivery.id, 'slack_send_failed');
  }
}

/**
 * Create a durable notification intent, apply Slack preferences/quiet hours/Focus suppression,
 * and attempt delivery for every expanded recipient.
 *
 * @remarks
 * Postgres `notification_destination_type` does not yet include `'slack_dm'` (Wave 1 added
 * `'slack_dm'` only to `contact_point_type`), so delivery rows persist `destinationType: 'in_app'`
 * and record `{ channelKind: 'slack_dm', contactPointId, valueMasked }` in `destination`.
 * Active Focus suppression delays non-urgent sends as `queued` with suppression reason
 * `'quiet_hours'` and detail `'Held while Focus sync is active'`.
 */
export async function dispatchSlackDmNotificationIntent(
  db: Database,
  input: DispatchSlackDmNotificationInput,
): Promise<DispatchSlackDmNotificationResult> {
  const parsed = NotificationIntentCreate.parse(input.intent);
  if (!parsed.channels.includes('slack')) {
    throw new Error('Slack DM dispatcher requires the slack channel on the intent.');
  }
  const now = input.now ?? new Date();
  if (parsed.idempotencyKey) {
    const existing = await findIntentByIdempotencyKey(db, parsed.idempotencyKey);
    if (existing) return loadSlackDispatchResult(db, existing, true);
  }

  const policy = canCreateNotification(parsed);
  if (!policy.allowed) {
    throw new Error(`Notification intent rejected: ${policy.denialReasons.join(', ')}`);
  }

  const [intent] = await insertSlackNotificationIntent(db, parsed, input.createdBy);
  if (!intent) throw new Error('Failed to create Slack notification intent');

  const recipients: NotificationRecipientRow[] = [];
  const deliveries: NotificationDeliveryRow[] = [];
  const audience = await expandNotificationAudience(
    db,
    NotificationAudience.parse(intent.audience),
  );
  const preferenceMode = input.preferenceMode ?? 'respect_user_preferences';

  for (const member of audience) {
    const outcome = await dispatchOneRecipient({
      db,
      intent,
      userId: member.userId,
      organizationId: member.organizationId,
      reason: member.reason,
      slackClient: input.slackClient,
      now,
      preferenceMode,
    });
    recipients.push(outcome.recipient);
    deliveries.push(outcome.delivery);
  }

  const finalStatus = computeFinalIntentStatus(deliveries);
  const [updated] = await db
    .update(notificationIntent)
    .set({ status: finalStatus, updatedAt: now })
    .where(eq(notificationIntent.id, intent.id))
    .returning();

  return {
    intentId: intent.id,
    status: updated?.status ?? finalStatus,
    idempotent: false,
    recipients,
    deliveries,
  };
}

/** Pure policy evaluator for a recipient's `slack` DM delivery decision. */
export function evaluateSlackDmDecision(context: EvaluateSlackDmContext): SlackDmChannelDecision {
  if (!categoryAllowsChannel(context.category, 'slack')) {
    return {
      decision: 'suppress',
      contactPoint: null,
      suppression: { reason: 'category_disallows_channel', channel: 'slack' },
    };
  }
  const allows =
    context.preferenceMode === 'skip_user_preferences' ||
    notificationPreferenceAllowsChannel({
      category: context.category,
      channel: 'slack',
      organizationId: context.organizationId,
      preferences: context.preference
        ? {
            categories: context.preference.categories,
            organizations: context.preference.organizations,
          }
        : null,
    });
  if (!allows) {
    return {
      decision: 'suppress',
      contactPoint: null,
      suppression: { reason: 'user_disabled_channel', channel: 'slack' },
    };
  }

  const pointDecision = resolveSlackDmContactPoint(context.contactPoints);
  if (pointDecision.suppression) return pointDecision;

  const canBypass = context.priority === 'urgent' || lockedPreference(context.category);
  if (context.preferenceMode === 'respect_user_preferences' && !canBypass) {
    const delayed = evaluateSlackDelay(context, pointDecision.contactPoint);
    if (delayed) return delayed;
  }

  return pointDecision;
}

function evaluateSlackDelay(
  context: EvaluateSlackDmContext,
  contactPointRow: ContactPointRow | null,
): SlackDmChannelDecision | null {
  const timezone = context.preference?.timezone ?? 'UTC';
  if (notificationQuietHoursActive(context.preference?.quietHours, timezone, context.now)) {
    return {
      decision: 'delay',
      contactPoint: contactPointRow,
      suppression: { reason: 'quiet_hours', channel: 'slack', detail: 'Held by quiet hours' },
    };
  }
  if (context.focusActive) {
    return {
      decision: 'delay',
      contactPoint: contactPointRow,
      suppression: {
        reason: 'quiet_hours',
        channel: 'slack',
        detail: 'Held while Focus sync is active',
      },
    };
  }
  return null;
}

async function insertSlackNotificationIntent(
  db: Database,
  parsed: NotificationIntentCreateInput,
  createdBy: string,
): Promise<NotificationIntentRow[]> {
  return db
    .insert(notificationIntent)
    .values({
      senderType: parsed.senderType,
      senderId: parsed.senderId ?? null,
      organizationId: parsed.organizationId ?? null,
      category: parsed.category,
      priority: parsed.priority,
      audience: parsed.audience,
      channels: ['slack'],
      subject: parsed.subject,
      body: parsed.body as DbNotificationContent,
      replyPolicy: parsed.replyPolicy,
      status: 'sending',
      scheduledAt: parsed.scheduledAt ? new Date(parsed.scheduledAt) : null,
      idempotencyKey: parsed.idempotencyKey,
      createdBy,
    })
    .returning();
}

function resolveSlackDmContactPoint(
  contactPoints: readonly ContactPointRow[],
): SlackDmChannelDecision {
  const slackPoints = contactPoints.filter((point) => point.type === 'slack_dm');
  const active = slackPoints.find((point) => point.status === 'active' && point.verifiedAt);
  if (active) return { decision: 'send', contactPoint: active };

  const bounced = slackPoints.find((point) => point.status === 'bounced');
  if (bounced) {
    return {
      decision: 'suppress',
      contactPoint: bounced,
      suppression: { reason: 'contact_point_bounced', channel: 'slack' },
    };
  }
  const unsubscribed = slackPoints.find((point) => point.status === 'unsubscribed');
  if (unsubscribed) {
    return {
      decision: 'suppress',
      contactPoint: unsubscribed,
      suppression: { reason: 'user_unsubscribed', channel: 'slack' },
    };
  }
  return {
    decision: 'suppress',
    contactPoint: null,
    suppression: { reason: 'no_verified_contact_point', channel: 'slack' },
  };
}

async function dispatchOneRecipient(context: DispatchRecipientContext): Promise<{
  readonly recipient: NotificationRecipientRow;
  readonly delivery: NotificationDeliveryRow;
}> {
  const [preferenceRows, contactPoints, focusActive] = await Promise.all([
    context.db
      .select()
      .from(notificationPreference)
      .where(eq(notificationPreference.userId, context.userId))
      .limit(1),
    context.db
      .select()
      .from(contactPoint)
      .where(and(eq(contactPoint.userId, context.userId), eq(contactPoint.type, 'slack_dm'))),
    isSlackFocusSuppressionActive(context.db, context.userId, { now: context.now }),
  ]);

  const decision = evaluateSlackDmDecision({
    category: context.intent.category,
    priority: context.intent.priority,
    organizationId: context.organizationId,
    preference: preferenceRows[0],
    contactPoints,
    focusActive,
    now: context.now,
    preferenceMode: context.preferenceMode,
  });

  const [recipient] = await context.db
    .insert(notificationRecipient)
    .values({
      notificationId: context.intent.id,
      userId: context.userId,
      organizationId: context.organizationId,
      reason: context.reason,
      suppressions: decision.suppression ? [decision.suppression] : [],
    })
    .returning();
  if (!recipient) throw new Error('Failed to create notification recipient');

  const destination: NotificationDestination = decision.contactPoint
    ? {
        channelKind: 'slack_dm',
        contactPointId: decision.contactPoint.id,
        valueMasked: decision.contactPoint.valueMasked,
      }
    : { channelKind: 'slack_dm' };
  const initialStatus = decision.decision === 'suppress' ? 'suppressed' : 'queued';
  const [createdDelivery] = await context.db
    .insert(notificationDelivery)
    .values({
      notificationId: context.intent.id,
      recipientId: recipient.id,
      channel: 'slack',
      destinationType: 'in_app',
      destination,
      status: initialStatus,
      sentAt: null,
    })
    .returning();
  if (!createdDelivery) throw new Error('Failed to create Slack notification delivery');

  if (decision.decision !== 'send') {
    return { recipient, delivery: createdDelivery };
  }
  const delivery = await deliverSlackDmNotification(context.db, {
    deliveryId: createdDelivery.id,
    subject: context.intent.subject,
    body: context.intent.body,
    now: context.now,
    slackClient: context.slackClient,
  });
  return { recipient, delivery };
}

async function loadActiveSlackDmContactPoint(
  db: Database,
  delivery: NotificationDeliveryRow,
): Promise<ContactPointRow | null> {
  const contactPointId = delivery.destination.contactPointId;
  if (!contactPointId) return null;
  const [point] = await db
    .select()
    .from(contactPoint)
    .where(and(eq(contactPoint.id, contactPointId), inArray(contactPoint.type, ['slack_dm'])))
    .limit(1);
  if (point?.status !== 'active' || !point.verifiedAt) return null;
  return point;
}

async function markSlackDeliveryFailed(
  db: Database,
  deliveryId: string,
  errorCode: string,
): Promise<NotificationDeliveryRow> {
  const [updated] = await db
    .update(notificationDelivery)
    .set({
      status: 'failed',
      errorCode,
      errorMessage: 'Slack DM delivery failed',
    })
    .where(eq(notificationDelivery.id, deliveryId))
    .returning();
  if (!updated) throw new Error('Failed to update failed Slack notification delivery');
  return updated;
}

function formatSlackDmText(subject: string, body: NotificationContent): string {
  const safeSubject = sanitizeSlackMrkdwn(subject.trim());
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return safeSubject;
  return `*${safeSubject}*\n${sanitizeSlackMrkdwn(text)}`;
}

function computeFinalIntentStatus(
  deliveries: readonly NotificationDeliveryRow[],
): NotificationIntentRow['status'] {
  if (deliveries.length === 0) return 'sent';
  const failed = deliveries.filter((delivery) => delivery.status === 'failed').length;
  if (failed === deliveries.length) return 'failed';
  if (failed > 0) return 'partially_failed';
  return 'sent';
}

async function findIntentByIdempotencyKey(
  db: Database,
  idempotencyKey: string,
): Promise<NotificationIntentRow | undefined> {
  const [existing] = await db
    .select()
    .from(notificationIntent)
    .where(eq(notificationIntent.idempotencyKey, idempotencyKey))
    .limit(1);
  return existing;
}

async function loadSlackDispatchResult(
  db: Database,
  intent: NotificationIntentRow,
  idempotent: boolean,
): Promise<DispatchSlackDmNotificationResult> {
  const [recipients, deliveries] = await Promise.all([
    db
      .select()
      .from(notificationRecipient)
      .where(eq(notificationRecipient.notificationId, intent.id)),
    db
      .select()
      .from(notificationDelivery)
      .where(eq(notificationDelivery.notificationId, intent.id)),
  ]);
  return { intentId: intent.id, status: intent.status, idempotent, recipients, deliveries };
}
