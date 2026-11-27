import {
  isTemplateTailoring,
  requireTailoringTool,
  mayExecuteTemplateAutomatically,
} from './template-tailoring-policy';
import {
  sessionGenerationAuthorized,
  turnContextAuthorized,
} from './template-tailoring-session-policy';
import {
  toolOrganizationId,
  toolboxExecutor,
  requireAthenaOwner,
  requireRegisteredAgentId,
  generalActivityOrganizationId,
} from './session-executor';
import {
  persistTemplateToolProposal,
  templateToolExecutionInput,
  templateSafeActionResult,
} from './template-proposal-loop';
import { insertExecutorActivity as insertActivity } from './session-activity';
import { mailElicitationAttachmentContext } from '../services/athena-mail/attachments';
import { isMailSession, mailSessionAuthorized } from '../services/athena-mail/session-auth';
import { withDemoRuntimeBudget } from '../lib/demo-runtime-budget';
import { collectProviderTurn } from './provider-turn';
import { loadSessionAgent } from './session-agent';
import { notificationTriageBrief } from '../services/device-notifications/triage-context';
/**
 * `@docket/api` — the Athena agentic loop.
 *
 * @remarks
 * {@link driveSession} is **re-entrant**: every piece of state it needs lives in the
 * database (the `agent_session_transcript`, the `session_activity` rows, the session
 * status), so the first run, resume-after-approval (possibly days later),
 * resume-after-reply, and restart recovery are all the same code path. Each entry
 * starts by **reconciling** the transcript's trailing assistant message: any
 * `tool_use` without a paired result is answered from DB state (an applied action's
 * result, a rejection, an elicitation's human reply) — or, when the answer doesn't
 * exist yet, the session settles (`awaiting_approval` / `awaiting_input`) and the
 * loop stops. Only a fully-answered conversation runs another provider turn.
 *
 * Tool dispatch is governed by the pure {@link decideToolExecution} policy engine;
 * execution goes through the in-process MCP {@link Toolbox} as the agent's own actor,
 * so the scope layer and grant cascade bind every call.
 */
<<<<<<< HEAD
import {
  actor,
  agent,
  agentSession,
  db,
  genId,
  hub,
  organization,
  sessionActivity,
  task,
} from '@docket/db';
import type { AgentTurnRuntime } from '@docket/athena/turn';
=======
import { agent, agentSession, auditEvent, db, genId, sessionActivity, task } from '@docket/db';
import type { SessionActivityBody } from '@docket/db';
import type { AgentTurnRuntime, TurnUsage } from '@docket/athena/turn';
>>>>>>> 3c70b9333 (feat(agents): Wire time submissions, execution ledger, MCP elicitation, and cancel cleanup)
import type { TurnContentBlock, TurnMessage } from '@docket/athena/turn-protocol';
import type { SessionApprovalDecision } from '@docket/athena/agent-contract';
import { and, asc, desc, eq } from 'drizzle-orm';

import { assertProductCapability } from '../product-capability';
import { finishAgentExecution, startSessionExecution } from '../time/agent-execution';
import { approvalOutcome, finalStatus, finishedSettlement, hasRun } from './approval-outcome';
import { summarizeToolCall } from './tool-call-summary';
import { ConflictError, NotFoundError } from '../error';
import { env } from '../env';
import { insertAuditEvents } from '../lib/provenance/audit-events';
import { internalUserContext } from '../mcp/internal-session';
import { resolveActor } from '../mcp/auth';
import { decideActivity, decideProposalGroup } from '../routes/agent-session-approval';
import type { SessionRow } from '../routes/agent-session-helpers';
import { LatticeUnavailableError, resolveOwnerTurnRuntime } from '../routes/lattice-backend';
import { elicitationRequestFromToolInput } from '../services/elicitation-service';
import { materializeSessionElicitations } from './elicitation-scope';
import { classifyTool, decideUserOwnedToolExecution } from './approval-policy';
import { assertHostedExecutionSurface } from './execution-surface';
<<<<<<< HEAD
import { failureMessage } from './lattice-failure-copy';
=======
import { loadDriveAgentContext, requireRegisteredAgentId } from './loop-context';
>>>>>>> 3c70b9333 (feat(agents): Wire time submissions, execution ledger, MCP elicitation, and cancel cleanup)
import { markProvenance } from './provenance';
import { promptContext } from './subject-task';
import { buildSystemPrompt } from './system-prompt';
import {
  ASK_USER_TOOL,
  DOCKET_CONNECTION,
  openToolbox,
  type ToolboxResult,
  type ToolboxExecutor,
} from './toolbox';
import { loadTranscript, saveTranscript, toolUsesOf, type DbHandle } from './transcript';
import {
  checkpointRunGeneration,
  claimRunGeneration,
  DEFAULT_ATHENA_CONCURRENCY,
  settleRunGeneration,
  startRunGenerationHeartbeat,
  withRunGenerationFence,
  type RunGenerationEffect,
  type RunGenerationHeartbeat,
  type RunGenerationLease,
  addRunUsage,
} from './run-generation';

/** A deterministic boundary immediately before one generation-owned persistence transaction. */
export type GenerationEffectKind =
  | 'initial-transcript'
  | 'reconciled-transcript'
  | 'thought-activity'
  | 'response-activity'
  | 'assistant-turn'
  | 'action-claim'
  | 'action-dispatch'
  | 'action-result';

/** Injectable dependencies for the loop (tests script the turn runtime). */
export interface LoopDeps {
  /** The provider turn runtime; defaults to the container's `agentTurn` port. */
  readonly turnRuntime?: AgentTurnRuntime;
  /** Test seam for one durable generation's lease lifetime. */
  readonly leaseDurationMs?: number;
  /** Test seam for the healthy-worker lease renewal cadence. */
  readonly heartbeatIntervalMs?: number;
  /** Test seam for Athena's per-generation provider-turn checkpoint quantum. */
  readonly generationTurnQuantum?: number;
  /** Test seam that can rotate a lease immediately before an owned persistence transaction. */
  readonly beforeGenerationEffect?: (kind: GenerationEffectKind) => Promise<void>;
}

export { DEFAULT_ATHENA_CONCURRENCY };

/** A `tool_use` block extracted from an assistant message. */
interface ToolUse {
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
}

<<<<<<< HEAD
/** Resolve caller-owned Athena preferences from the persisted session executor. */
async function principalAthenaPreferences(session: SessionRow): Promise<{
  readonly approvalMode: AthenaApprovalMode;
  readonly instructions: string | null;
}> {
  const rows =
    session.executorKind === 'athena'
      ? await db
          .select({ preferences: hub.preferences })
          .from(hub)
          .where(eq(hub.userId, requireAthenaOwner(session)))
          .limit(1)
      : session.initiatorId
        ? await db
            .select({ preferences: hub.preferences })
            .from(actor)
            .innerJoin(hub, eq(actor.userId, hub.userId))
            .where(eq(actor.id, session.initiatorId))
            .limit(1)
        : [];
  const preferences = HubPreferences.parse(rows[0]?.preferences ?? {});
  const instructions = preferences.athena?.instructions?.trim();
  return {
    approvalMode: isMailSession(session)
      ? 'ask_before_acting'
      : (preferences.athena?.approvalMode ?? 'ask_before_acting'),
    instructions: instructions && instructions.length > 0 ? instructions : null,
  };
}

=======
/** Return the workspace named by a Docket tool input, when present. */
function toolOrganizationId(input: unknown): string | null {
  if (!input || typeof input !== 'object') return null;
  const value = (input as Record<string, unknown>)['orgId'];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Build the toolbox identity exclusively from the persisted executor columns. */
function toolboxExecutor(session: SessionRow): ToolboxExecutor {
  if (session.executorKind === 'athena') {
    /* v8 ignore next -- @preserve defensive: agent_session_executor_shape_check guarantees an
       athena session's ownerUserId is NOT NULL at the database level */
    if (!session.ownerUserId) throw new Error('Athena session is missing its owner');
    return { kind: 'athena', ownerUserId: session.ownerUserId };
  }
  /* v8 ignore next 3 -- @preserve defensive: agent_session_executor_shape_check guarantees a
     registered_agent session's organizationId and agentId are both NOT NULL at the database
     level */
  if (!session.organizationId || !session.agentId) {
    throw new Error('Registered-agent session is missing its workspace identity');
  }
  return {
    kind: 'registered_agent',
    organizationId: session.organizationId,
    agentId: session.agentId,
  };
}

/** Workspace attribution for personal-neutral versus registered-agent activity. */
function generalActivityOrganizationId(session: SessionRow): string | null {
  return session.executorKind === 'athena' ? null : session.organizationId;
}

/** Extract the tool_use blocks of a message. */
function toolUsesOf(message: TurnMessage): ToolUse[] {
  return message.content.flatMap((b) =>
    b.type === 'tool_use' ? [{ id: b.id, name: b.name, input: b.input }] : [],
  );
}

/** Insert one activity row and return it. */
async function insertActivity(
  handle: DbHandle,
  organizationId: string | null,
  sessionId: string,
  type: 'thought' | 'response' | 'elicitation' | 'error' | 'action',
  body: SessionActivityBody,
  extras: { approvalStatus?: 'proposed' | 'applied'; proposalGroupId?: string } = {},
): Promise<string> {
  const [row] = await handle
    .insert(sessionActivity)
    .values({ sessionId, organizationId, type, body, ...extras })
    .returning({ id: sessionActivity.id });
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!row) throw new Error('activity insert returned no row');
  return row.id;
}

>>>>>>> 3c70b9333 (feat(agents): Wire time submissions, execution ledger, MCP elicitation, and cancel cleanup)
/** Run one persisted effect after the deterministic race seam and behind the transaction fence. */
async function persistGenerationEffect<T>(
  lease: RunGenerationLease,
  deps: Pick<LoopDeps, 'beforeGenerationEffect'>,
  kind: GenerationEffectKind,
  effect: RunGenerationEffect<T>,
): Promise<T> {
  await deps.beforeGenerationEffect?.(kind);
  return withRunGenerationFence(lease, effect);
}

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
async function insertExecutionAudit(
  handle: DbHandle,
  orgId: string,
  sessionId: string,
  executor: ToolboxExecutor,
  authorizationActorId: string | null,
  initiatorId: string | null,
  activityId: string,
  tool: string,
): Promise<void> {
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

/** The reconciliation outcome for one unanswered tool_use. */
type Reconciled =
  | { readonly kind: 'result'; readonly result: ToolboxResult }
  | { readonly kind: 'await_approval' }
  | { readonly kind: 'await_input' };

/**
 * Answer one unanswered `tool_use` from DB state, or report what it is waiting on.
 */
async function reconcileToolUse(sessionId: string, use: ToolUse): Promise<Reconciled> {
  if (use.name === ASK_USER_TOOL) {
    const prompts = await db
      .select({ id: sessionActivity.id, createdAt: sessionActivity.createdAt })
      .from(sessionActivity)
      .where(and(eq(sessionActivity.sessionId, sessionId), eq(sessionActivity.type, 'elicitation')))
      .orderBy(asc(sessionActivity.createdAt));
    const prompt = (
      await Promise.all(
        prompts.map(async (p) => {
          const rows = await db
            .select({ body: sessionActivity.body })
            .from(sessionActivity)
            .where(eq(sessionActivity.id, p.id));
          return { ...p, toolUseId: rows[0]?.body['toolUseId'] };
        }),
      )
    ).find((p) => p.toolUseId === use.id);
    if (!prompt) return { kind: 'await_input' };
    const replies = await db
      .select({ body: sessionActivity.body, createdAt: sessionActivity.createdAt })
      .from(sessionActivity)
      .where(and(eq(sessionActivity.sessionId, sessionId), eq(sessionActivity.type, 'response')))
      .orderBy(asc(sessionActivity.createdAt));
    const answered =
      replies.find((candidate) => candidate.body['toolUseId'] === use.id) ??
      replies.find((candidate) => candidate.createdAt.getTime() > prompt.createdAt.getTime());
    if (!answered) return { kind: 'await_input' };
    // A typed elicitation delivers the *parsed value* the server validated — `true`, `"acme"`, an
    // object — so the model reads back exactly what the schema promised. The prose beside it is
    // for the person reading the transcript, and is only the fallback for a legacy free-text reply.
    if ('elicitationAnswer' in answered.body) {
      const attachmentContext = await mailElicitationAttachmentContext(
        sessionId,
        typeof answered.body['elicitationId'] === 'string' ? answered.body['elicitationId'] : '',
      );
      return {
        kind: 'result',
        result: {
          content: [JSON.stringify(answered.body['elicitationAnswer']), attachmentContext]
            .filter(Boolean)
            .join('\n\n'),
          isError: false,
        },
      };
    }
    const reply = answered.body.text;
    if (!reply) return { kind: 'await_input' };
    return { kind: 'result', result: { content: reply, isError: false } };
  }

  const actions = await db
    .select({ body: sessionActivity.body, approvalStatus: sessionActivity.approvalStatus })
    .from(sessionActivity)
    .where(and(eq(sessionActivity.sessionId, sessionId), eq(sessionActivity.type, 'action')));
  const action = actions.find((a) => a.body.action?.toolCall?.toolUseId === use.id);
  /* v8 ignore next 2 -- @preserve defensive: every tool_use gets an action row in the same turn */
  if (!action) return { kind: 'result', result: { content: 'Result unavailable.', isError: true } };

  if (hasRun(action.approvalStatus)) {
    const result = action.body.action?.result;
    return {
      kind: 'result',
      result: { content: result?.content ?? 'Applied.', isError: result?.isError ?? false },
    };
  }
  if (action.approvalStatus === 'rejected') {
    return {
      kind: 'result',
      result: {
        content: 'Rejected by the approver. Adapt your plan; do not retry the same change.',
        isError: true,
      },
    };
  }
  if (action.body.action?.mode === 'suggestion') {
    return {
      kind: 'result',
      result: {
        content: 'Recorded as a suggestion for human review; NOT executed. Continue.',
        isError: false,
      },
    };
  }
  // A proposal still awaiting a decision (or an `approved` row whose execution is in
  // flight) parks the session.
  return { kind: 'await_approval' };
}

/** Initialize the durable conversation once, behind the generation fence. */
async function loadOrStartTranscript(
  session: SessionRow,
  triageBrief: string | undefined,
  execution: { lease: RunGenerationLease; deps: LoopDeps },
): Promise<TurnMessage[]> {
  const messages = await loadTranscript(db, session.id);
  if (messages.length > 0) return messages;
  const organizationId =
    session.executorKind === 'athena' ? session.contextOrganizationId : session.organizationId;
  const initial: TurnMessage[] = [
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: triageBrief ?? (await deriveBrief(organizationId, session.taskId, session.id)),
        },
      ],
    },
  ];
  await persistGenerationEffect(execution.lease, execution.deps, 'initial-transcript', async (tx) =>
    saveTranscript(
      tx,
      session.id,
      generalActivityOrganizationId(session),
      initial,
      session.ownerUserId,
    ),
  );
  return initial;
}

/** Admission policy for one durable loop entry point. */
interface DriveAdmission {
  readonly runnableStatuses: readonly SessionRow['status'][];
  readonly clearEndedAt?: boolean;
  /** Preclaimed queued generation supplied by the authenticated Workflow callback. */
  readonly lease?: RunGenerationLease;
  /** Return after one checkpoint instead of claiming the next generation in-process. */
  readonly stopAfterGeneration?: boolean;
}

/** Persist only a Docket-owned Lattice reason when an interactive run fails. */
function latticeFailureActivity(
  session: SessionRow,
  error: unknown,
): RunGenerationEffect<void> | undefined {
  if (!(error instanceof LatticeUnavailableError)) return undefined;
  return async (tx) => {
    await insertActivity(tx, generalActivityOrganizationId(session), session.id, 'error', {
      text: failureMessage(error.reason),
      code: error.reason,
      source: 'lattice',
    });
  };
}

/** Reconcile a turn's tool calls in order, stopping at the first unresolved approval or reply. */
async function reconcileToolUses(
  sessionId: string,
  uses: readonly ToolUse[],
): Promise<TurnContentBlock[] | 'awaiting_approval' | 'awaiting_input'> {
  const results: TurnContentBlock[] = [];
  for (const use of uses) {
    const outcome = await reconcileToolUse(sessionId, use);
    if (outcome.kind === 'await_approval') return 'awaiting_approval';
    if (outcome.kind === 'await_input') return 'awaiting_input';
    results.push({
      type: 'tool_result',
      toolUseId: use.id,
      content: outcome.result.content,
      isError: outcome.result.isError,
    });
  }
  return results;
}

/** Drive a session only after its entry-point states win durable admission atomically. */
async function driveSessionWithAdmission(
  orgId: string,
  sessionId: string,
  deps: LoopDeps,
  admission: DriveAdmission,
): Promise<SessionRow> {
  const [session] = await db
    .select()
    .from(agentSession)
    .where(eq(agentSession.id, sessionId))
    .limit(1);
  if (!session) throw new NotFoundError('Session not found');
  if (session.executorKind === 'registered_agent' && session.organizationId !== orgId) {
    throw new NotFoundError('Session not found');
  }
  assertHostedExecutionSurface(session);
  if (!admission.runnableStatuses.includes(session.status)) {
    throw new ConflictError('Session is not in a runnable state');
  }
  const executor = toolboxExecutor(session);
<<<<<<< HEAD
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
=======
  const { agentRow, contextOrganizationId, contextName, principalPreferences } =
    await loadDriveAgentContext(session, orgId);
>>>>>>> 3c70b9333 (feat(agents): Wire time submissions, execution ledger, MCP elicitation, and cancel cleanup)

  const maxTurns = deps.generationTurnQuantum ?? env.AGENT_MAX_TURNS;

  // Paid-product gate, only on a session's FIRST run: every door (REST, the run_agent
  // MCP tool, the proactive sweep) funnels through here, and resumes of an
  // already-started session are deliberately exempt so an approval arriving after a
  // product lapse still lands the work the user already reviewed.
  if (session.startedAt === null) {
    if (contextOrganizationId) await assertProductCapability(contextOrganizationId, 'athena');
  }

  let lease =
    admission.lease ??
    (await claimRunGeneration(session, {
      leaseDurationMs: deps.leaseDurationMs,
      runnableStatuses: admission.runnableStatuses,
      clearEndedAt: admission.clearEndedAt,
    }));
  let heartbeat: RunGenerationHeartbeat = startRunGenerationHeartbeat(
    lease,
    deps.heartbeatIntervalMs,
  );
  let generationTurns = 0;

  let toolbox: Awaited<ReturnType<typeof openToolbox>> | null = null;
  let executionId: string | null = null;
  let executionCheckpointed = false;
  try {
<<<<<<< HEAD
=======
    executionId = await startSessionExecution(sessionId);
    const openedToolbox = (toolbox = await openToolbox(executor, sessionId));
>>>>>>> 3c70b9333 (feat(agents): Wire time submissions, execution ledger, MCP elicitation, and cancel cleanup)
    const settleOwned = async (
      status: 'awaiting_input' | 'awaiting_approval' | 'completed' | 'failed' | 'canceled',
      lastError?: string,
      errorActivity?: string,
    ): Promise<SessionRow> => {
      heartbeat.stop();
      return settleRunGeneration(
        lease,
        status,
        lastError,
        errorActivity
          ? async (tx) => {
              await insertActivity(tx, generalActivityOrganizationId(session), sessionId, 'error', {
                text: errorActivity,
              });
            }
          : undefined,
      );
    };

    // Resolve after entering the generation's settlement scope. An expired personal grant can
    // refuse before the first model call; that must release the claimed run instead of leaving it
    // in "running" until the lease expires. Resolution never falls back to a cloud model.
    if (!(await sessionGenerationAuthorized(session))) return await settleOwned('canceled');
    const triageBrief = await notificationTriageBrief(session);
    if (triageBrief === null) return await settleOwned('canceled');
    const turnRuntime = await selectSessionRuntime(session, deps.turnRuntime);
    const openedToolbox = (toolbox = await openToolbox(executor, sessionId));

    let messages = await loadOrStartTranscript(session, triageBrief, { lease, deps });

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

    for (;;) {
      if (!(await sessionGenerationAuthorized(session))) return await settleOwned('canceled');
      if ((await notificationTriageBrief(session)) === null) return await settleOwned('canceled');
      const execution = await executeApprovedActions(orgId, sessionId, lease, deps);
      if (execution !== 'settled') {
        return await settleOwned(execution === 'canceled' ? 'canceled' : 'awaiting_approval');
      }

      // ── Reconcile: answer the trailing assistant message's tool_uses from DB state.
      const last = messages.at(-1);
      if (last?.role === 'assistant') {
        const uses = toolUsesOf(last);
        if (uses.length > 0) {
          const results = await reconcileToolUses(sessionId, uses);
          if (typeof results === 'string') return await settleOwned(results);
          messages = [...messages, { role: 'user', content: results }];
          await persistGenerationEffect(lease, deps, 'reconciled-transcript', async (tx) =>
            saveTranscript(
              tx,
              sessionId,
              generalActivityOrganizationId(session),
              messages,
              session.ownerUserId,
            ),
          );
        } else {
          // A trailing assistant message with no tool calls is a finished job.
          return await settleOwned(...(await finishedSettlement(sessionId)));
        }
      }

      // ── Between turns: honor pause/cancel/takeover flips made while we worked.
      const [current] = await db
        .select()
        .from(agentSession)
        .where(eq(agentSession.id, sessionId))
        .limit(1);
      if (current?.status !== 'running') {
        /* v8 ignore next -- @preserve defensive: the session row exists */
        if (!current) throw new Error('session vanished mid-run');
        if (current.status === 'canceled') return await settleOwned('canceled');
        return await settleOwned('awaiting_input');
      }

      // ── Turn budget: a checkpoint quantum for Athena, a legacy terminal cap otherwise.
      const assistantTurns = messages.filter((m) => m.role === 'assistant').length;
      if (session.executorKind === 'athena' && generationTurns >= maxTurns) {
        heartbeat.stop();
        await checkpointRunGeneration(lease);
        if (admission.stopAfterGeneration) {
          executionCheckpointed = true;
          return session;
        }
        lease = await claimRunGeneration(session, { leaseDurationMs: deps.leaseDurationMs });
        heartbeat = startRunGenerationHeartbeat(lease, deps.heartbeatIntervalMs);
        generationTurns = 0;
      } else if (session.executorKind === 'registered_agent' && assistantTurns >= maxTurns) {
        const message = `Turn budget exhausted (${String(maxTurns)} turns)`;
        return await settleOwned('failed', message, `${message}; stopping the session.`);
      }

      // ── One provider turn.
      await heartbeat.assertActive();
      const {
        message: assistantMessage,
        stopReason,
        usage: turnUsage,
        usageBackend,
      } = await collectProviderTurn(
        turnRuntime,
        { system, messages, tools: openedToolbox.tools, subjectTask: context.subjectTask },
        async (type, text) => {
          if (isTemplateTailoring(session)) return;
          await persistGenerationEffect(
            lease,
            deps,
            type === 'thought' ? 'thought-activity' : 'response-activity',
            async (tx) => {
              await insertActivity(tx, generalActivityOrganizationId(session), sessionId, type, {
                text,
              });
            },
          );
        },
      );
      if (!(await turnContextAuthorized(session))) return await settleOwned('canceled');
      generationTurns += 1;

      if (stopReason === 'refusal') {
        return await settleOwned(
          'failed',
          'Model refusal',
          'The agent declined to complete this task (model refusal).',
        );
      }
      if (stopReason === 'max_tokens') {
        return await settleOwned(
          'failed',
          'Provider output limit exceeded',
          'The turn exceeded the output limit before completing.',
        );
      }

      messages = [...messages, assistantMessage];
      const uses = toolUsesOf(assistantMessage);
      uses.forEach((use) => {
        requireTailoringTool(session, use.name, use.input);
      });
      const proposalGroupId = genId();

      // Persist the transcript and the gated/elicitation rows atomically, so a crash
      // between "model asked" and "rows exist" cannot strand an unanswerable tool_use.
      const askedUser = uses.some((use) => use.name === ASK_USER_TOOL);
      await persistGenerationEffect(lease, deps, 'assistant-turn', async (tx) => {
        // Folded into the transaction that already persists the turn, so a crash cannot leave the
        // transcript recorded and its cost unrecorded, and so accounting costs no extra round trip.
        await addRunUsage(tx, lease.runId, turnUsage, usageBackend);
        await saveTranscript(
          tx,
          sessionId,
          generalActivityOrganizationId(session),
          messages,
          session.ownerUserId,
        );
        for (const use of uses) {
          if (use.name === ASK_USER_TOOL) {
            const request = elicitationRequestFromToolInput(use.input);
            // The whole tool input rides in the body, because the typed request behind this row is
            // materialized after the fence — this transaction may not reach outside itself to
            // create the task the question hangs off.
            await tx.insert(sessionActivity).values({
              sessionId,
              organizationId: generalActivityOrganizationId(session),
              type: 'elicitation',
              body: {
                ...(use.input && typeof use.input === 'object'
                  ? (use.input as Record<string, unknown>)
                  : {}),
                text: request.question,
                actionSummary: request.actionSummary,
                toolUseId: use.id,
              },
            });
            continue;
          }
          const decision = decideUserOwnedToolExecution(
            agentRow.approvalPolicy,
            principalPreferences.approvalMode,
            classifyTool(
              openedToolbox.annotations(use.name),
              openedToolbox.annotationSource(use.name),
            ),
          );
          const target = openedToolbox.resolve(use.name);
          if (target.connection === DOCKET_CONNECTION && target.rawName === 'define_template') {
            const targetOrg = toolOrganizationId(use.input) ?? session.organizationId;
            if (!targetOrg) throw new NotFoundError('Workspace not found');
            await persistTemplateToolProposal(tx, {
              sessionId,
              orgId: targetOrg,
              toolUseId: use.id,
              proposalGroupId,
              raw: use.input,
              execute: mayExecuteTemplateAutomatically(session, decision),
            });
            continue;
          }
          await tx.insert(sessionActivity).values({
            sessionId,
            organizationId:
              session.executorKind === 'athena'
                ? toolOrganizationId(use.input)
                : session.organizationId,
            type: 'action',
            approvalStatus: decision === 'execute' ? 'approved' : 'proposed',
            proposalGroupId,
            body: {
              action: {
                kind: use.name,
                summary: summarizeToolCall(use.name, use.input),
                toolCall: {
                  connection: target.connection,
                  tool: target.rawName,
                  input: use.input,
                  toolUseId: use.id,
                },
                mode: decision === 'record_only' ? 'suggestion' : 'proposal',
              },
            },
          });
        }
      });
      // Give each question raised this turn its typed request: a task to hang off, a deadline, a
      // timeout policy, and — when it is time-sensitive — an actionable notification. Deliberately
      // outside the fence, because creating a task is not part of this generation's transaction;
      // it is idempotent and re-runs on the next turn if this process dies here.
      if (askedUser) await materializeSessionElicitations(session);
      // The loop's next iteration claims every immediately runnable action before dispatch,
      // then reconciles results or parks on a proposal/elicitation.
    }
  } catch (error) {
    heartbeat.stop();
    const lastError = error instanceof Error ? error.message : 'Agent execution failed';
    await settleRunGeneration(lease, 'failed', lastError, latticeFailureActivity(session, error));
    throw error;
  } finally {
    heartbeat.stop();
    if (toolbox) await toolbox.close();
    if (executionId && !executionCheckpointed) await finishAgentExecution(executionId);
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

/** Derive the runtime brief: linked task title → seeded prompt → session id. */
async function deriveBrief(
  orgId: string | null,
  taskId: string | null,
  sessionId: string,
): Promise<string> {
  if (taskId && orgId) {
    const rows = await db
      .select({ title: task.title })
      .from(task)
      .where(and(eq(task.id, taskId), eq(task.organizationId, orgId)))
      .limit(1);
    if (rows[0]) return rows[0].title;
  }
  const prompts = await db
    .select({ body: sessionActivity.body })
    .from(sessionActivity)
    .where(and(eq(sessionActivity.sessionId, sessionId), eq(sessionActivity.type, 'response')))
    .orderBy(asc(sessionActivity.createdAt))
    .limit(1);
  const seed = prompts[0];
  if (!seed?.body.text) return sessionId;
  // A conversation opened by an inbound email has that email as its earliest `response` row, so
  // the brief this returns can be text a stranger wrote. It frames the model's first turn, which
  // is why it gets the same envelope the transcript copy already carries.
  return markProvenance(seed.body.text, seed.body.provenance ?? 'principal', seed.body.origin);
}

/**
 * Conditionally claim and execute every `approved` action of a session.
 *
 * @remarks
 * The `approved → executing` update is the non-repeatable dispatch boundary. Only the caller that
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
  deps: Pick<LoopDeps, 'beforeGenerationEffect'> = {},
): Promise<'settled' | 'needs_attention' | 'canceled'> {
  const sessionRows = await db
    .select()
    .from(agentSession)
    .where(eq(agentSession.id, sessionId))
    .limit(1);
  const session = sessionRows[0];
  if (!session) throw new NotFoundError('Session not found');
  if (session.executorKind === 'registered_agent' && session.organizationId !== orgId) {
    throw new NotFoundError('Session not found');
  }
  assertHostedExecutionSurface(session);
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
    return inFlight ? 'needs_attention' : 'settled';
  }

  const agentRows =
    session.executorKind === 'registered_agent'
      ? await db
          .select({ actorId: agent.actorId })
          .from(agent)
          .where(eq(agent.id, requireRegisteredAgentId(session)))
          .limit(1)
      : [];
  const registeredAgentActorId = agentRows[0]?.actorId ?? null;

  const withCalls = approved.filter((a) => a.body.action?.toolCall);
  let toolbox: Awaited<ReturnType<typeof openToolbox>> | null = null;
  try {
    toolbox = withCalls.length > 0 ? await openToolbox(executor, session.id) : null;
    for (const action of approved) {
      if (!(await mailSessionAuthorized(session))) return 'canceled';
      const claimed = await persistGenerationEffect(lease, deps, 'action-claim', async (tx) => {
        const [row] = await tx
          .update(sessionActivity)
          .set({ approvalStatus: 'executing' })
          .where(
            and(eq(sessionActivity.id, action.id), eq(sessionActivity.approvalStatus, 'approved')),
          )
          .returning();
        return row;
      });
      if (!claimed) continue;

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
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Approved action execution failed';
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
              and(
                eq(sessionActivity.id, claimed.id),
                eq(sessionActivity.approvalStatus, 'executing'),
              ),
            );
          await insertActivity(tx, generalActivityOrganizationId(session), sessionId, 'error', {
            text: 'An approved action needs attention and was not retried.',
          });
        });
        return 'needs_attention';
      }
      const actionOrganizationId =
        session.executorKind === 'athena'
          ? toolOrganizationId(call?.input)
          : session.organizationId;
      const authorizationActorId =
        !executionFailed && actionOrganizationId
          ? await executionAuditActorId(actionOrganizationId, executor, registeredAgentActorId)
          : null;
      const settled = await persistGenerationEffect(lease, deps, 'action-result', async (tx) => {
        const [row] = await tx
          .update(sessionActivity)
          .set({ approvalStatus: approvalOutcome(executionFailed), body })
          .where(
            and(
              eq(sessionActivity.id, claimed.id),
              eq(sessionActivity.approvalStatus, 'executing'),
            ),
          )
          .returning({ id: sessionActivity.id });
        if (!row) return undefined;
        if (!executionFailed && actionOrganizationId) {
          await insertExecutionAudit(
            tx,
            actionOrganizationId,
            sessionId,
            executor,
            authorizationActorId,
            session.initiatorId,
            claimed.id,
            call?.tool ?? claimed.body.action?.kind ?? 'action',
          );
        }
        return row;
      });
      if (!settled) return 'needs_attention';
    }
  } finally {
    if (toolbox) await toolbox.close();
  }
  return 'settled';
}

/** Execute approved actions under the same admission mutex without consuming a provider turn. */
async function executeApprovedGeneration(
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

/** Whether an activity decision was already durably approved but has not reached dispatch. */
async function isRetryableActivityApproval(
  sessionId: string,
  activityId: string,
): Promise<boolean> {
  const [activity] = await db
    .select({ approvalStatus: sessionActivity.approvalStatus, type: sessionActivity.type })
    .from(sessionActivity)
    .where(and(eq(sessionActivity.id, activityId), eq(sessionActivity.sessionId, sessionId)))
    .limit(1);
  return activity?.type === 'action' && activity.approvalStatus === 'approved';
}

/** Whether the selected proposal group is wholly in the retryable approved-before-dispatch state. */
async function isRetryableGroupApproval(
  sessionId: string,
  proposalGroupId: string,
  activityIds?: readonly string[],
): Promise<boolean> {
  const members = await db
    .select({ id: sessionActivity.id, approvalStatus: sessionActivity.approvalStatus })
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.sessionId, sessionId),
        eq(sessionActivity.type, 'action'),
        eq(sessionActivity.proposalGroupId, proposalGroupId),
      ),
    );
  const wanted = activityIds ? new Set(activityIds) : null;
  const selected = wanted ? members.filter(({ id }) => wanted.has(id)) : members;
  return (
    selected.length > 0 && selected.every(({ approvalStatus }) => approvalStatus === 'approved')
  );
}

/**
 * Decide a whole proposal group (optionally a subset), execute what was approved, and
 * resume the loop when the session came back to `running`.
 *
 * @remarks
 * The batch counterpart of {@link approveAndResume} — the "Approve all N" /
 * "Approve selected" surface behind the ghost system's group review.
 *
 * @param orgId - The active organization id.
 * @param approverActorId - The approver's actor id (audited).
 * @param sessionId - The session that owns the group.
 * @param proposalGroupId - The batch to decide.
 * @param decision - Approve or reject the batch.
 * @param activityIds - Optional subset; omitted decides the whole group.
 * @param deps - Injectable turn runtime (tests script it).
 * @returns the settled session row after any resume.
 */
export async function approveGroupAndResume(
  orgId: string,
  approverActorId: string | null,
  sessionId: string,
  proposalGroupId: string,
  decision: 'approve' | 'reject',
  activityIds?: readonly string[],
  deps: LoopDeps = {},
): Promise<SessionRow> {
  const retryingApprovedGroup =
    decision === 'approve' &&
    (await isRetryableGroupApproval(sessionId, proposalGroupId, activityIds));
  if (!retryingApprovedGroup) {
    await decideProposalGroup(
      orgId,
      approverActorId,
      sessionId,
      proposalGroupId,
      decision,
      activityIds,
    );
  }

  const rows = await db.select().from(agentSession).where(eq(agentSession.id, sessionId)).limit(1);
  /* v8 ignore next -- @preserve defensive: decideProposalGroup already 404'd unknown sessions */
  if (!rows[0]) throw new NotFoundError('Session not found');
  const resumeSession = (await finalStatus(sessionId)) === 'completed';
  const transcript = await loadTranscript(db, sessionId);
  if (resumeSession && transcript.length > 0) {
    return driveSessionWithAdmission(orgId, sessionId, deps, {
      runnableStatuses: ['pending', 'running', 'awaiting_approval'],
    });
  }
  return executeApprovedGeneration(orgId, rows[0], resumeSession, deps);
}

/**
 * Decide on a proposed action, execute whatever the decision unlocked, and resume the
 * loop when the session came back to `running`.
 *
 * @remarks
 * The composition the approval routes call: {@link decideActivity} (transactional
 * status flips + audit) → {@link executeApprovedActions} (post-commit tool execution)
 * → {@link driveSession} re-entry, whose reconcile step feeds the results — or the
 * rejection — back to the model.
 *
 * @param orgId - The active organization id.
 * @param approverActorId - The approver's actor id (audited).
 * @param sessionId - The session that owns the activity.
 * @param activityId - The proposed action being decided.
 * @param decision - Approve/reject and its scope.
 * @param deps - Injectable turn runtime (tests script it).
 * @returns the settled session row after any resume.
 */
export async function approveAndResume(
  orgId: string,
  approverActorId: string | null,
  sessionId: string,
  activityId: string,
  decision: SessionApprovalDecision,
  deps: LoopDeps = {},
): Promise<SessionRow> {
  const retryingApprovedActivity =
    decision.decision === 'approve' && (await isRetryableActivityApproval(sessionId, activityId));
  if (!retryingApprovedActivity) {
    await decideActivity(orgId, approverActorId, sessionId, activityId, decision);
  }

  const rows = await db.select().from(agentSession).where(eq(agentSession.id, sessionId)).limit(1);
  /* v8 ignore next -- @preserve defensive: decideActivity already 404'd unknown sessions */
  if (!rows[0]) throw new NotFoundError('Session not found');
  const resumeSession = (await finalStatus(sessionId)) === 'completed';
  // Only sessions the loop owns (a transcript exists) resume; a hand-created session
  // with no conversation state has nothing to continue.
  const transcript = await loadTranscript(db, sessionId);
  if (resumeSession && transcript.length > 0) {
    return driveSessionWithAdmission(orgId, sessionId, deps, {
      runnableStatuses: ['pending', 'running', 'awaiting_approval'],
    });
  }
  return executeApprovedGeneration(orgId, rows[0], resumeSession, deps);
}

/** Approve the latest proposed action through the durable approval and drive composition. */
export async function approveLatestAndResume(
  orgId: string,
  approverActorId: string | null,
  sessionId: string,
  deps: LoopDeps = {},
): Promise<SessionRow> {
  const [session] = await db
    .select({ status: agentSession.status })
    .from(agentSession)
    .where(eq(agentSession.id, sessionId))
    .limit(1);
  if (!session) throw new NotFoundError('Session not found');
  if (session.status !== 'awaiting_approval') {
    throw new ConflictError('Session is not awaiting approval');
  }
  const [proposedAction] = await db
    .select({ id: sessionActivity.id })
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.sessionId, sessionId),
        eq(sessionActivity.type, 'action'),
        eq(sessionActivity.approvalStatus, 'proposed'),
      ),
    )
    .orderBy(desc(sessionActivity.createdAt))
    .limit(1);
  const [approvedAction] = proposedAction
    ? []
    : await db
        .select({ id: sessionActivity.id })
        .from(sessionActivity)
        .where(
          and(
            eq(sessionActivity.sessionId, sessionId),
            eq(sessionActivity.type, 'action'),
            eq(sessionActivity.approvalStatus, 'approved'),
          ),
        )
        .orderBy(desc(sessionActivity.createdAt))
        .limit(1);
  const action = proposedAction ?? approvedAction;
  if (!action) throw new ConflictError('No proposed action awaiting approval');
  return approveAndResume(
    orgId,
    approverActorId,
    sessionId,
    action.id,
    { decision: 'approve' },
    deps,
  );
}

/** Apply reviewer provider-turn admission to personal and registered-agent execution alike. */
async function selectSessionRuntime(
  session: SessionRow,
  override?: AgentTurnRuntime,
): Promise<AgentTurnRuntime> {
  const runtime = override ?? (await resolveOwnerTurnRuntime(session.ownerUserId));
  if (session.ownerUserId) return withDemoRuntimeBudget(runtime, { userId: session.ownerUserId });
  if (!session.organizationId) return runtime;
  return withDemoRuntimeBudget(runtime, { organizationId: session.organizationId });
}
