/**
 * `@docket/api` — unit tests for Slack inbound event and workflow_step_execute routing.
 */
import { describe, expect, it, vi } from 'vitest';

import { ProductRequiredError } from '../../../src/error';
import type { IngestBoundThreadReplyResult } from '../../../src/services/slack/bound-threads';
import {
  routeSlackInboundEvent,
  routeSlackInteraction,
  type SlackRouterDeps,
} from '../../../src/services/slack/router';
import type {
  CreateWorkItemStepOutput,
  RequestDecisionStepOutput,
  StartProcessStepOutput,
} from '../../../src/services/slack/workflow-steps';
import { makeRouterDeps } from './router-fixtures';

describe('Slack router inbound events and workflow steps', () => {
  it('covers error, echo, and incomplete branches for all inbound event types', async () => {
    const { deps, spies } = makeRouterDeps();
    const dispatchAutomationEvent = vi.fn(async () => true);
    const ingestBoundThreadReply = vi.fn(async (): Promise<IngestBoundThreadReplyResult> => ({
      synced: true,
      bindingId: 'b1',
      organizationId: 'org_1',
      taskId: 'task_1',
      commentId: 'c1',
      deduplicated: false,
      messageKey: 'slack:T1:C1:1:2',
      wrappedText: 'reply',
      authorActorId: null,
      externalActorId: 'ext_1',
      sourcePersonReferenceId: null,
      activityEventId: null,
    }));
    const eventDeps: SlackRouterDeps = {
      ...deps,
      ownBotUserId: 'U-BOT',
      dispatchAutomationEvent,
      ingestBoundThreadReply,
    };
    const nowMs = Date.now();

    expect(
      await routeSlackInboundEvent({ teamId: 'T-TEST', event: { type: 'app_home_opened' } }, deps),
    ).toEqual({ handled: false, reason: 'missing_user' });
    expect(
      await routeSlackInboundEvent(
        { teamId: 'T-TEST', event: { type: 'app_home_opened', user: 'U-TEST' } },
        { ...deps, resolveCaller: async () => null },
      ),
    ).toEqual({ handled: false, reason: 'unlinked_or_disconnected' });

    expect(
      await routeSlackInboundEvent(
        { teamId: 'T-TEST', event: { type: 'link_shared', links: 'nope' } },
        deps,
      ),
    ).toEqual({ handled: false, reason: 'incomplete_link_shared' });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: {
            type: 'link_shared',
            channel: 'C-1',
            message_ts: '1700000001.000100',
            user: 'U-TEST',
            links: [{}, { url: 'https://docket.test/orgs/org_1/tasks/t1' }],
          },
          nowMs,
        },
        deps,
      ),
    ).toEqual({ handled: true, action: 'link_shared' });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: {
            type: 'link_shared',
            channel: 'C-1',
            message_ts: '1700000001.000100',
            user: 'U-TEST',
            links: [{ url: 'https://docket.test/orgs/org_1/tasks/t1' }],
          },
        },
        { ...deps, resolveBotClient: async () => null },
      ),
    ).toEqual({ handled: false, reason: 'no_bot_client' });

    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: { type: 'message', user: 'U-BOT', channel: 'C-1', ts: '1.1', thread_ts: '1.0' },
        },
        eventDeps,
      ),
    ).toEqual({ handled: false, reason: 'bot_echo' });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: { type: 'message', user: 'U-TEST', channel: 'C-1', ts: '1.1' },
        },
        eventDeps,
      ),
    ).toEqual({ handled: false, reason: 'not_a_thread_reply' });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: { type: 'message', user: 'U-TEST', channel: 'C-1', ts: '1.2', thread_ts: '1.0' },
        },
        {
          ...eventDeps,
          ingestBoundThreadReply: async () => ({ synced: false, reason: 'not_bound' }),
        },
      ),
    ).toEqual({ handled: false, action: 'bound_thread_reply', reason: 'not_bound' });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: {
            type: 'message',
            user: 'U-TEST',
            channel: 'C-1',
            ts: '1.2',
            thread_ts: '1.0',
            text: 'hi',
          },
          nowMs,
        },
        eventDeps,
      ),
    ).toEqual({ handled: true, action: 'bound_thread_reply', matched: true });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: { type: 'message', user: 'U-TEST', channel: 'C-1', ts: '1.3', thread_ts: '1.0' },
        },
        { ...deps, dispatchAutomationEvent, ingestBoundThreadReply },
      ),
    ).toEqual({ handled: true, action: 'bound_thread_reply', matched: true });

    expect(
      await routeSlackInboundEvent(
        { teamId: 'T-TEST', event: { type: 'app_mention', user: 'U-BOT' } },
        eventDeps,
      ),
    ).toEqual({ handled: false, reason: 'bot_echo' });
    expect(
      await routeSlackInboundEvent(
        { teamId: 'T-TEST', event: { type: 'app_mention', user: 'U-TEST' } },
        eventDeps,
      ),
    ).toEqual({ handled: false, reason: 'incomplete_mention' });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: { type: 'app_mention', user: 'U-TEST', channel: 'C-1', ts: '1.1' },
        },
        { ...eventDeps, resolveCaller: async () => null },
      ),
    ).toEqual({ handled: false, reason: 'unlinked_user' });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: {
            type: 'app_mention',
            user: 'U-TEST',
            channel: 'C-1',
            ts: '1.1',
            thread_ts: '1.0',
            text: '<@U-BOT> ping',
          },
          nowMs,
        },
        eventDeps,
      ),
    ).toEqual({ handled: true, action: 'mention', matched: true });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: { type: 'app_mention', user: 'U-TEST', channel: 'C-1', ts: '1.2' },
        },
        { ...deps, dispatchAutomationEvent },
      ),
    ).toEqual({ handled: true, action: 'mention', matched: true });

    expect(
      await routeSlackInboundEvent(
        { teamId: 'T-TEST', event: { type: 'huddle_ended', user: 'U-BOT' } },
        eventDeps,
      ),
    ).toEqual({ handled: false, reason: 'bot_echo' });
    expect(
      await routeSlackInboundEvent(
        { teamId: 'T-TEST', event: { type: 'huddle_ended', user: 'U-TEST' } },
        eventDeps,
      ),
    ).toEqual({ handled: false, reason: 'incomplete_huddle_ended' });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: { type: 'huddle_ended', user: 'U-TEST', channel: 'C-1', ts: '1.1' },
        },
        { ...eventDeps, resolveCaller: async () => null },
      ),
    ).toEqual({ handled: false, reason: 'unlinked_user' });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: {
            type: 'huddle_ended',
            user: 'U-TEST',
            channel: 'C-1',
            ts: '1.1',
            thread_ts: '1.0',
            summary: 'Wrapped up scope',
          },
          nowMs,
        },
        eventDeps,
      ),
    ).toEqual({ handled: true, action: 'huddle_ended', matched: true });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: { type: 'huddle_ended', user: 'U-TEST', channel: 'C-1', ts: '1.2' },
        },
        { ...deps, dispatchAutomationEvent },
      ),
    ).toEqual({ handled: true, action: 'huddle_ended', matched: true });

    expect(
      await routeSlackInboundEvent({ teamId: 'T-TEST', event: { type: 'reaction_added' } }, deps),
    ).toEqual({ handled: false, reason: 'incomplete_reaction' });
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: {
            type: 'reaction_added',
            user: 'U-TEST',
            reaction: 'docket_task',
            item: { channel: 'C-1', ts: '1.1' },
          },
        },
        { ...eventDeps, resolveCaller: async () => null },
      ),
    ).toEqual({ handled: false, reason: 'unlinked_user' });
    spies.openQuickCapture.mockClear();
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          event: {
            type: 'reaction_added',
            user: 'U-TEST',
            reaction: 'docket_task',
            item: { channel: 'C-1', ts: '1.1' },
          },
          nowMs,
        },
        eventDeps,
      ),
    ).toEqual({ handled: true, action: 'reaction_capture', matched: true });
    expect(spies.openQuickCapture).not.toHaveBeenCalled();
    expect(
      await routeSlackInboundEvent(
        {
          teamId: 'T-TEST',
          triggerId: 'TRG-NO-CLIENT',
          event: {
            type: 'reaction_added',
            user: 'U-TEST',
            reaction: 'docket_task',
            item: { channel: 'C-1', ts: '1.1' },
          },
        },
        { ...eventDeps, resolveBotClient: async () => null },
      ),
    ).toEqual({
      handled: false,
      action: 'reaction_capture',
      matched: true,
      reason: 'no_bot_client',
    });
    expect(
      await routeSlackInboundEvent({ teamId: 'T-TEST', event: { type: 'unknown_event' } }, deps),
    ).toEqual({ handled: false, reason: 'unhandled_event_type' });
    expect(dispatchAutomationEvent).toHaveBeenCalled();
  });

  it('dispatches workflow_step_execute callbacks, pins caller identity, and maps errors', async () => {
    const { deps } = makeRouterDeps();
    const receivedAt = new Date();
    const executeCreateWorkItemStep = vi.fn(async (): Promise<CreateWorkItemStepOutput> => ({
      ok: true,
      step: 'create_work_item',
      taskId: 't1',
      title: 'Task',
      message: 'Created',
      url: '/orgs/org_1/tasks/t1',
    }));
    const executeStartProcessStep = vi.fn(async (): Promise<StartProcessStepOutput> => ({
      ok: true,
      step: 'start_process',
      seriesId: 's1',
      occurrenceId: 'o1',
      instanceId: 'i1',
      message: 'Started',
      url: '/orgs/org_1/templates',
    }));
    const executeRequestDecisionStep = vi.fn(async (): Promise<RequestDecisionStepOutput> => ({
      ok: true,
      step: 'request_needs_you_decision',
      requestId: 'r1',
      askedActorId: 'a2',
      message: 'Sent',
      url: '/today',
    }));
    const wfDeps: SlackRouterDeps = {
      ...deps,
      executeCreateWorkItemStep,
      executeStartProcessStep,
      executeRequestDecisionStep,
    };

    expect(
      (
        await routeSlackInteraction(
          { payload: { type: 'workflow_step_execute' }, rawBody: '{}', receivedAt },
          wfDeps,
        )
      ).body,
    ).toEqual({ ok: true, handled: false });

    expect(
      (
        await routeSlackInteraction(
          {
            payload: { type: 'workflow_step_execute', callback_id: 'create_work_item' },
            rawBody: '{}',
            receivedAt,
          },
          wfDeps,
        )
      ).body,
    ).toMatchObject({ ok: false });

    expect(
      (
        await routeSlackInteraction(
          {
            payload: {
              type: 'workflow_step_execute',
              callback_id: 'create_work_item',
              team: { id: 'T-TEST' },
              user: { id: 'U-TEST' },
            },
            rawBody: '{}',
            receivedAt,
          },
          { ...wfDeps, resolveCaller: async () => null },
        )
      ).body,
    ).toMatchObject({ ok: false });

    const created = await routeSlackInteraction(
      {
        payload: {
          type: 'workflow_step_execute',
          callback_id: 'docket_create_work_item',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          workflow_step: {
            inputs: {
              title: { value: 'Ship it' },
              priority: 'high',
              ignored: undefined,
              organizationId: { value: 'evil_org' },
              actorId: { value: 'evil_actor' },
            },
          },
        },
        rawBody: '{}',
        receivedAt,
      },
      wfDeps,
    );
    expect(created.body).toMatchObject({ ok: true, step: 'create_work_item' });
    expect(executeCreateWorkItemStep).toHaveBeenCalledWith(
      { title: 'Ship it', priority: 'high', organizationId: 'org_1', actorId: 'actor_1' },
      { now: receivedAt },
    );

    const started = await routeSlackInteraction(
      {
        payload: {
          type: 'workflow_step_execute',
          callback_id: 'docket_start_process',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
        },
        rawBody: '{}',
        receivedAt,
      },
      wfDeps,
    );
    expect(started.body).toMatchObject({ ok: true, step: 'start_process' });

    const requested = await routeSlackInteraction(
      {
        payload: {
          type: 'workflow_step_execute',
          callback_id: 'docket_request_needs_you_decision',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
          workflow_step: { inputs: 'not-an-object' },
        },
        rawBody: '{}',
        receivedAt,
      },
      wfDeps,
    );
    expect(requested.body).toMatchObject({ ok: true, step: 'request_needs_you_decision' });

    const apiErr = await routeSlackInteraction(
      {
        payload: {
          type: 'workflow_step_execute',
          callback_id: 'create_work_item',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
        },
        rawBody: '{}',
        receivedAt,
      },
      {
        ...wfDeps,
        executeCreateWorkItemStep: async () => {
          throw new ProductRequiredError();
        },
      },
    );
    expect(apiErr.body).toMatchObject({ ok: false, code: 'product_required' });

    const unknownErr = await routeSlackInteraction(
      {
        payload: {
          type: 'workflow_step_execute',
          callback_id: 'create_work_item',
          team: { id: 'T-TEST' },
          user: { id: 'U-TEST' },
        },
        rawBody: '{}',
        receivedAt,
      },
      {
        ...wfDeps,
        executeCreateWorkItemStep: async () => {
          throw new Error('boom');
        },
      },
    );
    expect(unknownErr.body).toEqual({
      ok: false,
      code: 'workflow_step_failed',
      message: 'This Slack workflow step could not be completed.',
    });
  });
});
