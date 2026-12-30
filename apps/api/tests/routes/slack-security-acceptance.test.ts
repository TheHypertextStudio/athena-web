/**
 * `@docket/api` — end-to-end Slack security and launch acceptance suite.
 *
 * @remarks
 * Verifies the critical launch invariants defined in
 * `docs/design/proposals/2026-12-28-slack-integration-design-brief.md` (§1, §6, §7, §8) and
 * `docs/engineering/specs/slack-app-directory.md`.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient } from '@docket/integrations';
import { assertDefined } from '@docket/test-utils';

import { env } from '../../src/env';
import { projectSlackEvent, type AutomationEvent } from '../../src/lib/automation/event';
import { isSlackEventBotEcho } from '../../src/lib/automation/slack-handlers';
import { SLACK_USER_CAPTURE_SCOPES } from '../../src/lib/slack-app';
import {
  connectedSlackUsers,
  resolveSlackRecipients,
  slackMessageFacts,
} from '../../src/consumers/slack-relevance';
import {
  buildAnchorCardBlocks,
  buildAnchorCardControlTokens,
  SLACK_OVERFLOW_VALUE_MAX_LENGTH,
  verifyCompactAnchorCardControl,
  type AnchorCardSnapshot,
} from '../../src/services/slack/anchor-card-blocks';
import { APP_HOME_MODAL_IDS, signAppHomeToken } from '../../src/services/slack/app-home';
import { handleAppHomeAction } from '../../src/services/slack/app-home-actions';
import { enableBoundThread, ingestBoundThreadReply } from '../../src/services/slack/bound-threads';
import {
  evaluateAnchorCardBroadcast,
  resolveUserBroadcastChoice,
} from '../../src/services/slack/broadcast-policy';
import { routeSlackInboundEvent, type SlackRouterDeps } from '../../src/services/slack/router';
import { formatPrivateUnfurlCopy, handleSlackLinkShared } from '../../src/services/slack/unfurl';
import { getDb, one, seedUserWithHub } from '../support/routes-harness';
import {
  baseBroadcastInput,
  SECURITY_AUTH_SECRET,
  SECURITY_WEB_ORIGIN,
  seedOrgWithSlackTask,
} from './slack-security-fixtures';

const mutableEnv = env as {
  APP_MODE: string;
  SLACK_SIGNING_SECRET: string | undefined;
  BETTER_AUTH_SECRET: string;
};

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let ingestApp!: { request: (path: string, init?: RequestInit) => Response | Promise<Response> };

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  mutableEnv.BETTER_AUTH_SECRET = SECURITY_AUTH_SECRET;
  process.env['WEB_APP_URL'] = SECURITY_WEB_ORIGIN;
  ingestApp = (await import('../../src/routes/ingest')).default;
});

afterEach(() => {
  mutableEnv.APP_MODE = 'test';
  mutableEnv.SLACK_SIGNING_SECRET = undefined;
  vi.restoreAllMocks();
});

describe('Slack security and launch acceptance', () => {
  it('prevents private-title and cross-tenant disclosures across unfurl tiers', async () => {
    const teamId = 'T_UNFURL_SEC';
    const pub = await seedOrgWithSlackTask(db, schema, {
      slackTeamId: teamId,
      title: 'Public Launch Checklist',
    });
    const priv = await seedOrgWithSlackTask(db, schema, {
      slackTeamId: teamId,
      title: 'TOP_SECRET_EXECUTIVE_COMP',
      visibility: 'private',
    });
    const personal = await seedOrgWithSlackTask(db, schema, {
      slackTeamId: teamId,
      isPersonal: true,
      title: 'PERSONAL_MEDICAL_APPOINTMENT',
    });
    const foreign = await seedOrgWithSlackTask(db, schema, {
      slackTeamId: 'T_OTHER_ORG',
      title: 'FOREIGN_TENANT_ROADMAP',
    });

    const publicUrl = `${SECURITY_WEB_ORIGIN}/orgs/${pub.orgId}/tasks/${pub.taskId}`;
    const privateUrl = `${SECURITY_WEB_ORIGIN}/orgs/${priv.orgId}/tasks/${priv.taskId}`;
    const personalUrl = `${SECURITY_WEB_ORIGIN}/orgs/${personal.orgId}/tasks/${personal.taskId}`;
    const foreignUrl = `${SECURITY_WEB_ORIGIN}/orgs/${foreign.orgId}/tasks/${foreign.taskId}`;

    const client = new MockSlackClient();
    const result = await handleSlackLinkShared({
      teamId,
      channelId: 'C_SHARED',
      messageTs: '1700000001.000100',
      slackUserId: 'U_VIEWER',
      urls: [publicUrl, privateUrl, personalUrl, foreignUrl],
      allowedHosts: ['docket.security.test'],
      client,
      database: db,
    });

    expect(result.publicUrls).toEqual([publicUrl]);
    expect(result.privateUrls).toEqual([privateUrl, personalUrl, foreignUrl]);

    const unfurlCalls = client.calls.filter((call) => call.method === 'chat.unfurl');
    expect(unfurlCalls).toHaveLength(1);
    const unfurlJson = JSON.stringify(unfurlCalls[0]?.payload);
    expect(unfurlJson).toContain('Public Launch Checklist');
    expect(unfurlJson).not.toContain('TOP_SECRET_EXECUTIVE_COMP');
    expect(unfurlJson).not.toContain('PERSONAL_MEDICAL_APPOINTMENT');
    expect(unfurlJson).not.toContain('FOREIGN_TENANT_ROADMAP');

    const ephemeralCalls = client.calls.filter((call) => call.method === 'chat.postEphemeral');
    expect(ephemeralCalls).toHaveLength(3);
    const ephemeralJson = JSON.stringify(ephemeralCalls);
    expect(ephemeralJson).toContain(formatPrivateUnfurlCopy('task'));
    expect(ephemeralJson).not.toContain('TOP_SECRET_EXECUTIVE_COMP');
    expect(ephemeralJson).not.toContain('PERSONAL_MEDICAL_APPOINTMENT');
    expect(ephemeralJson).not.toContain('FOREIGN_TENANT_ROADMAP');
  });

  it('isolates multi-user DMs using apps.event.authorizations.list and fails closed', async () => {
    expect(SLACK_USER_CAPTURE_SCOPES).toContain('authorizations:read');
    const teamId = 'T_DM_ISO';
    const userA = await seedOrgWithSlackTask(db, schema, {
      slackTeamId: teamId,
      slackUserId: 'U_DM_A',
      title: 'A task',
    });
    const userBId = await seedUserWithHub(db, schema, 'dm-user-b');
    const actorB = one(
      await db
        .insert(schema.actor)
        .values({
          organizationId: userA.orgId,
          kind: 'human',
          displayName: 'User B',
          userId: userBId,
        })
        .returning({ id: schema.actor.id }),
    );
    await db.insert(schema.integration).values({
      organizationId: userA.orgId,
      provider: 'slack',
      pattern: 'connector',
      roles: ['signal'],
      status: 'connected',
      externalAccountId: 'U_DM_B',
      connection: { externalWorkspaceId: teamId },
      createdBy: actorB.id,
    });

    const connected = await connectedSlackUsers(userA.orgId, teamId);
    const facts = assertDefined(
      slackMessageFacts({
        type: 'event_callback',
        team_id: teamId,
        event_context: 'ctx_dm_1',
        authorizations: [],
        event: {
          type: 'message',
          channel: 'D_SECRET_1',
          channel_type: 'im',
          user: 'U_SENDER',
          text: 'Private DM body',
          ts: '1700000010.000100',
        },
      }),
    );

    const client = new MockSlackClient({
      eventAuthorizations: {
        ctx_dm_1: [
          {
            enterpriseId: null,
            teamId,
            userId: 'U_DM_A',
            isBot: false,
            isEnterpriseInstall: false,
          },
        ],
      },
    });
    const isolated = await resolveSlackRecipients(userA.orgId, facts, connected, {
      slackClient: client,
    });
    expect(client.calls.some((call) => call.method === 'apps.event.authorizations.list')).toBe(
      true,
    );
    expect(isolated.get(userA.userId)).toBe('mention');
    expect(isolated.has(userBId)).toBe(false);

    const failingClient = {
      appsEventAuthorizationsList: vi.fn(async () => {
        throw new Error('slack_api_unavailable');
      }),
    };
    const failClosed = await resolveSlackRecipients(userA.orgId, facts, connected, {
      slackClient: failingClient,
    });
    expect(failClosed.size).toBe(0);
  });

  it('enforces Anchor Card burst cooldown (2+ in 10 min) and privacy hard-locks', () => {
    const cooled = evaluateAnchorCardBroadcast(baseBroadcastInput({ recentBroadcastCount: 2 }));
    expect(cooled).toMatchObject({ broadcast: false, disabled: false, rule: 'burst_cooldown' });

    const personal = evaluateAnchorCardBroadcast(baseBroadcastInput({ isPersonalWorkspace: true }));
    expect(personal).toMatchObject({ broadcast: false, disabled: true, rule: 'privacy_block' });
    expect(resolveUserBroadcastChoice(personal, true)).toBe(false);

    const priv = evaluateAnchorCardBroadcast(baseBroadcastInput({ visibility: 'private' }));
    expect(priv).toMatchObject({ broadcast: false, disabled: true, rule: 'privacy_block' });
    expect(resolveUserBroadcastChoice(priv, true)).toBe(false);

    const crossOrg = evaluateAnchorCardBroadcast(
      baseBroadcastInput({
        destinationOrganizationId: 'org_a',
        channelLinkedOrganizationId: 'org_b',
        channelBroadcastMode: 'always_broadcast',
      }),
    );
    expect(crossOrg).toMatchObject({ broadcast: false, disabled: true, rule: 'privacy_block' });
    expect(resolveUserBroadcastChoice(crossOrg, true)).toBe(false);
  });

  it('keeps every overflow value <= 75 chars with full 256-bit HMAC verification', () => {
    const nowMs = Date.parse('2026-12-29T12:00:00.000Z');
    const context = {
      organizationId: '01JZZZZZZZZZZZZZZZZZZZZZZZ',
      taskId: '01JYYYYYYYYYYYYYYYYYYYYYYY',
      teamId: 'T0123456789ABCDEF',
      channelId: 'C0123456789ABCDEF',
      sourceMessageTs: '1767000000.123456',
    };
    const tokens = buildAnchorCardControlTokens(context, nowMs);
    const snapshot: AnchorCardSnapshot = {
      taskId: context.taskId,
      taskKey: 'DKT-142',
      title: 'Verify HMAC length ceiling',
      stateLabel: 'In progress',
      stateCategory: 'started',
      assigneeName: 'Priya',
      targetDateLabel: 'Due Jan 8',
      openUrl: `${SECURITY_WEB_ORIGIN}/orgs/${context.organizationId}/tasks/${context.taskId}`,
    };
    const blocks = buildAnchorCardBlocks(snapshot, tokens);
    const actionsBlock = blocks.find((block) => block.type === 'actions');
    const elements =
      actionsBlock && 'elements' in actionsBlock && Array.isArray(actionsBlock.elements)
        ? actionsBlock.elements
        : [];
    const overflow = elements.find((el) => el.type === 'overflow');
    const options = overflow?.options ?? [];
    expect(options).toHaveLength(4);

    for (const option of options) {
      const value = option.value ?? '';
      expect(value.length).toBeGreaterThan(0);
      expect(value.length).toBeLessThanOrEqual(SLACK_OVERFLOW_VALUE_MAX_LENGTH);
      expect(value.split('.')[3] ?? '').toHaveLength(43);
      expect(verifyCompactAnchorCardControl(value, context, nowMs)).not.toBeNull();
      const tampered = `${value.slice(0, -1)}${value.endsWith('A') ? 'B' : 'A'}`;
      expect(verifyCompactAnchorCardControl(tampered, context, nowMs)).toBeNull();
      expect(
        verifyCompactAnchorCardControl(value, { ...context, organizationId: 'evil' }, nowMs),
      ).toBeNull();
      expect(
        verifyCompactAnchorCardControl(value, context, nowMs + 8 * 24 * 60 * 60_000),
      ).toBeNull();
    }
  });

  it('suppresses bot echoes across ingest, bound threads, automations, and router', async () => {
    const teamId = 'T_BOT_ECHO_ALL';
    const fx = await seedOrgWithSlackTask(db, schema, {
      slackTeamId: teamId,
      title: 'Bound Task',
      appActorId: 'U_OWN_BOT',
      planProduct: 'docket_pro',
    });

    const ingestRes = await ingestApp.request('/slack', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'event_callback',
        team_id: teamId,
        event_id: 'Ev_echo_qa_1',
        event: { type: 'message', user: 'U_OWN_BOT', text: 'echo' },
      }),
    });
    expect(await ingestRes.json()).toEqual({ received: true, ignored: 'bot_echo' });

    await enableBoundThread(
      {
        organizationId: fx.orgId,
        integrationId: fx.integrationId,
        taskId: fx.taskId,
        teamId,
        channelId: 'C_BOUND',
        threadTs: '1700000020.000100',
        mode: 'mirror_all_replies',
      },
      db,
    );
    const boundEcho = await ingestBoundThreadReply(
      {
        teamId,
        channelId: 'C_BOUND',
        threadTs: '1700000020.000100',
        messageTs: '1700000021.000100',
        authorSlackUserId: 'U_OWN_BOT',
        text: 'bot echo reply',
        trigger: 'plain_reply',
      },
      { database: db, ownBotUserId: 'U_OWN_BOT' },
    );
    expect(boundEcho).toEqual({ synced: false, reason: 'bot_echo' });

    expect(
      projectSlackEvent({
        type: 'bound_thread_reply',
        organizationId: fx.orgId,
        taskId: fx.taskId,
        teamId,
        channelId: 'C_BOUND',
        threadTs: '1700000020.000100',
        messageTs: '1700000022.000100',
        text: 'echo',
        occurredAt: new Date(),
        botId: 'B_SELF',
      }),
    ).toBeNull();
    const fakeEvent: AutomationEvent = {
      kind: 'created',
      source: 'slack',
      organizationId: fx.orgId,
      occurredAt: new Date(),
      detail: { bot_id: 'B_SELF' },
    };
    expect(isSlackEventBotEcho(fakeEvent)).toBe(true);

    const dispatchSpy = vi.fn(async () => true);
    const ingestSpy = vi.fn();
    const routerDeps: SlackRouterDeps = {
      ownBotUserId: 'U_OWN_BOT',
      dispatchAutomationEvent: dispatchSpy,
      ingestBoundThreadReply: ingestSpy,
    };
    expect(
      await routeSlackInboundEvent(
        {
          teamId,
          event: {
            type: 'message',
            channel: 'C_BOUND',
            ts: '1700000023.000100',
            thread_ts: '1700000020.000100',
            user: 'U_OWN_BOT',
            text: 'echo',
          },
        },
        routerDeps,
      ),
    ).toEqual({ handled: false, reason: 'bot_echo' });
    expect(
      await routeSlackInboundEvent(
        {
          teamId,
          event: {
            type: 'app_mention',
            channel: 'C_BOUND',
            ts: '1700000024.000100',
            bot_id: 'B_ECHO',
            user: 'U_HUMAN',
            text: 'ping',
          },
        },
        routerDeps,
      ),
    ).toEqual({ handled: false, reason: 'bot_echo' });
    expect(ingestSpy).not.toHaveBeenCalled();
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('opens the defer_reason modal on the 3rd App Home deferral (409)', async () => {
    const teamId = 'T_DEFER_HOME';
    const now = new Date();
    const fx = await seedOrgWithSlackTask(db, schema, {
      slackTeamId: teamId,
      slackUserId: 'U_DEFER_OWNER',
      title: 'Decision task',
    });
    await db.insert(schema.account).values({
      userId: fx.userId,
      providerId: 'slack',
      accountId: 'U_DEFER_OWNER',
      accessToken: 'mock',
      scope: 'users.profile:write',
    });
    const sessionRow = one(
      await db
        .insert(schema.agentSession)
        .values({
          executorKind: 'athena',
          ownerUserId: fx.userId,
          contextOrganizationId: fx.orgId,
          taskId: fx.taskId,
          kind: 'chat',
          trigger: 'delegation',
          status: 'awaiting_approval',
          currentStep: 'Waiting for approval',
        })
        .returning({ id: schema.agentSession.id }),
    );
    await db.insert(schema.sessionActivity).values({
      sessionId: sessionRow.id,
      organizationId: null,
      type: 'action',
      approvalStatus: 'proposed',
      proposalGroupId: 'grp_qa_1',
      body: {
        text: 'Update task status',
        action: {
          kind: 'update_task',
          summary: 'Update task status',
          toolCall: {
            connection: 'docket',
            tool: 'update_task',
            toolUseId: 'tu-qa-1',
            input: { taskId: fx.taskId },
          },
        },
      },
    });
    await db.insert(schema.needsYouHold).values({
      ownerUserId: fx.userId,
      itemKey: `decision:${sessionRow.id}:grp_qa_1`,
      deferCount: 2,
      lastDeferredAt: new Date(now.getTime() - 2 * 60 * 60_000),
    });

    const token = signAppHomeToken(
      {
        kind: 'defer',
        userId: fx.userId,
        itemRefJson: JSON.stringify({
          kind: 'decision',
          sessionId: sessionRow.id,
          proposalGroupId: 'grp_qa_1',
        }),
        title: 'Decision task',
        expiresAt: null,
      },
      now.getTime(),
    );
    const client = new MockSlackClient();
    const res = await handleAppHomeAction({
      teamId,
      slackUserId: 'U_DEFER_OWNER',
      actionId: 'docket_home_defer',
      value: token,
      triggerId: 'TRG_DEFER_MODAL',
      slackClient: client,
      now,
    });
    expect(res).toMatchObject({ ok: true, openedModal: APP_HOME_MODAL_IDS.deferReason });
    expect(client.calls.some((call) => call.method === 'views.open')).toBe(true);
  });
});
