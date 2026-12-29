/**
 * `@docket/api` — Slack `workflow_step_execute` interaction dispatcher.
 *
 * @remarks
 * Routes verified Slack Workflow Builder custom steps to their paid-gated Docket services while
 * deriving `organizationId` and `actorId` exclusively from the authenticated Slack caller — never
 * from untrusted `workflow_step.inputs` fields.
 */
import { ApiError } from '../../error';
import type { SlackInteractionDispatchResult } from '../../lib/slack-app';
import { resolveSlackCaller, type SlackCaller } from './app-home';
import type { SlackRouterDeps } from './router';
import { asRecord, readNestedString, readString } from './router-context';
import {
  executeCreateWorkItemStep,
  executeRequestDecisionStep,
  executeStartProcessStep,
} from './workflow-steps';

type WorkflowStepCallback = 'create_work_item' | 'start_process' | 'request_needs_you_decision';

const WORKFLOW_CALLBACK_MAP: Readonly<Record<string, WorkflowStepCallback>> = {
  create_work_item: 'create_work_item',
  docket_create_work_item: 'create_work_item',
  start_process: 'start_process',
  docket_start_process: 'start_process',
  request_needs_you_decision: 'request_needs_you_decision',
  docket_request_needs_you_decision: 'request_needs_you_decision',
};

function flattenWorkflowInputs(rawInputs: unknown): Record<string, unknown> {
  const inputs = asRecord(rawInputs);
  if (!inputs) return {};
  const flattened: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(inputs)) {
    const entryRec = asRecord(entry);
    if (entryRec && 'value' in entryRec) {
      flattened[key] = entryRec['value'];
    } else if (entry !== undefined) {
      flattened[key] = entry;
    }
  }
  return flattened;
}

function buildStepInput(rawInputs: unknown, caller: SlackCaller): Record<string, unknown> {
  const flattened = flattenWorkflowInputs(rawInputs);
  // Always pin tenancy and acting identity from the verified caller, ignoring payload overrides.
  return {
    ...flattened,
    organizationId: caller.organizationId,
    actorId: caller.actorId,
  };
}

function toWorkflowErrorResult(error: unknown): SlackInteractionDispatchResult {
  if (error instanceof ApiError) {
    return {
      status: 200,
      body: {
        ok: false,
        code: error.code,
        message: error.message,
      },
    };
  }
  return {
    status: 200,
    body: {
      ok: false,
      code: 'workflow_step_failed',
      message: 'This Slack workflow step could not be completed.',
    },
  };
}

async function runWorkflowStep(
  step: WorkflowStepCallback,
  stepInput: Record<string, unknown>,
  receivedAt: Date,
  deps: SlackRouterDeps,
): Promise<SlackInteractionDispatchResult> {
  switch (step) {
    case 'create_work_item': {
      const output = await (deps.executeCreateWorkItemStep ?? executeCreateWorkItemStep)(
        stepInput,
        { now: receivedAt },
      );
      return { status: 200, body: { ...output } };
    }
    case 'start_process': {
      const output = await (deps.executeStartProcessStep ?? executeStartProcessStep)(stepInput, {
        now: receivedAt,
      });
      return { status: 200, body: { ...output } };
    }
    case 'request_needs_you_decision': {
      const output = await (deps.executeRequestDecisionStep ?? executeRequestDecisionStep)(
        stepInput,
        { now: receivedAt },
      );
      return { status: 200, body: { ...output } };
    }
  }
}

/**
 * Dispatch a verified Slack `workflow_step_execute` payload to its owning Docket service.
 *
 * @param payload - Verified Slack interactivity payload envelope.
 * @param receivedAt - Request timestamp passed as deterministic clock input.
 * @param deps - Optional dependency overrides for unit testing.
 * @returns HTTP 200 response payload safe to return to Slack within its webhook budget.
 */
export async function dispatchWorkflowStepExecute(
  payload: Record<string, unknown>,
  receivedAt: Date,
  deps: SlackRouterDeps,
): Promise<SlackInteractionDispatchResult> {
  const callbackId = readString(payload, 'callback_id');
  const step = callbackId ? WORKFLOW_CALLBACK_MAP[callbackId] : undefined;
  if (!step) {
    return { status: 200, body: { ok: true, handled: false } };
  }
  const teamId = readNestedString(payload, 'team', 'id');
  const slackUserId = readNestedString(payload, 'user', 'id');
  if (!teamId || !slackUserId) {
    return {
      status: 200,
      body: {
        ok: false,
        message: 'Link your Slack account in Docket Settings before running workflow steps.',
      },
    };
  }
  const caller = await (deps.resolveCaller ?? resolveSlackCaller)(teamId, slackUserId);
  if (!caller) {
    return {
      status: 200,
      body: {
        ok: false,
        message: 'Link your Slack account in Docket Settings before running workflow steps.',
      },
    };
  }
  const workflowStep = asRecord(payload['workflow_step']);
  const stepInput = buildStepInput(workflowStep?.['inputs'], caller);
  try {
    return await runWorkflowStep(step, stepInput, receivedAt, deps);
  } catch (error) {
    return toWorkflowErrorResult(error);
  }
}
