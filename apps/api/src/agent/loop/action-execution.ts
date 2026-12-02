/**
 * `@docket/api` — conditional claim, MCP dispatch, and settlement of approved session actions.
 */
import { agent, agentSession, db, sessionActivity } from '@docket/db';
import { and, asc, eq } from 'drizzle-orm';

import { NotFoundError } from '../../error';
import { insertAuditEvents } from '../../lib/provenance/audit-events';
import { resolveActor } from '../../mcp/auth';
import { internalUserContext } from '../../mcp/internal-session';
import type { SessionRow } from '../../routes/agent-session-helpers';
import { mailSessionAuthorized } from '../../services/athena-mail/session-auth';
import { notificationTriageBrief } from '../../services/device-notifications/triage-context';
import { finishAgentExecution, startSessionExecution } from '../../time/agent-execution';
import { approvalOutcome } from '../approval-outcome';
import { assertHostedExecutionSurface } from '../execution-surface';
import {
  checkpointRunGeneration,
  claimRunGeneration,
  settleRunGeneration,
  startRunGenerationHeartbeat,
  type RunGenerationLease,
} from '../run-generation';
import { insertExecutorActivity as insertActivity } from '../session-activity';
import {
  generalActivityOrganizationId,
  requireRegisteredAgentId,
  toolboxExecutor,
  toolOrganizationId,
} from '../session-executor';
import { templateSafeActionResult, templateToolExecutionInput } from '../template-proposal-loop';
import { DOCKET_CONNECTION, openToolbox, type ToolboxExecutor } from '../toolbox';
import type { DbHandle } from '../transcript';
import {
  latticeFailureActivity,
  loadExecutableSession,
  persistGenerationEffect,
  type GenerationEffectDeps,
  type LoopDeps,
} from './types';

/** Row shape returned from querying `session_activity` action rows. */
type ActivityRow = typeof sessionActivity.$inferSelect;

/** Opened MCP toolbox handle when approved actions carry tool calls. */
type OpenedToolbox = Awaited<ReturnType<typeof openToolbox>>;

/** Parameters for recording an execution audit event inside the settlement transaction. */
interface InsertExecutionAuditParams {
  readonly handle: DbHandle;
  readonly orgId: string;
  readonly sessionId: string;
  readonly executor: ToolboxExecutor;
  readonly authorizationActorId: string | null;
  readonly initiatorId: string | null;
  readonly activityId: string;
  readonly tool: string;
}

/** Shared context passed across helpers executing one approved-action batch. */
interface ActionExecutionContext {
  readonly session: SessionRow;
  readonly lease: RunGenerationLease;
  readonly deps: GenerationEffectDeps;
  readonly executor: ToolboxExecutor;
  readonly registeredAgentActorId: string | null;
  readonly toolbox: OpenedToolbox | null;
}

/** Result of dispatching a claimed tool call. */
type DispatchOutcome =
  | { readonly kind: 'ok'; readonly body: ActivityRow['body']; readonly executionFailed: boolean }
  | { readonly kind: 'needs_attention' };

/** Resolve the current human Actor used to audit one agent-executed tool call. */
async function executionAuditActorId(
  orgId: string,
  executor: ToolboxExecutor,
  registeredAgentActorId: string | null,
): Promise<string | null> {
  return executor.kind === 'athena'
    ? (await resolveActor(await internalUserContext(executor.ownerUserId), orgId)).actorId
    : registeredAgentActorId;
}

/** Insert the audit half of an atomically persisted successful action result. */
async function insertExecutionAudit(params: InsertExecutionAuditParams): Promise<void> {
  const {
    handle,
    orgId,
    sessionId,
    executor,
    authorizationActorId,
    initiatorId,
    activityId,
    tool,
  } = params;
  const ownerUserId = executor.kind === 'athena' ? executor.ownerUserId : null;
  await insertAuditEvents(handle, tool, {
    organizationId: orgId,
    actorId: authorizationActorId,
    initiatorId,
    subjectType: 'agent_session',
    subjectId: sessionId,
    type: 'updated',
    metadata: {
      activityId,
      tool,
      ...(ownerUserId
        ? {
            executionOrigin: 'athena',
            athenaSessionId: sessionId,
            requestedByUserId: ownerUserId,
          }
        : {}),
    },
  });
}

/** Check whether any previously claimed action is still stuck in `executing`. */
async function hasInFlightAction(sessionId: string): Promise<boolean> {
  const [inFlight] = await db
    .select({ id: sessionActivity.id })
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.sessionId, sessionId),
        eq(sessionActivity.type, 'action'),
        eq(sessionActivity.approvalStatus, 'executing'),
      ),
    )
    .limit(1);
  return Boolean(inFlight);
}

/** Load the registered agent's actor id when auditing registered-agent executions. */
async function loadRegisteredAgentActorId(session: SessionRow): Promise<string | null> {
  if (session.executorKind !== 'registered_agent') return null;
  const rows = await db
    .select({ actorId: agent.actorId })
    .from(agent)
    .where(eq(agent.id, requireRegisteredAgentId(session)))
    .limit(1);
  return rows[0]?.actorId ?? null;
}

/** Persist the error payload and activity row when tool dispatch throws. */
async function recordDispatchedActionFailure(
  context: ActionExecutionContext,
  claimed: ActivityRow,
  message: string,
): Promise<void> {
  const { session, lease, deps } = context;
  await persistGenerationEffect(lease, deps, 'action-result', async (tx) => {
    await tx
      .update(sessionActivity)
      .set({
        body: {
          ...claimed.body,
          /* v8 ignore next 7 -- @preserve defensive: the try block above only throws from
             inside `if (call && toolbox && claimed.body.action)`, so reaching this catch
             already proves claimed.body.action was truthy; nothing in between mutates it */
          ...(claimed.body.action
            ? {
                action: {
                  ...claimed.body.action,
                  result: { content: message, isError: true },
                },
              }
            : {}),
        },
      })
      .where(
        and(eq(sessionActivity.id, claimed.id), eq(sessionActivity.approvalStatus, 'executing')),
      );
    await insertActivity(tx, generalActivityOrganizationId(session), session.id, 'error', {
      text: 'An approved action needs attention and was not retried.',
    });
  });
}

/** Invoke the MCP tool for a claimed action, recording an unretried attention state on throw. */
async function dispatchToolCall(
  context: ActionExecutionContext,
  claimed: ActivityRow,
): Promise<DispatchOutcome> {
  const { session, lease, deps, toolbox } = context;
  const call = claimed.body.action?.toolCall;
  let body = claimed.body;
  let executionFailed = false;
  try {
    if (call && toolbox && claimed.body.action) {
      await persistGenerationEffect(lease, deps, 'action-dispatch', async () => undefined);
      const name =
        call.connection === DOCKET_CONNECTION ? call.tool : `${call.connection}__${call.tool}`;
      const executionInput = await templateToolExecutionInput(
        db,
        session.id,
        claimed.id,
        call.input,
      );
      const result = await toolbox.callTool(name, executionInput);
      executionFailed = result.isError;
      body = {
        ...claimed.body,
        action: {
          ...claimed.body.action,
          result: templateSafeActionResult(call.tool, claimed.id, result),
        },
      };
    }
    return { kind: 'ok', body, executionFailed };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Approved action execution failed';
    await recordDispatchedActionFailure(context, claimed, message);
    return { kind: 'needs_attention' };
  }
}

/** Atomically settle a claimed action and write its execution audit event on success. */
async function settleClaimedAction(
  context: ActionExecutionContext,
  claimed: ActivityRow,
  outcome: Extract<DispatchOutcome, { readonly kind: 'ok' }>,
): Promise<boolean> {
  const { session, lease, deps, executor, registeredAgentActorId } = context;
  const call = claimed.body.action?.toolCall;
  const actionOrganizationId =
    session.executorKind === 'athena' ? toolOrganizationId(call?.input) : session.organizationId;
  const authorizationActorId =
    !outcome.executionFailed && actionOrganizationId
      ? await executionAuditActorId(actionOrganizationId, executor, registeredAgentActorId)
      : null;

  const settled = await persistGenerationEffect(lease, deps, 'action-result', async (tx) => {
    const [row] = await tx
      .update(sessionActivity)
      .set({ approvalStatus: approvalOutcome(outcome.executionFailed), body: outcome.body })
      .where(
        and(eq(sessionActivity.id, claimed.id), eq(sessionActivity.approvalStatus, 'executing')),
      )
      .returning({ id: sessionActivity.id });
    if (!row) return undefined;
    if (!outcome.executionFailed && actionOrganizationId) {
      await insertExecutionAudit({
        handle: tx,
        orgId: actionOrganizationId,
        sessionId: session.id,
        executor,
        authorizationActorId,
        initiatorId: session.initiatorId,
        activityId: claimed.id,
        tool: call?.tool ?? claimed.body.action?.kind ?? 'action',
      });
    }
    return row;
  });
  return Boolean(settled);
}

/** Claim, dispatch, and settle one approved action inside the active generation fence. */
async function runOneApprovedAction(
  context: ActionExecutionContext,
  action: ActivityRow,
): Promise<'continue' | 'canceled' | 'needs_attention'> {
  if (!(await mailSessionAuthorized(context.session))) return 'canceled';
  const claimed = await persistGenerationEffect(
    context.lease,
    context.deps,
    'action-claim',
    async (tx) => {
      const [row] = await tx
        .update(sessionActivity)
        .set({ approvalStatus: 'executing' })
        .where(
          and(eq(sessionActivity.id, action.id), eq(sessionActivity.approvalStatus, 'approved')),
        )
        .returning();
      return row;
    },
  );
  if (!claimed) return 'continue';

  const dispatch = await dispatchToolCall(context, claimed);
  if (dispatch.kind === 'needs_attention') return 'needs_attention';
  const settled = await settleClaimedAction(context, claimed, dispatch);
  return settled ? 'continue' : 'needs_attention';
}

/**
 * Conditionally claim and execute every `approved` action of a session.
 *
 * @remarks
 * The `approved -> executing` update is the non-repeatable dispatch boundary. Only the caller that
 * wins that conditional update may invoke MCP. A crash or thrown dispatch leaves `executing`
 * visible and parks the session for attention; retries never repeat the write automatically.
 *
 * @param orgId - The active organization id.
 * @param sessionId - The session whose approved actions should execute.
 * @param lease - The fenced session generation that owns provider and tool execution.
 * @param deps - Optional deterministic persistence-race seam used by durability tests.
 * @returns `needs_attention` when an in-flight/failed claim must not be retried automatically.
 */
export async function executeApprovedActions(
  orgId: string,
  sessionId: string,
  lease: RunGenerationLease,
  deps: GenerationEffectDeps = {},
): Promise<'settled' | 'needs_attention' | 'canceled'> {
  const session = await loadExecutableSession(orgId, sessionId);
  if (!(await mailSessionAuthorized(session))) return 'canceled';
  if ((await notificationTriageBrief(session)) === null) return 'canceled';
  const executor = toolboxExecutor(session);

  const approved = await db
    .select()
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.sessionId, sessionId),
        eq(sessionActivity.type, 'action'),
        eq(sessionActivity.approvalStatus, 'approved'),
      ),
    )
    .orderBy(asc(sessionActivity.createdAt));
  if (approved.length === 0) {
    return (await hasInFlightAction(sessionId)) ? 'needs_attention' : 'settled';
  }

  const registeredAgentActorId = await loadRegisteredAgentActorId(session);
  const withCalls = approved.filter((action) => action.body.action?.toolCall);
  let toolbox: OpenedToolbox | null = null;
  try {
    toolbox = withCalls.length > 0 ? await openToolbox(executor, session.id) : null;
    const context: ActionExecutionContext = {
      session,
      lease,
      deps,
      executor,
      registeredAgentActorId,
      toolbox,
    };
    for (const action of approved) {
      const step = await runOneApprovedAction(context, action);
      if (step !== 'continue') return step;
    }
  } finally {
    if (toolbox) await toolbox.close();
  }
  return 'settled';
}

/** Execute approved actions under the same admission mutex without consuming a provider turn. */
export async function executeApprovedGeneration(
  orgId: string,
  session: SessionRow,
  resumeSession: boolean,
  deps: LoopDeps,
): Promise<SessionRow> {
  assertHostedExecutionSurface(session);
  const lease = await claimRunGeneration(session, {
    leaseDurationMs: deps.leaseDurationMs,
    resumeSession,
    runnableStatuses: ['pending', 'running', 'awaiting_approval'],
  });
  const heartbeat = startRunGenerationHeartbeat(lease, deps.heartbeatIntervalMs);
  let generationSettled = false;
  let executionId: string | null = null;
  let checkpointed = false;
  try {
    executionId = await startSessionExecution(session.id);
    const outcome = await executeApprovedActions(orgId, session.id, lease, deps);
    heartbeat.stop();
    if (outcome !== 'settled') {
      const status = outcome === 'canceled' ? 'canceled' : 'awaiting_approval';
      const settled = await settleRunGeneration(lease, status);
      generationSettled = true;
      return settled;
    }
    await checkpointRunGeneration(lease);
    generationSettled = true;
    checkpointed = true;
    // Not defensively ignored: a genuine (if narrow) race between the checkpoint above and this
    // read — a concurrent hard-delete of the session landing in between — is real in production
    // but, like the analogous read in `run-generation.ts`'s `lockRunAdmissionSession`, not one
    // this suite's PGlite driver can reproduce (it serializes concurrent transaction callbacks
    // rather than interleaving their individual statements).
    const [current] = await db
      .select()
      .from(agentSession)
      .where(eq(agentSession.id, session.id))
      .limit(1);
    if (!current) throw new NotFoundError('Session not found');
    return current;
  } catch (error) {
    heartbeat.stop();
    if (!generationSettled) {
      const lastError = error instanceof Error ? error.message : 'Agent execution failed';
      await settleRunGeneration(lease, 'failed', lastError, latticeFailureActivity(session, error));
    }
    throw error;
  } finally {
    heartbeat.stop();
    if (executionId && !checkpointed) await finishAgentExecution(executionId);
  }
}
