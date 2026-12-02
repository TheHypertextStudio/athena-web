/**
 * `@docket/api` — session admission, durable setup, and loop entry points.
 */
import { db, organization } from '@docket/db';
import { eq } from 'drizzle-orm';

import { env } from '../../env';
import { ConflictError } from '../../error';
import { assertProductCapability } from '../../product-capability';
import type { SessionRow } from '../../routes/agent-session-helpers';
import { notificationTriageBrief } from '../../services/device-notifications/triage-context';
import { finishAgentExecution, startSessionExecution } from '../../time/agent-execution';
import { principalAthenaPreferences } from '../principal-preferences';
import {
  claimRunGeneration,
  settleRunGeneration,
  startRunGenerationHeartbeat,
  type RunGenerationHeartbeat,
  type RunGenerationLease,
} from '../run-generation';
import { insertExecutorActivity as insertActivity } from '../session-activity';
import { loadSessionAgent } from '../session-agent';
import { generalActivityOrganizationId, toolboxExecutor } from '../session-executor';
import { promptContext } from '../subject-task';
import { buildSystemPrompt } from '../system-prompt';
import { sessionGenerationAuthorized } from '../template-tailoring-session-policy';
import { openToolbox, type Toolbox } from '../toolbox';
import { loadOrStartTranscript } from './reconcile';
import type { LoadedPrincipalPreferences, LoadedSessionAgent } from './turn-persistence';
import { runDriveLoop, type LoopState, type SettleOwnedFn } from './turn-step';
import {
  latticeFailureActivity,
  loadExecutableSession,
  selectSessionRuntime,
  type DriveAdmission,
  type LoopDeps,
} from './types';

/** Initialized admission resources before entering the turn loop. */
interface PreparedAdmission {
  readonly session: SessionRow;
  readonly executor: ReturnType<typeof toolboxExecutor>;
  readonly agentRow: LoadedSessionAgent;
  readonly contextName: string | null;
  readonly principalPreferences: LoadedPrincipalPreferences;
  readonly maxTurns: number;
  readonly lease: RunGenerationLease;
  readonly heartbeat: RunGenerationHeartbeat;
}

/** Load session metadata, enforce product entitlement on first run, and claim a lease. */
async function prepareAdmission(
  orgId: string,
  sessionId: string,
  deps: LoopDeps,
  admission: DriveAdmission,
): Promise<PreparedAdmission> {
  const session = await loadExecutableSession(orgId, sessionId);
  if (!admission.runnableStatuses.includes(session.status)) {
    throw new ConflictError('Session is not in a runnable state');
  }
  const executor = toolboxExecutor(session);
  const agentRow = await loadSessionAgent(session, orgId);
  const contextOrganizationId =
    session.executorKind === 'athena' ? session.contextOrganizationId : session.organizationId;
  const orgRows = contextOrganizationId
    ? await db
        .select({ name: organization.name })
        .from(organization)
        .where(eq(organization.id, contextOrganizationId))
        .limit(1)
    : [];
  const contextName = orgRows[0]?.name ?? null;
  const principalPreferences = await principalAthenaPreferences(session);
  const maxTurns = deps.generationTurnQuantum ?? env.AGENT_MAX_TURNS;

  // Paid-product gate, only on a session's FIRST run: every door (REST, the run_agent
  // MCP tool, the proactive sweep) funnels through here, and resumes of an
  // already-started session are deliberately exempt so an approval arriving after a
  // product lapse still lands the work the user already reviewed.
  if (session.startedAt === null && contextOrganizationId) {
    await assertProductCapability(contextOrganizationId, 'athena');
  }

  const lease =
    admission.lease ??
    (await claimRunGeneration(session, {
      leaseDurationMs: deps.leaseDurationMs,
      runnableStatuses: admission.runnableStatuses,
      clearEndedAt: admission.clearEndedAt,
    }));
  const heartbeat = startRunGenerationHeartbeat(lease, deps.heartbeatIntervalMs);
  return {
    session,
    executor,
    agentRow,
    contextName,
    principalPreferences,
    maxTurns,
    lease,
    heartbeat,
  };
}

/** Build the `settleOwned` callback bound to the currently active lease and heartbeat. */
function makeSettleOwned(session: SessionRow, state: LoopState): SettleOwnedFn {
  return async (status, lastError, errorActivity) => {
    state.heartbeat.stop();
    return settleRunGeneration(
      state.lease,
      status,
      lastError,
      errorActivity
        ? async (tx) => {
            await insertActivity(tx, generalActivityOrganizationId(session), session.id, 'error', {
              text: errorActivity,
            });
          }
        : undefined,
    );
  };
}

/** Drive a session only after its entry-point states win durable admission atomically. */
export async function driveSessionWithAdmission(
  orgId: string,
  sessionId: string,
  deps: LoopDeps,
  admission: DriveAdmission,
): Promise<SessionRow> {
  const prepared = await prepareAdmission(orgId, sessionId, deps, admission);
  const { session, executor, agentRow, contextName, principalPreferences, maxTurns } = prepared;
  const state: LoopState = {
    lease: prepared.lease,
    heartbeat: prepared.heartbeat,
    generationTurns: 0,
    messages: [],
    executionCheckpointed: false,
  };

  let toolbox: Toolbox | null = null;
  let executionId: string | null = null;
  try {
    executionId = await startSessionExecution(sessionId);
    const settleOwned = makeSettleOwned(session, state);

    // Resolve after entering the generation's settlement scope. An expired personal grant can
    // refuse before the first model call; that must release the claimed run instead of leaving it
    // in "running" until the lease expires. Resolution never falls back to a cloud model.
    if (!(await sessionGenerationAuthorized(session))) return await settleOwned('canceled');
    const triageBrief = await notificationTriageBrief(session);
    if (triageBrief === null) return await settleOwned('canceled');
    const turnRuntime = await selectSessionRuntime(session, deps.turnRuntime);
    const openedToolbox = (toolbox = await openToolbox(executor, sessionId));
    state.messages = await loadOrStartTranscript(session, triageBrief, {
      lease: state.lease,
      deps,
    });

    const context = await promptContext(sessionId, session.taskId);
    const system = buildSystemPrompt({
      agentName: agentRow.displayName,
      executorKind: session.executorKind,
      contextName,
      approvalPolicy: agentRow.approvalPolicy,
      personalApprovalMode: principalPreferences.approvalMode,
      personalInstructions: principalPreferences.instructions,
      guidance: agentRow.guidance,
      ...context,
    });

    return await runDriveLoop(
      {
        orgId,
        session,
        agentRow,
        principalPreferences,
        deps,
        admission,
        maxTurns,
        turnRuntime,
        openedToolbox,
        system,
        subjectTask: context.subjectTask,
        settleOwned,
      },
      state,
    );
  } catch (error) {
    state.heartbeat.stop();
    const lastError = error instanceof Error ? error.message : 'Agent execution failed';
    await settleRunGeneration(
      state.lease,
      'failed',
      lastError,
      latticeFailureActivity(session, error),
    );
    throw error;
  } finally {
    state.heartbeat.stop();
    if (toolbox) await toolbox.close();
    if (executionId && !state.executionCheckpointed) await finishAgentExecution(executionId);
  }
}

/**
 * Drive one already-runnable agent session forward until it settles.
 *
 * @remarks
 * Initial and recovered runs enter only from `pending` or `running`. Message, reply,
 * approval, and explicit-resume entry points use the narrower durable primitives below.
 */
export async function driveSession(
  orgId: string,
  sessionId: string,
  deps: LoopDeps = {},
): Promise<SessionRow> {
  return driveSessionWithAdmission(orgId, sessionId, deps, {
    runnableStatuses: ['pending', 'running'],
  });
}

/** Execute exactly one preclaimed Cloudflare generation quantum. */
export async function driveClaimedGeneration(
  orgId: string,
  sessionId: string,
  lease: RunGenerationLease,
  deps: LoopDeps = {},
): Promise<SessionRow> {
  return driveSessionWithAdmission(
    orgId,
    sessionId,
    { ...deps, generationTurnQuantum: deps.generationTurnQuantum ?? 1 },
    {
      runnableStatuses: ['running'],
      lease,
      stopAfterGeneration: true,
    },
  );
}

/** Reopen eligible conversational work only after its durable generation claim succeeds. */
export async function driveSessionAfterMessage(
  orgId: string,
  sessionId: string,
  deps: LoopDeps = {},
): Promise<SessionRow> {
  return driveSessionWithAdmission(orgId, sessionId, deps, {
    runnableStatuses: ['pending', 'running', 'awaiting_input', 'completed', 'failed', 'canceled'],
    clearEndedAt: true,
  });
}

/** Resume awaiting-input execution through the same lease and owner-admission transaction. */
export async function resumeSessionExecution(
  orgId: string,
  sessionId: string,
  deps: LoopDeps = {},
): Promise<SessionRow> {
  return driveSessionWithAdmission(orgId, sessionId, deps, {
    runnableStatuses: ['awaiting_input'],
  });
}
