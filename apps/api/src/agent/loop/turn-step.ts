/**
 * `@docket/api` — per-iteration turn preparation, reconciliation, turn budget, and provider execution.
 */
import { agentSession, db } from '@docket/db';
import type { AgentTurnRuntime } from '@docket/athena/turn';
import type { TurnMessage } from '@docket/athena/turn-protocol';
import { eq } from 'drizzle-orm';

import type { SessionRow } from '../../routes/agent-session-helpers';
import { notificationTriageBrief } from '../../services/device-notifications/triage-context';
import { finishedSettlement } from '../approval-outcome';
import { collectProviderTurn } from '../provider-turn';
import {
  checkpointRunGeneration,
  claimRunGeneration,
  startRunGenerationHeartbeat,
  type RunGenerationHeartbeat,
  type RunGenerationLease,
} from '../run-generation';
import { generalActivityOrganizationId } from '../session-executor';
import type { promptContext } from '../subject-task';
import {
  sessionGenerationAuthorized,
  turnContextAuthorized,
} from '../template-tailoring-session-policy';
import { sessionContextPrompt } from '../../services/session-context/prompt';
import type { Toolbox } from '../toolbox';
import { saveTranscript, toolUsesOf } from '../transcript';
import { executeApprovedActions } from './action-execution';
import { reconcileToolUses } from './reconcile';
import {
  persistAssistantTurn,
  recordStreamActivity,
  type LoadedPrincipalPreferences,
  type LoadedSessionAgent,
} from './turn-persistence';
import { persistGenerationEffect, type DriveAdmission, type LoopDeps } from './types';

/** Terminal status when settling a claimed generation cleanly. */
export type SettlementStatus =
  'awaiting_input' | 'awaiting_approval' | 'completed' | 'failed' | 'canceled';

/** Settle callback bound to the currently active lease and heartbeat. */
export type SettleOwnedFn = (
  status: SettlementStatus,
  lastError?: string,
  errorActivity?: string,
) => Promise<SessionRow>;

/** Mutable state carried across iterations of one active session drive. */
export interface LoopState {
  lease: RunGenerationLease;
  heartbeat: RunGenerationHeartbeat;
  generationTurns: number;
  messages: TurnMessage[];
  executionCheckpointed: boolean;
}

/** Immutable context assembled once at admission for the session drive. */
export interface DriveRuntimeContext {
  readonly orgId: string;
  readonly session: SessionRow;
  readonly agentRow: LoadedSessionAgent;
  readonly principalPreferences: LoadedPrincipalPreferences;
  readonly deps: LoopDeps;
  readonly admission: DriveAdmission;
  readonly maxTurns: number;
  readonly turnRuntime: AgentTurnRuntime;
  readonly openedToolbox: Toolbox;
  readonly system: string;
  readonly subjectTask: Awaited<ReturnType<typeof promptContext>>['subjectTask'];
  readonly settleOwned: SettleOwnedFn;
}

/** Outcome of one loop step or sub-phase. */
type StepOutcome = { readonly done: true; readonly session: SessionRow } | { readonly done: false };

/** Reconcile the trailing assistant message's tool calls or settle a finished response. */
async function reconcileTrailingAssistant(
  ctx: DriveRuntimeContext,
  state: LoopState,
): Promise<StepOutcome> {
  const last = state.messages.at(-1);
  if (last?.role !== 'assistant') return { done: false };
  const uses = toolUsesOf(last);
  if (uses.length === 0) {
    // A trailing assistant message with no tool calls is a finished job.
    return {
      done: true,
      session: await ctx.settleOwned(...(await finishedSettlement(ctx.session.id))),
    };
  }
  const results = await reconcileToolUses(ctx.session.id, uses);
  if (typeof results === 'string') {
    return { done: true, session: await ctx.settleOwned(results) };
  }
  state.messages = [...state.messages, { role: 'user', content: results }];
  await persistGenerationEffect(state.lease, ctx.deps, 'reconciled-transcript', async (tx) =>
    saveTranscript(
      tx,
      ctx.session.id,
      generalActivityOrganizationId(ctx.session),
      state.messages,
      ctx.session.ownerUserId,
    ),
  );
  return { done: false };
}

/** Honor pause, cancel, or takeover state flips made while the loop worked. */
async function checkSessionStillRunning(
  sessionId: string,
  settleOwned: SettleOwnedFn,
): Promise<StepOutcome> {
  const [current] = await db
    .select()
    .from(agentSession)
    .where(eq(agentSession.id, sessionId))
    .limit(1);
  if (current?.status === 'running') return { done: false };
  /* v8 ignore next -- @preserve defensive: the session row exists */
  if (!current) throw new Error('session vanished mid-run');
  const status = current.status === 'canceled' ? 'canceled' : 'awaiting_input';
  return { done: true, session: await settleOwned(status) };
}

/** Enforce Athena's checkpoint quantum or registered-agent's terminal turn budget. */
async function enforceTurnBudget(ctx: DriveRuntimeContext, state: LoopState): Promise<StepOutcome> {
  const { session, maxTurns, admission, deps, settleOwned } = ctx;
  const assistantTurns = state.messages.filter((message) => message.role === 'assistant').length;
  if (session.executorKind === 'athena' && state.generationTurns >= maxTurns) {
    state.heartbeat.stop();
    await checkpointRunGeneration(state.lease);
    if (admission.stopAfterGeneration) {
      state.executionCheckpointed = true;
      return { done: true, session };
    }
    state.lease = await claimRunGeneration(session, { leaseDurationMs: deps.leaseDurationMs });
    state.heartbeat = startRunGenerationHeartbeat(state.lease, deps.heartbeatIntervalMs);
    state.generationTurns = 0;
    return { done: false };
  }
  if (session.executorKind === 'registered_agent' && assistantTurns >= maxTurns) {
    const message = `Turn budget exhausted (${String(maxTurns)} turns)`;
    return {
      done: true,
      session: await settleOwned('failed', message, `${message}; stopping the session.`),
    };
  }
  return { done: false };
}

/** Run pre-turn authorization, approved-action execution, reconciliation, and budget checks. */
async function prepareNextTurn(ctx: DriveRuntimeContext, state: LoopState): Promise<StepOutcome> {
  if (!(await sessionGenerationAuthorized(ctx.session))) {
    return { done: true, session: await ctx.settleOwned('canceled') };
  }
  if ((await notificationTriageBrief(ctx.session)) === null) {
    return { done: true, session: await ctx.settleOwned('canceled') };
  }
  const execution = await executeApprovedActions(ctx.orgId, ctx.session.id, state.lease, ctx.deps);
  if (execution !== 'settled') {
    const status = execution === 'canceled' ? 'canceled' : 'awaiting_approval';
    return { done: true, session: await ctx.settleOwned(status) };
  }

  const reconciled = await reconcileTrailingAssistant(ctx, state);
  if (reconciled.done) return reconciled;

  const runningCheck = await checkSessionStillRunning(ctx.session.id, ctx.settleOwned);
  if (runningCheck.done) return runningCheck;

  return enforceTurnBudget(ctx, state);
}

/**
 * The system prompt with the context people have added so far.
 *
 * @remarks
 * Read before every turn, so a note added while Athena is working reaches her next turn.
 */
async function systemWithContext(ctx: DriveRuntimeContext): Promise<string> {
  const added = await sessionContextPrompt({ kind: 'session', id: ctx.session.id });
  return added === null ? ctx.system : `${ctx.system}\n\n${added}`;
}

/** Execute one provider turn, enforce stop reasons, and persist the turn atomically. */
async function runProviderTurnStep(
  ctx: DriveRuntimeContext,
  state: LoopState,
): Promise<StepOutcome> {
  await state.heartbeat.assertActive();
  const {
    message: assistantMessage,
    stopReason,
    usage: turnUsage,
    usageBackend,
  } = await collectProviderTurn(
    ctx.turnRuntime,
    {
      system: await systemWithContext(ctx),
      messages: state.messages,
      tools: ctx.openedToolbox.tools,
      subjectTask: ctx.subjectTask,
    },
    async (type, text) => {
      await recordStreamActivity({
        session: ctx.session,
        lease: state.lease,
        deps: ctx.deps,
        type,
        text,
      });
    },
  );
  if (!(await turnContextAuthorized(ctx.session))) {
    return { done: true, session: await ctx.settleOwned('canceled') };
  }
  state.generationTurns += 1;

  if (stopReason === 'refusal') {
    return {
      done: true,
      session: await ctx.settleOwned(
        'failed',
        'Model refusal',
        'The agent declined to complete this task (model refusal).',
      ),
    };
  }
  if (stopReason === 'max_tokens') {
    return {
      done: true,
      session: await ctx.settleOwned(
        'failed',
        'Provider output limit exceeded',
        'The turn exceeded the output limit before completing.',
      ),
    };
  }

  const nextMessages = await persistAssistantTurn({
    session: ctx.session,
    agentRow: ctx.agentRow,
    principalPreferences: ctx.principalPreferences,
    openedToolbox: ctx.openedToolbox,
    lease: state.lease,
    deps: ctx.deps,
    messages: state.messages,
    assistantMessage,
    turnUsage,
    usageBackend,
  });
  state.messages = [...nextMessages];
  return { done: false };
}

/** Run the main turn loop until the session settles or hits a checkpoint boundary. */
export async function runDriveLoop(
  runtimeContext: DriveRuntimeContext,
  state: LoopState,
): Promise<SessionRow> {
  for (;;) {
    const preparedTurn = await prepareNextTurn(runtimeContext, state);
    if (preparedTurn.done) return preparedTurn.session;
    const turnOutcome = await runProviderTurnStep(runtimeContext, state);
    if (turnOutcome.done) return turnOutcome.session;
    // The loop's next iteration claims every immediately runnable action before dispatch,
    // then reconciles results or parks on a proposal/elicitation.
  }
}
