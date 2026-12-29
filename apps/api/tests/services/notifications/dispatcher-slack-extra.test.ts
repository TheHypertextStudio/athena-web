import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { OrganizationId } from '@docket/identity-access/ids';
import { MockSlackClient } from '@docket/integrations';

import {
  deliverSlackDmNotification,
  dispatchSlackDmNotificationIntent,
  evaluateSlackDmDecision,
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

describe('Slack DM notification edge cases', () => {
  it('covers idempotency, empty audience, policy denial, locked bypass, bounced/unsubscribed, and delivery edge cases', async () => {
    const slack = new MockSlackClient();
    const now = new Date();
    const recipient = await seedSlackDmRecipient('SlackDmEdges');

    await expect(
      dispatchSlackDmNotificationIntent(db, {
        intent: {
          senderType: 'system',
          category: 'service_announcement',
          priority: 'normal',
          audience: { type: 'user', userId: recipient.userId },
          channels: ['email'],
          subject: 'Wrong channel',
          body: { text: 'No slack' },
          replyPolicy: 'none',
          idempotencyKey: key('slack-dm-no-chan'),
        },
        createdBy: 'system',
        slackClient: slack,
      }),
    ).rejects.toThrow('requires the slack channel');

    await expect(
      dispatchSlackDmNotificationIntent(db, {
        intent: {
          senderType: 'system',
          category: 'marketing',
          priority: 'normal',
          audience: { type: 'user', userId: recipient.userId },
          channels: ['slack'],
          subject: 'Denied',
          body: { text: 'Marketing denied' },
          replyPolicy: 'none',
          idempotencyKey: key('slack-dm-denied'),
        },
        createdBy: 'system',
        slackClient: slack,
      }),
    ).rejects.toThrow('Notification intent rejected');

    const emptyAudience = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'normal',
        audience: {
          type: 'organization',
          organizationId: OrganizationId.parse('01ARZ3NDEKTSV4RRFFQ69G5FAV'),
        },
        channels: ['slack'],
        subject: 'Nobody',
        body: { text: 'Ignored' },
        replyPolicy: 'none',
        idempotencyKey: key('slack-dm-empty-aud'),
      },
      createdBy: 'system',
      slackClient: slack,
    });
    expect(emptyAudience.status).toBe('sent');
    expect(emptyAudience.deliveries).toHaveLength(0);

    const idemKey = key('slack-dm-idem');
    const scheduled = new Date(now.getTime() + 60_000).toISOString();
    const first = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        senderId: 'svc-1',
        organizationId: OrganizationId.parse(recipient.orgId),
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'user', userId: recipient.userId },
        channels: ['slack'],
        subject: 'Subject only',
        body: { text: 'Non-empty' },
        replyPolicy: 'none',
        scheduledAt: scheduled,
        idempotencyKey: idemKey,
      },
      createdBy: 'system',
      slackClient: slack,
      now,
    });
    expect(first.idempotent).toBe(false);
    const second = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'user', userId: recipient.userId },
        channels: ['slack'],
        subject: 'Subject only',
        body: { text: 'Non-empty' },
        replyPolicy: 'none',
        idempotencyKey: idemKey,
      },
      createdBy: 'system',
      slackClient: slack,
      now,
    });
    expect(second.idempotent).toBe(true);
    expect(second.intentId).toBe(first.intentId);

    const subjectOnlySent = await deliverSlackDmNotification(db, {
      deliveryId: one(first.deliveries).id,
      subject: 'Only Subject',
      body: { text: '   ' },
      now,
      slackClient: slack,
    });
    expect(subjectOnlySent.status).toBe('sent');

    await expect(
      deliverSlackDmNotification(db, {
        deliveryId: 'missing-delivery-id',
        subject: 'Hello',
        body: { text: 'World' },
        now,
        slackClient: slack,
      }),
    ).rejects.toThrow('Slack notification delivery not found');

    const deliveryId = one(first.deliveries).id;
    await db
      .update(schema.notificationDelivery)
      .set({ destination: { channelKind: 'slack_dm' } })
      .where(eq(schema.notificationDelivery.id, deliveryId));
    const missingPointRes = await deliverSlackDmNotification(db, {
      deliveryId,
      subject: 'No point',
      body: { text: 'Body' },
      now,
      slackClient: slack,
    });
    expect(missingPointRes.status).toBe('failed');
    expect(missingPointRes.errorCode).toBe('slack_contact_point_not_found');

    await db
      .update(schema.notificationDelivery)
      .set({
        destination: {
          channelKind: 'slack_dm',
          contactPointId: recipient.contactPointId,
          valueMasked: 'D***',
        },
      })
      .where(eq(schema.notificationDelivery.id, deliveryId));
    await db
      .update(schema.contactPoint)
      .set({ status: 'bounced' })
      .where(eq(schema.contactPoint.id, recipient.contactPointId));
    const inactivePointRes = await deliverSlackDmNotification(db, {
      deliveryId,
      subject: 'Inactive',
      body: { text: 'Body' },
      now,
      slackClient: slack,
    });
    expect(inactivePointRes.status).toBe('failed');
    expect(inactivePointRes.errorCode).toBe('slack_contact_point_not_found');

    const unsubRecipient = await seedSlackDmRecipient('SlackDmUnsub', { status: 'unsubscribed' });
    const unsubRes = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'user', userId: unsubRecipient.userId },
        channels: ['slack'],
        subject: 'Unsub',
        body: { text: 'No' },
        replyPolicy: 'none',
        idempotencyKey: key('slack-dm-unsub'),
      },
      createdBy: 'system',
      slackClient: slack,
    });
    expect(unsubRes.recipients[0]?.suppressions).toEqual([
      { reason: 'user_unsubscribed', channel: 'slack' },
    ]);

    const bouncedRecipient = await seedSlackDmRecipient('SlackDmBounced', { status: 'bounced' });
    const bouncedRes = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'user', userId: bouncedRecipient.userId },
        channels: ['slack'],
        subject: 'Bounced',
        body: { text: 'No' },
        replyPolicy: 'none',
        idempotencyKey: key('slack-dm-bounced'),
      },
      createdBy: 'system',
      slackClient: slack,
    });
    expect(bouncedRes.recipients[0]?.suppressions).toEqual([
      { reason: 'contact_point_bounced', channel: 'slack' },
    ]);

    // Pure policy evaluator branches: marketing, missing preference, skip_user_preferences, locked category
    expect(
      evaluateSlackDmDecision({
        category: 'marketing',
        priority: 'normal',
        organizationId: null,
        preference: undefined,
        contactPoints: [],
        focusActive: false,
        now,
        preferenceMode: 'respect_user_preferences',
      }).suppression?.reason,
    ).toBe('category_disallows_channel');

    expect(
      evaluateSlackDmDecision({
        category: 'service_announcement',
        priority: 'normal',
        organizationId: null,
        preference: undefined,
        contactPoints: [],
        focusActive: false,
        now,
        preferenceMode: 'skip_user_preferences',
      }).suppression?.reason,
    ).toBe('no_verified_contact_point');

    const activePoint = one(
      await db
        .select()
        .from(schema.contactPoint)
        .where(eq(schema.contactPoint.id, recipient.contactPointId)),
    );
    expect(
      evaluateSlackDmDecision({
        category: 'security',
        priority: 'normal',
        organizationId: null,
        preference: undefined,
        contactPoints: [{ ...activePoint, status: 'active' }],
        focusActive: true,
        now,
        preferenceMode: 'respect_user_preferences',
      }).decision,
    ).toBe('send');

    // Focus presence edge cases: indefinite expiration, inactive source, default options
    const focusEdgeUser = await seedSlackDmRecipient('SlackFocusEdge');
    await db.insert(schema.slackPresenceState).values({
      organizationId: focusEdgeUser.orgId,
      userId: focusEdgeUser.userId,
      integrationId: focusEdgeUser.integrationId,
      teamId: 'T-SlackFocusEdge',
      slackUserId: 'U-FOCUS-EDGE',
      activeSource: 'focus',
      dndActive: false,
      statusExpiration: null,
    });
    expect(await isSlackFocusSuppressionActive(db, focusEdgeUser.userId)).toBe(true);

    await db
      .update(schema.slackPresenceState)
      .set({ activeSource: null, dndActive: false })
      .where(eq(schema.slackPresenceState.userId, focusEdgeUser.userId));
    expect(await isSlackFocusSuppressionActive(db, focusEdgeUser.userId, { now })).toBe(false);
  });

  it('reports partially_failed when one recipient succeeds and another fails', async () => {
    const okUser = await seedSlackDmRecipient('SlackPartOk');
    const failUser = await seedSlackDmRecipient('SlackPartFail');
    const slack = new MockSlackClient();
    const orig = slack.chatPostMessage.bind(slack);
    slack.chatPostMessage = async (input) => {
      if (input.channel === failUser.dmChannelId) throw new Error('boom');
      return orig(input);
    };

    const res = await dispatchSlackDmNotificationIntent(db, {
      intent: {
        senderType: 'system',
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'users', userIds: [okUser.userId, failUser.userId] },
        channels: ['slack'],
        subject: 'Mixed',
        body: { text: 'One fails' },
        replyPolicy: 'none',
        idempotencyKey: key('slack-dm-partial'),
      },
      createdBy: 'system',
      slackClient: slack,
    });
    expect(res.status).toBe('partially_failed');
  });
});
