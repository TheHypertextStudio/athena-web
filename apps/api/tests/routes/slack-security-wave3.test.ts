/**
 * `@docket/api` — Wave 3 Slack wiring acceptance tests.
 *
 * @remarks
 * Verifies `function_executed` routing and caller pinning, `routeSlackInboundEvent` dispatch
 * across `message`, `app_mention`, and `huddle_ended`, and mounting of `slackChannelBindingRoutes`
 * at `/:orgId/integrations/slack` inside `routes/orgs.ts`.
 */
import { performance } from 'node:perf_hooks';

import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient } from '@docket/integrations';

import type { AppEnv } from '../../src/context';
import { env } from '../../src/env';
import { CapabilityError, ProductRequiredError } from '../../src/error';
import type { AutomationEvent } from '../../src/lib/automation/event';
import {
  ExternalAgentInstallationError,
  publishExternalAgentOutput,
} from '../../src/lib/external-agent-publisher';
import { SLACK_DISCONNECTED_COPY } from '../../src/lib/slack-app';
import {
  assertSlackFeatureAllowed,
  listSlackCapabilitiesForOrg,
} from '../../src/lib/slack-entitlements';
import {
  computeSlackOutboundSnapshotHash,
  verifySlackOutboundApprovalSnapshot,
} from '../../src/lib/slack-untrusted';
import {
  partitionSlackSuppressedNotifications,
  SLACK_ANDROID_PACKAGE_ID,
} from '../../src/services/device-notifications/slack-dedup';
import type { SlackCaller } from '../../src/services/slack/app-home';
import {
  enableBoundThread,
  publishTaskUpdateToBoundThread,
} from '../../src/services/slack/bound-threads';
import { routeSlackInboundEvent, type SlackRouterDeps } from '../../src/services/slack/router';
import { getDb, one } from '../support/routes-harness';
import {
  SECURITY_WEB_ORIGIN,
  seedOrgWithSlackTask,
  signSlackWebhook,
} from './slack-security-fixtures';

const mutableEnv = env as {
  APP_MODE: string;
  SLACK_SIGNING_SECRET: string | undefined;
};

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let orgsApp!: { request: (path: string, init?: RequestInit) => Response | Promise<Response> };
let ingestApp!: { request: (path: string, init?: RequestInit) => Response | Promise<Response> };

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  orgsApp = (await import('../../src/routes/orgs')).default;
  ingestApp = (await import('../../src/routes/ingest')).default;
});

afterEach(() => {
  mutableEnv.APP_MODE = 'test';
  mutableEnv.SLACK_SIGNING_SECRET = undefined;
  vi.restoreAllMocks();
});

describe('Slack Wave 3 wiring acceptance', () => {
  it('routes function_executed and pins organizationId/actorId to caller', async () => {
    const caller: SlackCaller = {
      userId: 'usr_wf',
      organizationId: 'org_real',
      actorId: 'act_real',
      integrationId: 'intg_wf',
      teamId: 'T_WF',
      slackUserId: 'U_WF',
    };
    const slack = new MockSlackClient();
    const createStep = vi.fn(async () => ({
      ok: true as const,
      step: 'create_work_item' as const,
      taskId: 't_1',
      title: 'Triage incident',
      message: 'Created.',
      url: '/orgs/org_real/tasks/t_1',
    }));
    const startStep = vi.fn(async () => ({
      ok: true as const,
      step: 'start_process' as const,
      seriesId: 'ser_1',
      occurrenceId: 'occ_1',
      instanceId: 'inst_1',
      message: 'Started.',
      url: '/orgs/org_real/templates',
    }));
    const decisionStep = vi.fn(async () => ({
      ok: true as const,
      step: 'request_needs_you_decision' as const,
      requestId: 'req_1',
      askedActorId: 'act_2',
      message: 'Requested.',
      url: '/today',
    }));
    const deps: SlackRouterDeps = {
      resolveCaller: async () => caller,
      resolveBotClient: async () => slack,
      executeCreateWorkItemStep: createStep,
      executeStartProcessStep: startStep,
      executeRequestDecisionStep: decisionStep,
    };

    const createdRes = await routeSlackInboundEvent(
      {
        teamId: 'T_WF',
        event: {
          type: 'function_executed',
          function: { callback_id: 'create_work_item' },
          function_execution_id: 'Fn_1',
          inputs: {
            user_id: 'U_WF',
            organizationId: 'org_spoofed',
            actorId: 'act_spoofed',
            title: 'Triage incident',
          },
        },
      },
      deps,
    );
    expect(createdRes).toEqual({ handled: true, reason: 'function_executed' });
    expect(createStep).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org_real',
        actorId: 'act_real',
        title: 'Triage incident',
      }),
      expect.any(Object),
    );

    await routeSlackInboundEvent(
      {
        teamId: 'T_WF',
        event: {
          type: 'function_executed',
          function: { callback_id: 'start_process' },
          function_execution_id: 'Fn_2',
          actor: 'U_WF',
          inputs: { seriesId: 'ser_1' },
        },
      },
      deps,
    );
    expect(startStep).toHaveBeenCalledTimes(1);

    await routeSlackInboundEvent(
      {
        teamId: 'T_WF',
        event: {
          type: 'function_executed',
          function: { callback_id: 'request_needs_you_decision' },
          function_execution_id: 'Fn_3',
          actor: { user_id: 'U_WF' },
          inputs: { askedActorId: 'act_2', title: 'Approve launch', note: 'Need sign-off' },
        },
      },
      deps,
    );
    expect(decisionStep).toHaveBeenCalledTimes(1);
    expect(slack.calls.map((c) => c.method)).toEqual([
      'functions.completeSuccess',
      'functions.completeSuccess',
      'functions.completeSuccess',
    ]);
  });

  it('dispatches bound_thread_reply, mention, and huddle_ended through routeSlackInboundEvent', async () => {
    const caller: SlackCaller = {
      userId: 'usr_wf',
      organizationId: 'org_real',
      actorId: 'act_real',
      integrationId: 'intg_wf',
      teamId: 'T_WF',
      slackUserId: 'U_WF',
    };
    const dispatchedEvents: (AutomationEvent | null)[] = [];
    const inboundDeps: SlackRouterDeps = {
      resolveCaller: async () => caller,
      ingestBoundThreadReply: vi.fn(async () => ({
        synced: true as const,
        deduplicated: false,
        bindingId: 'bind_1',
        organizationId: 'org_real',
        taskId: 'task_1',
        commentId: 'cmt_1',
        messageKey: 'slack_bound_thread:T_WF:C_1:1700000101.000100',
        wrappedText: 'wrapped reply',
        authorActorId: 'act_real',
        externalActorId: 'ext_1',
        sourcePersonReferenceId: null,
        activityEventId: null,
      })),
      dispatchAutomationEvent: vi.fn(async (event) => {
        dispatchedEvents.push(event);
        return true;
      }),
    };
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T_WF',
          event: {
            type: 'message',
            channel: 'C_1',
            ts: '1700000101.000100',
            thread_ts: '1700000100.000100',
            user: 'U_WF',
            text: 'Ship update',
          },
        },
        inboundDeps,
      ),
    ).toEqual({ handled: true, action: 'bound_thread_reply', matched: true });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T_WF',
          event: {
            type: 'app_mention',
            channel: 'C_1',
            ts: '1700000102.000100',
            user: 'U_WF',
            text: '<@U_BOT> triage this',
          },
        },
        inboundDeps,
      ),
    ).toEqual({ handled: true, action: 'mention', matched: true });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T_WF',
          event: {
            type: 'huddle_ended',
            channel: 'C_1',
            ts: '1700000103.000100',
            user: 'U_WF',
            summary: 'Launch sync ended',
          },
        },
        inboundDeps,
      ),
    ).toEqual({ handled: true, action: 'huddle_ended', matched: true });
    expect(dispatchedEvents).toHaveLength(3);
  });

  it('mounts slackChannelBindingRoutes at /:orgId/integrations/slack/bindings in orgs.ts', async () => {
    const fx = await seedOrgWithSlackTask(db, schema, {
      slackTeamId: 'T_MOUNT',
      title: 'Mount check',
    });
    const wrapper = new Hono<AppEnv>();
    wrapper.use('*', async (c, next) => {
      c.set('principal', {
        userId: fx.userId,
        actorId: fx.actorId,
        orgId: fx.orgId,
      } as unknown as AppEnv['Variables']['principal']);
      c.set('session', {
        user: { id: fx.userId, email: 'qa@test.local', name: 'QA' },
      } as unknown as AppEnv['Variables']['session']);
      await next();
    });
    wrapper.route('/', orgsApp as unknown as Hono<AppEnv>);
    const res = await wrapper.request(`/${fx.orgId}/integrations/slack/bindings`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { bindings: unknown[]; hasPaidCanvasPlan: boolean };
    expect(body.bindings).toEqual([]);
    expect(typeof body.hasPaidCanvasPlan).toBe('boolean');
  });

  it('ACKs POST /internal/ingest/slack under 1.5s with zero outbound HTTP calls', async () => {
    const secret = 'slack-ack-latency-secret-0123456789';
    mutableEnv.APP_MODE = 'production';
    mutableEnv.SLACK_SIGNING_SECRET = secret;
    await seedOrgWithSlackTask(db, schema, { slackTeamId: 'T_ACK_FAST', title: 'Fast ACK' });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('Unexpected outbound HTTP call during webhook ACK');
    });
    const rawBody = JSON.stringify({
      type: 'event_callback',
      team_id: 'T_ACK_FAST',
      event_id: 'Ev_ack_fast_1',
      event: { type: 'app_mention', user: 'U_FAST', channel: 'C1', text: 'hello' },
    });
    const started = performance.now();
    const res = await ingestApp.request('/slack', {
      method: 'POST',
      headers: signSlackWebhook(rawBody, secret),
      body: rawBody,
    });
    expect(res.status).toBe(200);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('suppresses Android com.Slack dedup only for active connected workspaces', async () => {
    const connected = await seedOrgWithSlackTask(db, schema, {
      slackTeamId: 'T_DEDUP_LIVE',
      title: 'Live workspace',
      status: 'connected',
    });
    const errFx = await seedOrgWithSlackTask(db, schema, {
      slackTeamId: 'T_DEDUP_ERR',
      title: 'Disconnected workspace',
      status: 'error',
    });
    await db
      .update(schema.actor)
      .set({ userId: connected.userId })
      .where(eq(schema.actor.id, errFx.actorId));
    const hubRow = one(
      await db
        .select({ id: schema.hub.id })
        .from(schema.hub)
        .where(eq(schema.hub.userId, connected.userId))
        .limit(1),
    );

    const partitioned = await partitionSlackSuppressedNotifications(db, hubRow.id, [
      {
        id: 'n_live',
        appId: SLACK_ANDROID_PACKAGE_ID,
        androidShortcutId: 'T_DEDUP_LIVE:C1',
        androidChannelId: null,
        threadId: null,
        sourceKey: null,
        subtitle: null,
        threadTitle: null,
        title: 'Ping',
      },
      {
        id: 'n_err',
        appId: SLACK_ANDROID_PACKAGE_ID,
        androidShortcutId: 'T_DEDUP_ERR:C1',
        androidChannelId: null,
        threadId: null,
        sourceKey: null,
        subtitle: null,
        threadTitle: null,
        title: 'Ping',
      },
    ]);
    expect(partitioned.suppressed.map((entry) => entry.notificationId)).toEqual(['n_live']);
    expect(partitioned.eligible.map((entry) => entry.id)).toEqual(['n_err']);
  });

  it('flips integration to error on tokens_revoked and app_uninstalled', async () => {
    for (const eventType of ['tokens_revoked', 'app_uninstalled'] as const) {
      const teamId = `T_REV_QA_${eventType}`;
      const fx = await seedOrgWithSlackTask(db, schema, { slackTeamId: teamId, title: 'Revoke' });
      const res = await ingestApp.request('/slack', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'event_callback',
          team_id: teamId,
          event_id: `Ev_qa_${eventType}`,
          event: { type: eventType },
        }),
      });
      expect(res.status).toBe(200);
      const updated = one(
        await db
          .select()
          .from(schema.integration)
          .where(eq(schema.integration.id, fx.integrationId)),
      );
      expect(updated.status).toBe('error');
      expect(updated.lastError).toBe(SLACK_DISCONNECTED_COPY);
      expect(updated.lastErrorKind).toBe('auth');
    }
  });

  it('enforces paid entitlements, live agent publisher gating, and Slack Connect snapshot approval', async () => {
    const freeOrg = await seedOrgWithSlackTask(db, schema, {
      slackTeamId: 'T_ENT_FREE',
      title: 'Free task',
    });
    const paidOrg = await seedOrgWithSlackTask(db, schema, {
      slackTeamId: 'T_ENT_PAID',
      title: 'Paid task',
      planProduct: 'docket_pro',
    });

    await expect(
      assertSlackFeatureAllowed(freeOrg.orgId, 'quick_capture', db),
    ).resolves.toBeUndefined();
    await expect(
      assertSlackFeatureAllowed(freeOrg.orgId, 'channel_canvases', db),
    ).rejects.toBeInstanceOf(ProductRequiredError);
    await expect(
      assertSlackFeatureAllowed(paidOrg.orgId, 'channel_canvases', db),
    ).resolves.toBeUndefined();
    await expect(
      assertSlackFeatureAllowed(paidOrg.orgId, 'athena_assistant', db),
    ).resolves.toBeUndefined();
    await expect(
      assertSlackFeatureAllowed(freeOrg.orgId, 'athena_assistant', db),
    ).rejects.toBeInstanceOf(ProductRequiredError);
    const freeCaps = await listSlackCapabilitiesForOrg(freeOrg.orgId, db);
    expect(freeCaps.features).toMatchObject({
      link_unfurling: true,
      bound_threads: false,
      athena_assistant: false,
      slack_connect_reply: false,
      huddle_synthesis: false,
    });
    const paidCaps = await listSlackCapabilitiesForOrg(paidOrg.orgId, db);
    expect(paidCaps.features).toMatchObject({
      athena_assistant: true,
      slack_connect_reply: true,
      huddle_synthesis: true,
    });

    const snapshot = {
      organizationId: paidOrg.orgId,
      channelId: 'C_CONNECT',
      threadTs: '1700000050.000100',
      text: 'Approved copy',
      targetKind: 'slack_connect_reply' as const,
    };
    const hash = computeSlackOutboundSnapshotHash(snapshot);
    expect(() => {
      verifySlackOutboundApprovalSnapshot(snapshot, {
        approvalStatus: 'approved',
        approvedByActorId: paidOrg.actorId,
        approvalOrigin: 'slack_untrusted',
        snapshotHash: hash,
      });
    }).toThrow(CapabilityError);

    await expect(
      publishExternalAgentOutput({
        provider: 'slack',
        kind: 'prepare_session',
        organizationId: freeOrg.orgId,
        externalUrl: `${SECURITY_WEB_ORIGIN}/orgs/${freeOrg.orgId}`,
        session: {
          id: 'C_FREE:1.0',
          channelId: 'C_FREE',
          threadTs: '1.0',
        },
      }),
    ).rejects.toBeInstanceOf(ProductRequiredError);

    await expect(
      publishExternalAgentOutput({
        provider: 'slack',
        kind: 'prepare_session',
        organizationId: paidOrg.orgId,
        externalUrl: `${SECURITY_WEB_ORIGIN}/orgs/${paidOrg.orgId}`,
        session: {
          id: 'C_PAID:1.0',
          channelId: 'C_PAID',
          threadTs: '1.0',
        },
      }),
    ).rejects.toBeInstanceOf(ExternalAgentInstallationError);

    await enableBoundThread(
      {
        organizationId: paidOrg.orgId,
        integrationId: paidOrg.integrationId,
        taskId: paidOrg.taskId,
        teamId: 'T_ENT_PAID',
        channelId: 'C_CONNECT',
        threadTs: '1700000050.000100',
        isSlackConnect: true,
      },
      db,
    );
    await expect(
      publishTaskUpdateToBoundThread(
        {
          kind: 'status_transition',
          organizationId: paidOrg.orgId,
          taskId: paidOrg.taskId,
          toStatus: 'In progress',
        },
        { slackClient: new MockSlackClient(), database: db },
      ),
    ).rejects.toBeInstanceOf(CapabilityError);
  });
});
