/**
 * `@docket/api` — outbound Slack automation action handler tests.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient, SlackApiError, type SlackClient } from '@docket/integrations';
import { assertDefined } from '@docket/test-utils';

import { projectSlackMention, type AutomationEvent } from '../../../src/lib/automation/event';
import type { buildAutomationRegistry as BuildAutomationRegistry } from '../../../src/lib/automation/handlers';
import { isSlackEventBotEcho } from '../../../src/lib/automation/slack-handlers';
import { getDb, one, seedBaseOrg, seedTask } from '../../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let buildAutomationRegistry!: typeof BuildAutomationRegistry;

const OCCURRED_AT = new Date('2026-12-28T15:00:00Z');

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  ({ buildAutomationRegistry } = await import('../../../src/lib/automation/handlers'));
});

interface SeededSlackOrg extends Awaited<ReturnType<typeof seedBaseOrg>> {
  readonly integrationId: string;
  readonly slackTeamId: string;
}

async function seedSlackOrg(
  slackTeamId = 'T_AUTOMATION',
  appActorId = 'U_DOCKET_BOT',
): Promise<SeededSlackOrg> {
  const base = await seedBaseOrg(db, schema);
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
        connection: { externalWorkspaceId: slackTeamId, appActorId },
      })
      .returning({ id: schema.integration.id }),
  );
  return { ...base, integrationId: intg.id, slackTeamId };
}
describe('outbound Slack automation action handlers', () => {
  it('posts messages, blocks cross-org integrations, validates params, and ignores bot echoes', async () => {
    const org = await seedSlackOrg('T_OUT', 'U_OWN_BOT');
    const otherOrg = await seedSlackOrg('T_OTHER');
    const client = new MockSlackClient();
    const registry = buildAutomationRegistry({
      mailApplier: async () => undefined,
      slackClientResolver: async () => client,
    });
    const postMessage = assertDefined(registry.get('slack.postMessage'));
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);

    const mentionEvent = assertDefined(
      projectSlackMention({
        organizationId: org.orgId,
        teamId: 'T_OUT',
        channelId: 'C_ENG',
        messageTs: '1700003000.000100',
        text: 'Deploy completed',
        slackUserId: 'U_HUMAN',
        occurredAt: OCCURRED_AT,
      }),
    );

    // Valid call uses originating channel.
    await postMessage.run({ event: mentionEvent }, { text: 'Logged in Docket.' });
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]).toMatchObject({
      method: 'chat.postMessage',
      payload: { channel: 'C_ENG', text: 'Logged in Docket.' },
    });

    // Invalid params no-op.
    await postMessage.run({ event: mentionEvent }, { text: '' });
    // Cross-org integrationId is refused.
    await postMessage.run(
      { event: mentionEvent },
      { text: 'Should not send', integrationId: otherOrg.integrationId },
    );
    // Matching org bot user id is suppressed as a bot echo.
    await postMessage.run(
      {
        event: {
          ...mentionEvent,
          detail: { ...mentionEvent.detail, slackUserId: 'U_OWN_BOT' },
        },
      },
      { text: 'Self echo' },
    );
    expect(client.calls).toHaveLength(1);
    infoSpy.mockRestore();
  });

  it('adds reactions on Slack targets (including from Anchor Cards) and treats already_reacted as idempotent', async () => {
    const org = await seedSlackOrg('T_REACT');
    const createdTask = await seedTask(db, schema, org.statusId, {
      organizationId: org.orgId,
      teamId: org.teamId,
      title: 'Finalize manifest',
      state: 'todo',
    });
    await db.insert(schema.slackAnchorCard).values({
      organizationId: org.orgId,
      integrationId: org.integrationId,
      taskId: createdTask.id,
      teamId: 'T_REACT',
      channelId: 'C_EVENTS',
      sourceMessageTs: '1700004000.000100',
      anchorMessageTs: '1700004000.000200',
    });

    interface ReactionInput {
      readonly channel: string;
      readonly timestamp: string;
      readonly name: string;
    }
    const recorded: ReactionInput[] = [];
    const client: SlackClient = new MockSlackClient();
    const reactionsAdd = vi.fn(async (input: ReactionInput) => {
      recorded.push(input);
      if (recorded.length === 2) {
        throw new SlackApiError('reactions.add', 'already_reacted', 200);
      }
      return { ok: true as const };
    });
    client.reactionsAdd = reactionsAdd;

    const registry = buildAutomationRegistry({
      mailApplier: async () => undefined,
      slackClientResolver: async () => client,
    });
    const react = assertDefined(registry.get('slack.react'));
    const completedEvent: AutomationEvent = {
      organizationId: org.orgId,
      kind: 'completed',
      source: 'docket',
      subjectType: 'task',
      subjectId: createdTask.id,
      entityKind: 'work_item',
      subjectTitle: 'Finalize manifest',
      detail: {},
      occurredAt: OCCURRED_AT,
    };

    await react.run({ event: completedEvent }, { name: ':white_check_mark:' });
    await expect(
      react.run({ event: completedEvent }, { name: 'white_check_mark' }),
    ).resolves.toBeUndefined();

    expect(recorded).toEqual([
      { channel: 'C_EVENTS', timestamp: '1700004000.000100', name: 'white_check_mark' },
      { channel: 'C_EVENTS', timestamp: '1700004000.000100', name: 'white_check_mark' },
    ]);
  });

  it('replies in thread with reply_broadcast: true for completion receipts', async () => {
    const org = await seedSlackOrg('T_REPLY');
    const client = new MockSlackClient();
    const registry = buildAutomationRegistry({
      mailApplier: async () => undefined,
      slackClientResolver: async () => client,
    });
    const replyThread = assertDefined(registry.get('slack.replyThread'));

    const event = assertDefined(
      projectSlackMention({
        organizationId: org.orgId,
        teamId: 'T_REPLY',
        channelId: 'C_LAUNCH',
        threadTs: '1700005000.000100',
        messageTs: '1700005000.000200',
        text: 'Launch checklist',
        slackUserId: 'U_PRIYA',
        occurredAt: OCCURRED_AT,
      }),
    );

    await replyThread.run(
      { event },
      { text: 'Completed with final deliverable attached.', reply_broadcast: true },
    );

    expect(client.calls).toEqual([
      {
        method: 'chat.postMessage',
        payload: {
          channel: 'C_LAUNCH',
          text: 'Completed with final deliverable attached.',
          threadTs: '1700005000.000100',
          replyBroadcast: true,
          unfurlLinks: false,
          unfurlMedia: false,
        },
      },
    ]);
  });

  it('detects bot echoes via bot_id, subtype, whitespace strings, and ownBotUserId detail', () => {
    const base: AutomationEvent = {
      organizationId: 'org1',
      kind: 'mention',
      source: 'slack',
      entityKind: 'message',
      detail: { text: '   ' },
      occurredAt: OCCURRED_AT,
    };
    expect(isSlackEventBotEcho({ ...base, detail: { bot_id: 'B1' } })).toBe(true);
    expect(isSlackEventBotEcho({ ...base, detail: { subtype: 'bot_message' } })).toBe(true);
    expect(
      isSlackEventBotEcho({ ...base, detail: { user: 'U_SELF', ownBotUserId: 'U_SELF' } }),
    ).toBe(true);
    expect(isSlackEventBotEcho({ ...base, detail: { user: 'U_OTHER', text: '   ' } })).toBe(false);
  });

  it('skips cleanly when client resolver, integration, teamId, or targets are missing', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const org = await seedSlackOrg('T_GAPS');
    const noTeamOrg = await seedBaseOrg(db, schema);
    await db.insert(schema.integration).values({
      organizationId: noTeamOrg.orgId,
      provider: 'slack',
      pattern: 'connector',
      roles: ['signal'],
      status: 'connected',
      createdBy: noTeamOrg.humanActorId,
      connection: {},
    });

    const noResolverRegistry = buildAutomationRegistry({
      mailApplier: async () => undefined,
    });
    const baseEvent: AutomationEvent = {
      organizationId: org.orgId,
      kind: 'updated',
      source: 'docket',
      subjectType: 'project',
      subjectId: 'proj_1',
      entityKind: 'work_item',
      detail: {},
      occurredAt: OCCURRED_AT,
    };
    await assertDefined(noResolverRegistry.get('slack.postMessage')).run(
      { event: baseEvent },
      { text: 'No resolver' },
    );

    const nullClientRegistry = buildAutomationRegistry({
      mailApplier: async () => undefined,
      slackClientResolver: async () => null,
    });
    await assertDefined(nullClientRegistry.get('slack.postMessage')).run(
      { event: baseEvent },
      { text: 'Null client', channel: 'C1' },
    );

    const client = new MockSlackClient();
    const registry = buildAutomationRegistry({
      mailApplier: async () => undefined,
      slackClientResolver: async () => client,
    });

    // Missing integration in org with no Slack connection.
    const bareOrg = await seedBaseOrg(db, schema);
    await assertDefined(registry.get('slack.react')).run(
      { event: { ...baseEvent, organizationId: bareOrg.orgId } },
      { name: 'eyes' },
    );
    await assertDefined(registry.get('slack.replyThread')).run(
      { event: { ...baseEvent, organizationId: bareOrg.orgId } },
      { text: 'No integration' },
    );

    // Connected integration missing externalWorkspaceId.
    await assertDefined(registry.get('slack.postMessage')).run(
      { event: { ...baseEvent, organizationId: noTeamOrg.orgId } },
      { text: 'No teamId', channel: 'C1' },
    );

    // Bot echo on Slack source event is skipped before hitting client.
    await assertDefined(registry.get('slack.postMessage')).run(
      { event: { ...baseEvent, source: 'slack', detail: { botId: 'B_ECHO' } } },
      { text: 'Echo', channel: 'C1' },
    );

    // Missing channel / timestamp / thread targets and invalid params.
    await assertDefined(registry.get('slack.postMessage')).run(
      { event: baseEvent },
      { text: 'No channel' },
    );
    await assertDefined(registry.get('slack.react')).run({ event: baseEvent }, { name: '' });
    await assertDefined(registry.get('slack.react')).run({ event: baseEvent }, { name: ':::' });
    await assertDefined(registry.get('slack.react')).run({ event: baseEvent }, { name: 'eyes' });
    await assertDefined(registry.get('slack.replyThread')).run({ event: baseEvent }, { text: '' });
    await assertDefined(registry.get('slack.replyThread')).run(
      { event: baseEvent },
      { text: 'No thread' },
    );

    expect(client.calls).toHaveLength(0);
    infoSpy.mockRestore();
  });

  it('resolves targets from slackBoundThread and slack_thread attachments, and selects preferred teamId', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const org = await seedSlackOrg('T_PRIMARY', '');
    await db.insert(schema.integration).values({
      organizationId: org.orgId,
      provider: 'slack',
      pattern: 'connector',
      roles: ['signal'],
      status: 'connected',
      createdBy: org.humanActorId,
      connection: { externalWorkspaceId: 'T_SECONDARY' },
    });

    const boundTask = await seedTask(db, schema, org.statusId, {
      organizationId: org.orgId,
      teamId: org.teamId,
      title: 'Bound thread target',
      state: 'todo',
    });
    await db.insert(schema.slackBoundThread).values({
      organizationId: org.orgId,
      integrationId: org.integrationId,
      taskId: boundTask.id,
      teamId: 'T_SECONDARY',
      channelId: 'C_BOUND',
      threadTs: '1700006000.000100',
      mode: 'explicit_only',
    });

    const attTask = await seedTask(db, schema, org.statusId, {
      organizationId: org.orgId,
      teamId: org.teamId,
      title: 'Attachment target',
      state: 'todo',
    });
    await db.insert(schema.attachment).values({
      organizationId: org.orgId,
      subjectType: 'task',
      subjectId: attTask.id,
      kind: 'slack_thread',
      title: 'Thread ref',
      sourceIntegrationId: org.integrationId,
      metadata: {
        channelId: 'C_ATT',
        threadTs: '1700007000.000100',
        teamId: 'T_PRIMARY',
      },
    });

    const emptyAttTask = await seedTask(db, schema, org.statusId, {
      organizationId: org.orgId,
      teamId: org.teamId,
      title: 'Non-object metadata target',
      state: 'todo',
    });
    await db.insert(schema.attachment).values({
      organizationId: org.orgId,
      subjectType: 'task',
      subjectId: emptyAttTask.id,
      kind: 'slack_thread',
      title: 'Broken ref',
      sourceIntegrationId: org.integrationId,
      metadata: null,
    });

    const resolvedTeams: string[] = [];
    const client = new MockSlackClient();
    const registry = buildAutomationRegistry({
      mailApplier: async () => undefined,
      slackClientResolver: async (ref) => {
        resolvedTeams.push(ref.teamId);
        return client;
      },
    });

    await assertDefined(registry.get('slack.postMessage')).run(
      {
        event: {
          organizationId: org.orgId,
          kind: 'updated',
          source: 'docket',
          subjectType: 'task',
          subjectId: boundTask.id,
          entityKind: 'work_item',
          detail: {},
          occurredAt: OCCURRED_AT,
        },
      },
      { text: 'From bound thread', threadTs: '1700006000.000100', reply_broadcast: false },
    );

    await assertDefined(registry.get('slack.react')).run(
      {
        event: {
          organizationId: org.orgId,
          kind: 'updated',
          source: 'docket',
          subjectType: 'task',
          subjectId: attTask.id,
          entityKind: 'work_item',
          detail: {},
          occurredAt: OCCURRED_AT,
        },
      },
      { name: 'eyes' },
    );

    await assertDefined(registry.get('slack.replyThread')).run(
      {
        event: {
          organizationId: org.orgId,
          kind: 'updated',
          source: 'docket',
          subjectType: 'task',
          subjectId: emptyAttTask.id,
          entityKind: 'work_item',
          detail: {},
          occurredAt: OCCURRED_AT,
        },
      },
      { text: 'No target in broken metadata' },
    );

    // Reply falls back to messageTs when threadTs is absent; detail with channelId+threadTs skips task lookup.
    await assertDefined(registry.get('slack.replyThread')).run(
      {
        event: {
          organizationId: org.orgId,
          kind: 'mention',
          source: 'slack',
          entityKind: 'message',
          detail: { channelId: 'C_MSG', messageTs: '1700008000.000100' },
          occurredAt: OCCURRED_AT,
        },
      },
      { text: 'Reply via messageTs' },
    );

    expect(resolvedTeams).toContain('T_SECONDARY');
    expect(resolvedTeams).toContain('T_PRIMARY');

    // Non-already_reacted Slack errors must propagate.
    client.reactionsAdd = async () => {
      throw new SlackApiError('reactions.add', 'channel_not_found', 200);
    };
    await expect(
      assertDefined(registry.get('slack.react')).run(
        {
          event: {
            organizationId: org.orgId,
            kind: 'mention',
            source: 'slack',
            entityKind: 'message',
            detail: { channelId: 'C_ERR', threadTs: '1700009000.000100' },
            occurredAt: OCCURRED_AT,
          },
        },
        { name: 'eyes' },
      ),
    ).rejects.toBeInstanceOf(SlackApiError);
    infoSpy.mockRestore();
  });
});
