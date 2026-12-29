import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type { IntegrationStatus } from '@docket/connections/integration-contract';
import type { IntegrationConnection } from '@docket/db';

import {
  JSON_HEADERS,
  deviceNotificationDb,
  notificationItem,
  registerDevice,
  seedDevicePerson,
  ulid,
} from '../../support/device-notifications';
import { appWithSession, fakeSession, seedBaseOrg } from '../../support/routes-harness';

beforeAll(deviceNotificationDb);

interface SeedGrantOptions {
  readonly userId: string;
  readonly status?: IntegrationStatus;
  readonly connection?: IntegrationConnection;
  readonly activeMembership?: boolean;
  readonly membershipArchived?: boolean;
  readonly orgArchived?: boolean;
  readonly integrationArchived?: boolean;
}

async function seedSlackGrant(options: SeedGrantOptions) {
  const mod = await deviceNotificationDb();
  const { orgId, humanActorId } = await seedBaseOrg(mod.db, mod);
  await mod.db
    .update(mod.actor)
    .set({
      userId: options.userId,
      status: options.activeMembership === false ? 'suspended' : 'active',
      archivedAt: options.membershipArchived ? new Date() : null,
    })
    .where(eq(mod.actor.id, humanActorId));
  if (options.orgArchived) {
    await mod.db
      .update(mod.organization)
      .set({ archivedAt: new Date() })
      .where(eq(mod.organization.id, orgId));
  }
  const [row] = await mod.db
    .insert(mod.integration)
    .values({
      organizationId: orgId,
      provider: 'slack',
      pattern: 'connector',
      roles: ['signal'],
      status: options.status ?? 'connected',
      createdBy: humanActorId,
      archivedAt: options.integrationArchived ? new Date() : null,
      connection: options.connection ?? {
        externalWorkspaceId: 'T01234567',
        externalWorkspaceName: 'Acme Corp',
        account: 'Acme Corp',
      },
    })
    .returning();
  if (!row) throw new Error('Expected seeded Slack integration');
  return { orgId, integrationId: row.id, actorId: humanActorId };
}

async function setupPersonWithInbound() {
  const person = await seedDevicePerson();
  const { meNotificationTriage } = await import('../../../src/routes/me-notification-triage');
  const { meInbound } = await import('../../../src/routes/me-inbound');
  const settingsApp = appWithSession(
    new Hono().route('/settings', meNotificationTriage as never),
    fakeSession(person.userId),
  );
  const inboundApp = appWithSession(
    new Hono().route('/me/inbound', meInbound as never),
    fakeSession(person.userId),
  );
  const enableRes = await settingsApp.request('/settings', {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ enabled: true }),
  });
  expect(enableRes.status).toBe(200);
  const settings = (await enableRes.json()) as { enabled: boolean; enabledAt: number };
  const sourceId = await registerDevice(person.app);
  return { ...person, inboundApp, sourceId, enabledAt: settings.enabledAt };
}

async function sendInbound(
  app: Awaited<ReturnType<typeof setupPersonWithInbound>>['inboundApp'],
  sourceId: string,
  items: ReturnType<typeof notificationItem>[],
) {
  const response = await app.request('/me/inbound', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      schemaVersion: 1,
      sourceId,
      events: items.map((item) => ({
        id: item.id,
        type: 'platform.notification.captured',
        occurredAt: item.capturedAt,
        payload: item,
      })),
    }),
  });
  expect(response.status).toBe(200);
  return response.json() as Promise<{ events: { id: string; status: string }[] }>;
}

async function readTriageIds(hubId: string): Promise<string[]> {
  const mod = await deviceNotificationDb();
  const rows = await mod.db
    .select({ notificationId: mod.notificationTriageEvent.notificationId })
    .from(mod.notificationTriageEvent)
    .where(eq(mod.notificationTriageEvent.hubId, hubId));
  return rows.map((row) => row.notificationId);
}

async function readStoredNotificationIds(hubId: string): Promise<string[]> {
  const mod = await deviceNotificationDb();
  const rows = await mod.db
    .select({ id: mod.deviceNotification.id })
    .from(mod.deviceNotification)
    .where(eq(mod.deviceNotification.hubId, hubId));
  return rows.map((row) => row.id);
}

describe('Slack workspace deduplication in notification triage enqueue', () => {
  it('suppresses triage rows for connected Slack workspace captures while preserving raw storage and emitting zero content logs', async () => {
    const f = await setupPersonWithInbound();
    await seedSlackGrant({
      userId: f.userId,
      connection: {
        externalWorkspaceId: 'T01234567',
        externalWorkspaceName: 'Acme Corp',
        account: 'Acme Corp',
      },
    });
    const secretTitle = 'Secret Launch Title 9876';
    const secretBody = 'Confidential contract number 445566';
    const secretSender = 'Priya SecretSender';
    const byId = notificationItem({
      appId: 'com.Slack',
      appName: 'Slack',
      kind: 'message',
      capturedAt: f.enabledAt + 10,
      title: secretTitle,
      body: secretBody,
      lines: [secretBody],
      android: {
        channelId: 'T01234567_messages',
        category: 'msg',
        whenAt: f.enabledAt + 5,
        shortcutId: 'T01234567-C01234',
      },
      messages: [
        {
          id: ulid(),
          threadId: 'T01234567:C01234',
          sender: secretSender,
          sentAt: f.enabledAt + 5,
          text: secretBody,
          identity: `msg-${ulid()}`,
        },
      ],
    });
    const byName = notificationItem({
      appId: 'com.slack',
      appName: 'Slack',
      kind: 'message',
      capturedAt: f.enabledAt + 20,
      subtitle: 'Acme Corp',
      threadTitle: '#engineering (Acme Corp)',
      title: secretTitle,
      body: secretBody,
    });

    const logSpies = [
      vi.spyOn(console, 'log').mockImplementation(() => undefined),
      vi.spyOn(console, 'info').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
      vi.spyOn(console, 'debug').mockImplementation(() => undefined),
    ];
    try {
      const result = await sendInbound(f.inboundApp, f.sourceId, [byId, byName]);
      expect(result.events).toEqual([
        { id: byId.id, status: 'stored' },
        { id: byName.id, status: 'stored' },
      ]);
      const logged = logSpies.flatMap((spy) => spy.mock.calls.flat()).join(' ');
      expect(logged).not.toContain(secretTitle);
      expect(logged).not.toContain(secretBody);
      expect(logged).not.toContain(secretSender);
    } finally {
      for (const spy of logSpies) spy.mockRestore();
    }

    expect(await readStoredNotificationIds(f.hubId)).toEqual(
      expect.arrayContaining([byId.id, byName.id]),
    );
    expect(await readTriageIds(f.hubId)).toEqual([]);
  });

  it('keeps unrelated Slack workspaces and non-Slack apps in triage within a mixed batch', async () => {
    const f = await setupPersonWithInbound();
    await seedSlackGrant({
      userId: f.userId,
      connection: {
        externalWorkspaceId: 'T01234567',
        externalWorkspaceName: 'Acme',
        account: 'Acme',
      },
    });
    const suppressed = notificationItem({
      appId: 'com.Slack',
      appName: 'Slack',
      kind: 'message',
      capturedAt: f.enabledAt + 10,
      android: {
        channelId: 'T01234567_dm',
        category: 'msg',
        whenAt: f.enabledAt + 5,
        shortcutId: null,
      },
    });
    const otherTeamSameName = notificationItem({
      appId: 'com.Slack',
      appName: 'Slack',
      kind: 'message',
      capturedAt: f.enabledAt + 11,
      subtitle: 'Acme',
      android: {
        channelId: 'T09999999_dm',
        category: 'msg',
        whenAt: f.enabledAt + 5,
        shortcutId: null,
      },
    });
    const prefixOverlap = notificationItem({
      appId: 'com.Slack',
      appName: 'Slack',
      kind: 'message',
      capturedAt: f.enabledAt + 12,
      subtitle: 'Acme Labs',
    });
    const bodyMentionOnly = notificationItem({
      appId: 'com.Slack',
      appName: 'Slack',
      kind: 'message',
      capturedAt: f.enabledAt + 13,
      subtitle: 'Personal',
      body: 'Please ask Acme about the invoice.',
    });
    const gmail = notificationItem({
      appId: 'com.google.android.gm',
      appName: 'Gmail',
      kind: 'email',
      capturedAt: f.enabledAt + 14,
      subtitle: 'Acme',
      android: {
        channelId: 'T01234567_mail',
        category: 'email',
        whenAt: f.enabledAt + 5,
        shortcutId: null,
      },
    });

    const result = await sendInbound(f.inboundApp, f.sourceId, [
      suppressed,
      otherTeamSameName,
      prefixOverlap,
      bodyMentionOnly,
      gmail,
    ]);
    expect(result.events.every((entry) => entry.status === 'stored')).toBe(true);
    expect(await readStoredNotificationIds(f.hubId)).toHaveLength(5);
    const triageIds = await readTriageIds(f.hubId);
    expect(triageIds).not.toContain(suppressed.id);
    expect(triageIds.sort()).toEqual(
      [otherTeamSameName.id, prefixOverlap.id, bodyMentionOnly.id, gmail.id].sort(),
    );
  });

  it('automatically resumes Android triage when the Slack grant is error, disconnected, or pending', async () => {
    for (const status of ['error', 'disconnected', 'pending'] as const) {
      const f = await setupPersonWithInbound();
      await seedSlackGrant({
        userId: f.userId,
        status,
        connection: {
          externalWorkspaceId: 'T01234567',
          externalWorkspaceName: 'Acme Corp',
          account: 'Acme Corp',
        },
      });
      const slackNote = notificationItem({
        appId: 'com.Slack',
        appName: 'Slack',
        kind: 'message',
        capturedAt: f.enabledAt + 10,
        subtitle: 'Acme Corp',
        android: {
          channelId: 'T01234567_messages',
          category: 'msg',
          whenAt: f.enabledAt + 5,
          shortcutId: null,
        },
      });
      const result = await sendInbound(f.inboundApp, f.sourceId, [slackNote]);
      expect(result.events).toEqual([{ id: slackNote.id, status: 'stored' }]);
      expect(await readTriageIds(f.hubId)).toEqual([slackNote.id]);
    }
  });

  it('ignores grants from orgs without active unarchived membership or archived integrations/orgs', async () => {
    const f = await setupPersonWithInbound();
    const otherPerson = await seedDevicePerson('Other');
    await seedSlackGrant({
      userId: otherPerson.userId,
      connection: { externalWorkspaceId: 'T01234567', externalWorkspaceName: 'Acme Corp' },
    });
    await seedSlackGrant({
      userId: f.userId,
      activeMembership: false,
      connection: { externalWorkspaceId: 'T01234567', externalWorkspaceName: 'Acme Corp' },
    });
    await seedSlackGrant({
      userId: f.userId,
      membershipArchived: true,
      connection: { externalWorkspaceId: 'T01234567', externalWorkspaceName: 'Acme Corp' },
    });
    await seedSlackGrant({
      userId: f.userId,
      orgArchived: true,
      connection: { externalWorkspaceId: 'T01234567', externalWorkspaceName: 'Acme Corp' },
    });
    await seedSlackGrant({
      userId: f.userId,
      integrationArchived: true,
      connection: { externalWorkspaceId: 'T01234567', externalWorkspaceName: 'Acme Corp' },
    });
    const slackNote = notificationItem({
      appId: 'com.Slack',
      appName: 'Slack',
      kind: 'message',
      capturedAt: f.enabledAt + 10,
      subtitle: 'Acme Corp',
      android: {
        channelId: 'T01234567_messages',
        category: 'msg',
        whenAt: f.enabledAt + 5,
        shortcutId: null,
      },
    });
    await sendInbound(f.inboundApp, f.sourceId, [slackNote]);
    expect(await readTriageIds(f.hubId)).toEqual([slackNote.id]);
  });

  it('stops suppressing immediately after a connected grant transitions to error or disconnected', async () => {
    const f = await setupPersonWithInbound();
    const { integrationId } = await seedSlackGrant({
      userId: f.userId,
      status: 'connected',
      connection: { externalWorkspaceId: 'T01234567', externalWorkspaceName: 'Acme Corp' },
    });
    const first = notificationItem({
      appId: 'com.Slack',
      appName: 'Slack',
      kind: 'message',
      capturedAt: f.enabledAt + 10,
      subtitle: 'Acme Corp',
    });
    await sendInbound(f.inboundApp, f.sourceId, [first]);
    expect(await readTriageIds(f.hubId)).toEqual([]);

    const mod = await deviceNotificationDb();
    await mod.db
      .update(mod.integration)
      .set({ status: 'error' })
      .where(eq(mod.integration.id, integrationId));

    const second = notificationItem({
      appId: 'com.Slack',
      appName: 'Slack',
      kind: 'message',
      capturedAt: f.enabledAt + 20,
      subtitle: 'Acme Corp',
    });
    await sendInbound(f.inboundApp, f.sourceId, [second]);
    expect(await readTriageIds(f.hubId)).toEqual([second.id]);
  });
});
