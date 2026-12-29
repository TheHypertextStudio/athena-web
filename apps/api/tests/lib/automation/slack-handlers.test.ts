/**
 * `@docket/api` — tests for Slack automation event projections, `teamId:channelId:threadTs`
 * routing convergence, cross-tenant actor checks, and outbound Slack action handlers.
 */
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient, SlackApiError, type SlackClient } from '@docket/integrations';
import { assertDefined } from '@docket/test-utils';

import {
  buildSlackThreadKey,
  projectInboundDraft,
  projectSlackBoundThreadReply,
  projectSlackEvent,
  projectSlackHuddleEnded,
  projectSlackMention,
  projectSlackReactionAdded,
  type AutomationEvent,
} from '../../../src/lib/automation/event';
import type { buildAutomationRegistry as BuildAutomationRegistry } from '../../../src/lib/automation/handlers';
import { ruleProvenance, runWithProvenance } from '../../../src/lib/provenance/context';
import type { routeInboundItemToTask as RouteInboundItemToTask } from '../../../src/lib/automation/route-task';
import { getDb, one, seedBaseOrg, seedTask, seedUserWithHub } from '../../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let buildAutomationRegistry!: typeof BuildAutomationRegistry;
let routeInboundItemToTask!: typeof RouteInboundItemToTask;

const OCCURRED_AT = new Date('2026-12-28T15:00:00Z');

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  ({ buildAutomationRegistry } = await import('../../../src/lib/automation/handlers'));
  ({ routeInboundItemToTask } = await import('../../../src/lib/automation/route-task'));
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
        connection: {
          externalWorkspaceId: slackTeamId,
          appActorId,
        },
      })
      .returning({ id: schema.integration.id }),
  );
  return { ...base, integrationId: intg.id, slackTeamId };
}

describe('Slack automation event projections', () => {
  it('projects reaction_added, bound_thread_reply, mention, and huddle_ended with canonical thread keys', () => {
    const key = buildSlackThreadKey('T1', 'C1', '1700000000.000100');

    const reaction = assertDefined(
      projectSlackReactionAdded({
        organizationId: 'org1',
        teamId: 'T1',
        channelId: 'C1',
        threadTs: '1700000000.000100',
        messageTs: '1700000000.000200',
        reaction: ':white_check_mark:',
        itemText: 'Ship the manifest',
        slackUserId: 'U_ALICE',
        occurredAt: OCCURRED_AT,
      }),
    );
    expect(reaction).toMatchObject({
      source: 'slack',
      kind: 'reaction',
      entityKind: 'message',
      externalId: key,
      subjectTitle: 'Ship the manifest',
      detail: {
        slackEventType: 'reaction_added',
        teamId: 'T1',
        channelId: 'C1',
        threadTs: '1700000000.000100',
        messageTs: '1700000000.000200',
        reaction: 'white_check_mark',
      },
    });

    const reply = assertDefined(
      projectSlackBoundThreadReply({
        organizationId: 'org1',
        teamId: 'T1',
        channelId: 'C1',
        threadTs: '1700000000.000100',
        messageTs: '1700000000.000300',
        taskId: 'task_1',
        text: 'Draft is ready for review',
        replyBroadcast: true,
        slackUserId: 'U_BOB',
        occurredAt: OCCURRED_AT,
      }),
    );
    expect(reply).toMatchObject({
      source: 'slack',
      kind: 'comment',
      entityKind: 'work_item',
      subjectType: 'task',
      subjectId: 'task_1',
      externalId: key,
      detail: {
        slackEventType: 'bound_thread_reply',
        replyBroadcast: true,
        text: 'Draft is ready for review',
      },
    });

    const mention = assertDefined(
      projectSlackMention({
        organizationId: 'org1',
        teamId: 'T1',
        channelId: 'C1',
        messageTs: '1700000000.000100',
        text: '@docket track booth shipping',
        slackUserId: 'U_CAROL',
        permalink: 'https://slack.test/archives/C1/p1700000000000100',
        occurredAt: OCCURRED_AT,
      }),
    );
    expect(mention).toMatchObject({
      source: 'slack',
      kind: 'mention',
      entityKind: 'message',
      externalId: key,
      externalUrl: 'https://slack.test/archives/C1/p1700000000000100',
      detail: {
        slackEventType: 'mention',
        text: '@docket track booth shipping',
      },
    });

    const huddle = assertDefined(
      projectSlackHuddleEnded({
        organizationId: 'org1',
        teamId: 'T1',
        channelId: 'C1',
        threadTs: '1700000000.000100',
        messageTs: '1700000000.000400',
        huddleId: 'H_123',
        summary: 'Agreed to launch on Tuesday',
        participantIds: ['U_ALICE', 'U_BOB'],
        durationSeconds: 900,
        occurredAt: OCCURRED_AT,
      }),
    );
    expect(huddle).toMatchObject({
      source: 'slack',
      kind: 'message',
      entityKind: 'thread',
      externalId: key,
      subjectTitle: 'Agreed to launch on Tuesday',
      detail: {
        slackEventType: 'huddle_ended',
        huddleId: 'H_123',
        participantIds: ['U_ALICE', 'U_BOB'],
        durationSeconds: 900,
      },
    });

    expect(
      projectSlackEvent({
        type: 'mention',
        organizationId: 'org1',
        teamId: 'T1',
        channelId: 'C1',
        messageTs: '1700000000.000100',
        text: 'Via union dispatcher',
        occurredAt: OCCURRED_AT,
      }),
    ).toMatchObject({ source: 'slack', kind: 'mention', externalId: key });
  });

  it('suppresses bot echoes during projection', () => {
    expect(
      projectSlackMention({
        organizationId: 'org1',
        teamId: 'T1',
        channelId: 'C1',
        messageTs: '1700000000.000100',
        text: 'Bot noise',
        botId: 'B_OTHER',
        occurredAt: OCCURRED_AT,
      }),
    ).toBeNull();

    expect(
      projectSlackReactionAdded({
        organizationId: 'org1',
        teamId: 'T1',
        channelId: 'C1',
        messageTs: '1700000000.000100',
        reaction: 'eyes',
        subtype: 'bot_message',
        occurredAt: OCCURRED_AT,
      }),
    ).toBeNull();

    expect(
      projectSlackHuddleEnded({
        organizationId: 'org1',
        teamId: 'T1',
        channelId: 'C1',
        messageTs: '1700000000.000100',
        slackUserId: 'U_BOT',
        ownBotUserId: 'U_BOT',
        occurredAt: OCCURRED_AT,
      }),
    ).toBeNull();
  });

  it('normalizes drained Slack events to teamId:channelId:threadTs in projectInboundDraft', () => {
    const projected = projectInboundDraft({
      organizationId: 'org1',
      kind: 'mention',
      source: 'slack',
      entityKind: 'message',
      docketEntityId: null,
      externalId: 'Ev_DELIVERY_999',
      title: 'Need eyes on Q1 budget',
      detail: { teamId: 'T9', channelId: 'C9', threadTs: '1700000009.000001' },
      occurredAt: OCCURRED_AT,
    });
    expect(projected.externalId).toBe('T9:C9:1700000009.000001');
  });
});

describe('Slack inbound_task_route convergence and cross-tenant guards', () => {
  it('converges repeated Slack thread events onto one task keyed by teamId:channelId:threadTs', async () => {
    const org = await seedSlackOrg('T_CONV');
    const threadTs = '1700001000.000100';
    const expectedKey = buildSlackThreadKey('T_CONV', 'C_OPS', threadTs);

    const firstEvent = assertDefined(
      projectSlackMention({
        organizationId: org.orgId,
        teamId: 'T_CONV',
        channelId: 'C_OPS',
        threadTs,
        messageTs: threadTs,
        text: 'Prepare launch checklist',
        actorId: org.humanActorId,
        permalink: 'https://slack.test/archives/C_OPS/p1700001000000100',
        occurredAt: OCCURRED_AT,
      }),
    );

    const created = await runWithProvenance(ruleProvenance('routing'), () =>
      routeInboundItemToTask(firstEvent, { priority: 'medium' }),
    );
    expect(created.kind).toBe('created');
    if (created.kind !== 'created') return;

    // A later reaction in the same thread carries a different messageTs and even a bare
    // externalId, yet must converge on the same task via detail.teamId:channelId:threadTs.
    const secondEvent: AutomationEvent = {
      organizationId: org.orgId,
      kind: 'reaction',
      source: 'slack',
      entityKind: 'message',
      subjectTitle: 'Updated reaction',
      externalId: 'delivery_id_2',
      detail: {
        teamId: 'T_CONV',
        channelId: 'C_OPS',
        threadTs,
        messageTs: '1700001000.000250',
        reaction: 'rocket',
      },
      actorId: org.humanActorId,
      occurredAt: new Date('2026-12-28T15:05:00Z'),
    };
    const updated = await routeInboundItemToTask(secondEvent, { priority: 'high' });
    expect(updated).toEqual({ kind: 'updated', taskId: created.taskId });

    const routes = await db
      .select()
      .from(schema.inboundTaskRoute)
      .where(
        and(
          eq(schema.inboundTaskRoute.organizationId, org.orgId),
          eq(schema.inboundTaskRoute.sourceSystem, 'slack'),
        ),
      );
    expect(routes).toHaveLength(1);
    expect(routes[0]?.sourceKey).toBe(expectedKey);
    expect(routes[0]?.taskId).toBe(created.taskId);

    const [taskRow] = await db
      .select({ priority: schema.task.priority })
      .from(schema.task)
      .where(eq(schema.task.id, created.taskId));
    expect(taskRow?.priority).toBe('high');
  });

  it('skips Slack events that lack a canonical teamId:channelId:threadTs key', async () => {
    const org = await seedSlackOrg('T_NOKEY');
    const outcome = await routeInboundItemToTask(
      {
        organizationId: org.orgId,
        kind: 'mention',
        source: 'slack',
        entityKind: 'message',
        subjectTitle: 'Missing thread coordinates',
        externalId: 'bare_delivery_id',
        detail: {},
        actorId: org.humanActorId,
        occurredAt: OCCURRED_AT,
      },
      {},
    );
    expect(outcome).toEqual({ kind: 'skipped', reason: 'no_source_key' });
  });

  it('enforces active target-workspace membership on cross-tenant Slack routing', async () => {
    const sourceOrg = await seedSlackOrg('T_CROSS');
    const targetOrg = await seedBaseOrg(db, schema);
    const outsiderUserId = await seedUserWithHub(db, schema, 'Outsider');
    await db
      .update(schema.actor)
      .set({ userId: outsiderUserId })
      .where(eq(schema.actor.id, sourceOrg.humanActorId));

    const event = assertDefined(
      projectSlackMention({
        organizationId: sourceOrg.orgId,
        teamId: 'T_CROSS',
        channelId: 'C_SHARED',
        threadTs: '1700002000.000100',
        messageTs: '1700002000.000100',
        text: 'Cross-tenant request',
        actorId: sourceOrg.humanActorId,
        occurredAt: OCCURRED_AT,
      }),
    );

    const rejected = await routeInboundItemToTask(event, { organizationId: targetOrg.orgId });
    expect(rejected).toEqual({ kind: 'skipped', reason: 'not_a_member' });

    const targetTasksBefore = await db
      .select()
      .from(schema.task)
      .where(eq(schema.task.organizationId, targetOrg.orgId));
    expect(targetTasksBefore).toHaveLength(0);

    // Grant active membership to the same user in targetOrg and verify routing succeeds there.
    const [targetActor] = await db
      .insert(schema.actor)
      .values({
        organizationId: targetOrg.orgId,
        userId: outsiderUserId,
        kind: 'human',
        displayName: 'Outsider',
        status: 'active',
      })
      .returning({ id: schema.actor.id });

    const accepted = await runWithProvenance(ruleProvenance('routing'), () =>
      routeInboundItemToTask(event, { organizationId: targetOrg.orgId }),
    );
    expect(accepted.kind).toBe('created');
    if (accepted.kind !== 'created') return;
    const [routedTask] = await db
      .select({ createdBy: schema.task.createdBy, organizationId: schema.task.organizationId })
      .from(schema.task)
      .where(eq(schema.task.id, accepted.taskId));
    expect(routedTask).toEqual({
      createdBy: assertDefined(targetActor).id,
      organizationId: targetOrg.orgId,
    });
  });
});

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
});
