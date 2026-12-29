import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient } from '@docket/integrations';

import {
  normalizeSlackDmPayload,
  recordSlackDmInboundEvent,
} from '../../../src/services/notifications/inbound';
import {
  dispatchSlackDmNotificationIntent,
  isSlackFocusSuppressionActive,
} from '../../../src/services/notifications/slack-dm';
import { getDb, one, seedBaseOrg, seedUserWithHub } from '../../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

function key(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2)}`;
}

interface SeedSlackDmRecipientOptions {
  readonly status?: 'active' | 'pending' | 'unsubscribed' | 'bounced';
  readonly slackEnabled?: boolean;
}

async function seedSlackDmRecipient(
  label: string,
  options: SeedSlackDmRecipientOptions = {},
): Promise<{
  readonly userId: string;
  readonly orgId: string;
  readonly integrationId: string;
  readonly contactPointId: string;
  readonly dmChannelId: string;
}> {
  const base = await seedBaseOrg(db, schema);
  const userId = await seedUserWithHub(db, schema, label);
  const dmChannelId = `D-${label.slice(0, 8).toUpperCase()}-${Math.random().toString(36).slice(2, 6)}`;
  const intg = one(
    await db
      .insert(schema.integration)
      .values({
        organizationId: base.orgId,
        provider: 'slack',
        pattern: 'connector',
        roles: ['signal'],
        status: 'connected',
        createdBy: base.humanActorId,
        connection: { externalWorkspaceId: `T-${label}`, account: label },
      })
      .returning({ id: schema.integration.id }),
  );
  const point = one(
    await db
      .insert(schema.contactPoint)
      .values({
        userId,
        type: 'slack_dm',
        value: dmChannelId,
        valueNormalized: dmChannelId,
        valueMasked: `D***${dmChannelId.slice(-4)}`,
        status: options.status ?? 'active',
        primary: true,
        verifiedAt: options.status === 'pending' ? null : new Date('2026-12-28T00:00:00.000Z'),
      })
      .returning({ id: schema.contactPoint.id }),
  );
  await db.insert(schema.notificationPreference).values({
    userId,
    timezone: 'UTC',
    categories: {
      service_announcement: { slack: options.slackEnabled ?? true },
    },
    organizations: {},
  });
  return {
    userId,
    orgId: base.orgId,
    integrationId: intg.id,
    contactPointId: point.id,
    dmChannelId,
  };
}

describe('Slack DM notification channel', () => {
  it('delivers slack channel intents via chat.postMessage to verified slack_dm contact point', async () => {
    const recipient = await seedSlackDmRecipient('SlackDmSend');
    const slack = new MockSlackClient();
    const now = new Date('2026-12-29T16:00:00.000Z');

    const result = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'user', userId: recipient.userId },
        channels: ['slack'],
        subject: 'Deploy complete <!channel>',
        body: { text: 'Release 2.4 is live.' },
        replyPolicy: 'none',
        idempotencyKey: key('slack-dm-send'),
      },
      createdBy: 'system',
      slackClient: slack,
      now,
    });

    expect(result.status).toBe('sent');
    expect(result.deliveries).toMatchObject([
      {
        channel: 'slack',
        status: 'sent',
        destination: {
          channelKind: 'slack_dm',
          contactPointId: recipient.contactPointId,
        },
      },
    ]);
    const post = slack.calls.find((call) => call.method === 'chat.postMessage');
    expect(post?.payload).toMatchObject({ channel: recipient.dmChannelId });
    expect(JSON.stringify(post?.payload)).not.toContain('<!channel>');
    expect(JSON.stringify(post?.payload)).toContain('[channel]');
  });

  it('delays non-urgent DMs during quiet hours and sends urgent ones', async () => {
    const recipient = await seedSlackDmRecipient('SlackDmQuiet');
    await db
      .update(schema.notificationPreference)
      .set({
        quietHours: {
          enabled: true,
          start: '22:00',
          end: '07:00',
          days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
        },
      })
      .where(eq(schema.notificationPreference.userId, recipient.userId));
    const slack = new MockSlackClient();
    const night = new Date('2026-12-29T23:30:00.000Z');

    const normal = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'user', userId: recipient.userId },
        channels: ['slack'],
        subject: 'Nightly note',
        body: { text: 'Wait until morning.' },
        replyPolicy: 'none',
        idempotencyKey: key('slack-dm-quiet-normal'),
      },
      createdBy: 'system',
      slackClient: slack,
      now: night,
    });
    expect(normal.deliveries[0]?.status).toBe('queued');
    expect(normal.recipients[0]?.suppressions).toEqual([
      { reason: 'quiet_hours', channel: 'slack', detail: 'Held by quiet hours' },
    ]);
    expect(slack.calls).toHaveLength(0);

    const urgent = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'urgent',
        audience: { type: 'user', userId: recipient.userId },
        channels: ['slack'],
        subject: 'Production incident',
        body: { text: 'Immediate action needed.' },
        replyPolicy: 'none',
        idempotencyKey: key('slack-dm-quiet-urgent'),
      },
      createdBy: 'system',
      slackClient: slack,
      now: night,
    });
    expect(urgent.deliveries[0]?.status).toBe('sent');
    expect(slack.calls).toHaveLength(1);
  });

  it('suppresses non-urgent DMs while Focus presence sync is active', async () => {
    const recipient = await seedSlackDmRecipient('SlackDmFocus');
    const now = new Date('2026-12-29T16:00:00.000Z');
    const futureExp = Math.floor(now.getTime() / 1000) + 1800;

    await db.insert(schema.slackPresenceState).values({
      organizationId: recipient.orgId,
      userId: recipient.userId,
      integrationId: recipient.integrationId,
      teamId: 'T-SlackDmFocus',
      slackUserId: 'U-FOCUS',
      activeSource: 'focus',
      dndActive: true,
      statusExpiration: futureExp,
    });

    expect(await isSlackFocusSuppressionActive(db, recipient.userId, { now })).toBe(true);
    const slack = new MockSlackClient();

    const delayed = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'user', userId: recipient.userId },
        channels: ['slack'],
        subject: 'Digest ready',
        body: { text: 'Hold until focus ends.' },
        replyPolicy: 'none',
        idempotencyKey: key('slack-dm-focus-delay'),
      },
      createdBy: 'system',
      slackClient: slack,
      now,
    });
    expect(delayed.deliveries[0]?.status).toBe('queued');
    expect(delayed.recipients[0]?.suppressions).toEqual([
      { reason: 'quiet_hours', channel: 'slack', detail: 'Held while Focus sync is active' },
    ]);
    expect(slack.calls).toHaveLength(0);

    // After status expiration passes, Focus no longer suppresses delivery.
    const afterFocus = new Date((futureExp + 60) * 1000);
    expect(await isSlackFocusSuppressionActive(db, recipient.userId, { now: afterFocus })).toBe(
      false,
    );
    const sent = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'user', userId: recipient.userId },
        channels: ['slack'],
        subject: 'Digest ready',
        body: { text: 'Now focus is over.' },
        replyPolicy: 'none',
        idempotencyKey: key('slack-dm-focus-sent'),
      },
      createdBy: 'system',
      slackClient: slack,
      now: afterFocus,
    });
    expect(sent.deliveries[0]?.status).toBe('sent');
    expect(slack.calls).toHaveLength(1);
  });

  it('suppresses when user disables slack preference or contact point is unverified/unsubscribed', async () => {
    const disabledPref = await seedSlackDmRecipient('SlackDmPrefOff', { slackEnabled: false });
    const unverified = await seedSlackDmRecipient('SlackDmPending', { status: 'pending' });
    const slack = new MockSlackClient();

    const r1 = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'user', userId: disabledPref.userId },
        channels: ['slack'],
        subject: 'Opted out',
        body: { text: 'Do not send.' },
        replyPolicy: 'none',
        idempotencyKey: key('slack-dm-pref-off'),
      },
      createdBy: 'system',
      slackClient: slack,
    });
    expect(r1.deliveries[0]?.status).toBe('suppressed');
    expect(r1.recipients[0]?.suppressions).toEqual([
      { reason: 'user_disabled_channel', channel: 'slack' },
    ]);

    const r2 = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'user', userId: unverified.userId },
        channels: ['slack'],
        subject: 'Pending',
        body: { text: 'Do not send.' },
        replyPolicy: 'none',
        idempotencyKey: key('slack-dm-pending'),
      },
      createdBy: 'system',
      slackClient: slack,
    });
    expect(r2.deliveries[0]?.status).toBe('suppressed');
    expect(r2.recipients[0]?.suppressions).toEqual([
      { reason: 'no_verified_contact_point', channel: 'slack' },
    ]);
    expect(slack.calls).toHaveLength(0);
  });

  it('records clean errorMessage on Slack API failure without leaking provider error strings', async () => {
    const recipient = await seedSlackDmRecipient('SlackDmFail');
    const slack = new MockSlackClient();
    slack.chatPostMessage = async () => {
      throw new Error('channel_not_found_internal_secret');
    };

    const result = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'user', userId: recipient.userId },
        channels: ['slack'],
        subject: 'Will fail',
        body: { text: 'Test failure.' },
        replyPolicy: 'none',
        idempotencyKey: key('slack-dm-fail'),
      },
      createdBy: 'system',
      slackClient: slack,
    });
    expect(result.status).toBe('failed');
    expect(result.deliveries[0]?.errorCode).toBe('slack_send_failed');
    expect(result.deliveries[0]?.errorMessage).toBe('Slack DM delivery failed');
    expect(result.deliveries[0]?.errorMessage).not.toContain('channel_not_found');
  });

  it('normalizes actionable Slack DM replies with zero bot echo loops', async () => {
    const recipient = await seedSlackDmRecipient('SlackDmInbound');
    const slack = new MockSlackClient();
    const sent = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'user', userId: recipient.userId },
        channels: ['slack'],
        subject: 'Check in',
        body: { text: 'Reply here.' },
        replyPolicy: 'none',
        idempotencyKey: key('slack-dm-inbound-send'),
      },
      createdBy: 'system',
      slackClient: slack,
    });
    const deliveryId = one(sent.deliveries).id;

    // Echo loops MUST return null and insert nothing
    expect(
      normalizeSlackDmPayload(
        { event: { type: 'message', bot_id: 'B123', text: 'echo' } },
        'U-OWN-BOT',
      ),
    ).toBeNull();
    expect(
      normalizeSlackDmPayload(
        { event: { type: 'message', subtype: 'bot_message', text: 'echo' } },
        'U-OWN-BOT',
      ),
    ).toBeNull();
    expect(
      await recordSlackDmInboundEvent(
        db,
        { event: { type: 'message', user: 'U-OWN-BOT', text: 'self echo' } },
        { ownBotUserId: 'U-OWN-BOT' },
      ),
    ).toBeNull();

    const eventId = key('Ev-slack-reply');
    const recorded = await recordSlackDmInboundEvent(
      db,
      {
        event_id: eventId,
        team_id: 'T-SlackDmInbound',
        deliveryId,
        event: {
          type: 'message',
          user: 'U-HUMAN-1',
          channel: recipient.dmChannelId,
          text: 'Sounds good, ship it!',
        },
      },
      { ownBotUserId: 'U-OWN-BOT' },
    );
    expect(recorded).not.toBeNull();
    expect(recorded?.channel).toBe('slack');
    expect(recorded?.kind).toBe('replied');
    expect(recorded?.from).toBe('U-HUMAN-1');
    expect(recorded?.deliveryId).toBe(deliveryId);

    const [updatedDelivery] = await db
      .select()
      .from(schema.notificationDelivery)
      .where(eq(schema.notificationDelivery.id, deliveryId));
    expect(updatedDelivery?.status).toBe('acted');

    // Duplicate event_id is idempotent
    const duplicate = await recordSlackDmInboundEvent(
      db,
      {
        event_id: eventId,
        team_id: 'T-SlackDmInbound',
        deliveryId,
        event: {
          type: 'message',
          user: 'U-HUMAN-1',
          channel: recipient.dmChannelId,
          text: 'Sounds good, ship it!',
        },
      },
      { ownBotUserId: 'U-OWN-BOT' },
    );
    expect(duplicate?.id).toBe(recorded?.id);
  });
});
