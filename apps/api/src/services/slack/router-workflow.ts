/**
 * `@docket/api` — Slack `function_executed` Events API dispatcher for Custom Functions.
 *
 * @remarks
 * Routes verified Slack Custom Function events to their paid-gated Docket workflow step services
 * while deriving `organizationId` and `actorId` exclusively from the authenticated Slack caller —
 * never from untrusted `event.inputs` fields. Reports completion via `functions.completeSuccess`
 * or `functions.completeError` when `function_execution_id` and a bot client are available.
 */
import type { SlackClient } from '@docket/integrations';

import { ApiError } from '../../error';
import { resolveSlackCaller, type SlackCaller } from './app-home';
import type { SlackInboundEventInput, SlackInboundEventResult, SlackRouterDeps } from './router';
import { asRecord, defaultResolveBotClient, readNestedString, readString } from './router-context';
import {
  executeCreateWorkItemStep,
  executeRequestDecisionStep,
  executeStartProcessStep,
} from './workflow-steps';

type WorkflowStepCallback = 'create_work_item' | 'start_process' | 'request_needs_you_decision';

const UNLINKED_CALLER_MESSAGE =
  'Link your Slack account in Docket Settings before running workflow steps.';
const STEP_FAILED_MESSAGE = 'This Slack workflow step could not be completed.';

const WORKFLOW_CALLBACK_MAP: Readonly<Record<string, WorkflowStepCallback>> = {
  create_work_item: 'create_work_item',
  docket_create_work_item: 'create_work_item',
  start_process: 'start_process',
  docket_start_process: 'start_process',
  request_needs_you_decision: 'request_needs_you_decision',
  docket_request_needs_you_decision: 'request_needs_you_decision',
};

/**
 * Dispatch a verified Slack `function_executed` event to its owning Docket workflow step service.
 *
 * @param input - Normalized Events API delivery containing team ID, inner event, and optional clock.
 * @param deps - Optional dependency overrides for unit testing.
 * @returns Structured outcome describing whether the callback matched and completed.
 */
export async function handleFunctionExecutedEvent(
  input: SlackInboundEventInput,
  deps: SlackRouterDeps,
): Promise<SlackInboundEventResult> {
  const callbackId = readNestedString(input.event, 'function', 'callback_id');
  const step = callbackId ? WORKFLOW_CALLBACK_MAP[callbackId] : undefined;
  if (!step) {
    return { handled: false, reason: 'unhandled_function_callback' };
  }
  const ctx = await resolveExecutionContext(input, deps);
  if (!ctx.caller) {
    await completeFunctionError(ctx.client, ctx.functionExecutionId, UNLINKED_CALLER_MESSAGE);
    return { handled: true, reason: 'unlinked_caller' };
  }
  const stepInput = buildStepInput(ctx.inputs, ctx.caller);
  const receivedAt = new Date(input.nowMs ?? Date.now());
  try {
    const outputs = await runWorkflowStep(step, stepInput, receivedAt, deps);
    await completeFunctionSuccess(ctx.client, ctx.functionExecutionId, outputs);
    return { handled: true, reason: 'function_executed' };
  } catch (error) {
    const message = error instanceof ApiError ? error.message : STEP_FAILED_MESSAGE;
    await completeFunctionError(ctx.client, ctx.functionExecutionId, message);
    return { handled: true, reason: 'function_failed' };
  }
}

interface FunctionExecutionContext {
  readonly functionExecutionId: string | undefined;
  readonly inputs: Record<string, unknown>;
  readonly client: SlackClient | null;
  readonly caller: SlackCaller | null;
}

async function resolveExecutionContext(
  input: SlackInboundEventInput,
  deps: SlackRouterDeps,
): Promise<FunctionExecutionContext> {
  const functionExecutionId = readString(input.event, 'function_execution_id');
  const inputs = readFlatInputs(input.event['inputs']);
  const slackUserId = extractSlackActorId(input.event, inputs);
  const client = functionExecutionId
    ? await (deps.resolveBotClient ?? defaultResolveBotClient)(input.teamId)
    : null;
  const caller = slackUserId
    ? await (deps.resolveCaller ?? resolveSlackCaller)(input.teamId, slackUserId)
    : null;
  return { functionExecutionId, inputs, client, caller };
}

function readFlatInputs(rawInputs: unknown): Record<string, unknown> {
  const inputs = asRecord(rawInputs);
  if (!inputs) return {};
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(inputs)) {
    if (entry !== undefined) {
      result[key] = entry;
    }
  }
  return result;
}

function extractSlackActorId(
  event: Record<string, unknown>,
  inputs: Record<string, unknown>,
): string | undefined {
  const fromInput = readString(inputs, 'user_id');
  if (fromInput) return fromInput;
  const rawActor = event['actor'];
  if (typeof rawActor === 'string' && rawActor.length > 0) return rawActor;
  return readNestedString(event, 'actor', 'user_id');
}

function buildStepInput(
  inputs: Record<string, unknown>,
  caller: SlackCaller,
): Record<string, unknown> {
  // Always pin tenancy and acting identity from the verified caller, ignoring payload overrides.
  return {
    ...inputs,
    organizationId: caller.organizationId,
    actorId: caller.actorId,
  };
}

async function completeFunctionSuccess(
  client: SlackClient | null,
  functionExecutionId: string | undefined,
  outputs: Record<string, unknown>,
): Promise<void> {
  if (!client || !functionExecutionId) return;
  await client.functionsCompleteSuccess({ functionExecutionId, outputs });
}

async function completeFunctionError(
  client: SlackClient | null,
  functionExecutionId: string | undefined,
  error: string,
): Promise<void> {
  if (!client || !functionExecutionId) return;
  await client.functionsCompleteError({ functionExecutionId, error });
}

async function runWorkflowStep(
  step: WorkflowStepCallback,
  stepInput: Record<string, unknown>,
  receivedAt: Date,
  deps: SlackRouterDeps,
): Promise<Record<string, unknown>> {
  switch (step) {
    case 'create_work_item': {
      const output = await (deps.executeCreateWorkItemStep ?? executeCreateWorkItemStep)(
        stepInput,
        { now: receivedAt },
      );
      return { ...output };
    }
    case 'start_process': {
      const output = await (deps.executeStartProcessStep ?? executeStartProcessStep)(stepInput, {
        now: receivedAt,
      });
      return { ...output };
    }
    case 'request_needs_you_decision': {
      const output = await (deps.executeRequestDecisionStep ?? executeRequestDecisionStep)(
        stepInput,
        { now: receivedAt },
      );
      return { ...output };
    }
  }
}
