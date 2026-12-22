/**
 * `@docket/api` — persistence of streamed thoughts/responses, assistant turns, and gated tool rows.
 */
import { genId, sessionActivity } from '@docket/db';
import type { TurnUsage } from '@docket/athena/turn';
import type { TurnMessage } from '@docket/athena/turn-protocol';

import { NotFoundError } from '../../error';
import type { SessionRow } from '../../routes/agent-session-helpers';
import { elicitationRequestFromToolInput } from '../../services/elicitation-service';
import { classifyTool, decideUserOwnedToolExecution } from '../approval-policy';
import { requireContextGatheringTool } from '../context-gathering-policy';
import { requireSuggestionTool, suggestionDecision } from '../event-suggestion-policy';
import { materializeSessionElicitations } from '../elicitation-scope';
import type { principalAthenaPreferences } from '../principal-preferences';
import { addRunUsage, type RunGenerationLease } from '../run-generation';
import { insertExecutorActivity as insertActivity } from '../session-activity';
import type { loadSessionAgent } from '../session-agent';
import { generalActivityOrganizationId, toolOrganizationId } from '../session-executor';
import { persistTemplateToolProposal } from '../template-proposal-loop';
import {
  isTemplateTailoring,
  mayExecuteTemplateAutomatically,
  requireTailoringTool,
} from '../template-tailoring-policy';
import { summarizeToolCall } from '../tool-call-summary';
import { ASK_USER_TOOL, DOCKET_CONNECTION, type Toolbox } from '../toolbox';
import { saveTranscript, toolUsesOf, type DbHandle } from '../transcript';
import { persistGenerationEffect, type LoopDeps, type ToolUse } from './types';

/** Loaded agent row returned by `loadSessionAgent`. */
export type LoadedSessionAgent = Awaited<ReturnType<typeof loadSessionAgent>>;

/** Loaded principal Athena preferences returned by `principalAthenaPreferences`. */
export type LoadedPrincipalPreferences = Awaited<ReturnType<typeof principalAthenaPreferences>>;

/** Parameters for streaming one thought/response activity inside the generation fence. */
export interface StreamActivityParams {
  readonly session: SessionRow;
  readonly lease: RunGenerationLease;
  readonly deps: LoopDeps;
  readonly type: 'thought' | 'response';
  readonly text: string;
}

/** Parameters for atomically persisting a completed provider turn and its tool rows. */
export interface PersistAssistantTurnParams {
  readonly session: SessionRow;
  readonly agentRow: LoadedSessionAgent;
  readonly principalPreferences: LoadedPrincipalPreferences;
  readonly openedToolbox: Toolbox;
  readonly lease: RunGenerationLease;
  readonly deps: LoopDeps;
  readonly messages: readonly TurnMessage[];
  readonly assistantMessage: TurnMessage;
  readonly turnUsage: TurnUsage | undefined;
  readonly usageBackend: 'lattice' | undefined;
}

/** Parameters for inserting one tool action or template proposal inside the turn transaction. */
interface InsertActionActivityParams {
  readonly tx: DbHandle;
  readonly session: SessionRow;
  readonly agentRow: LoadedSessionAgent;
  readonly principalPreferences: LoadedPrincipalPreferences;
  readonly openedToolbox: Toolbox;
  readonly proposalGroupId: string;
  readonly use: ToolUse;
}

/** Persist a streamed thought or text chunk unless template tailoring suppresses progress rows. */
export async function recordStreamActivity(params: StreamActivityParams): Promise<void> {
  const { session, lease, deps, type, text } = params;
  if (isTemplateTailoring(session)) return;
  await persistGenerationEffect(
    lease,
    deps,
    type === 'thought' ? 'thought-activity' : 'response-activity',
    async (tx) => {
      await insertActivity(tx, generalActivityOrganizationId(session), session.id, type, {
        text,
      });
    },
  );
}

/** Insert an `elicitation` row whose typed request is materialized after the turn fence. */
async function insertElicitationActivity(
  tx: DbHandle,
  session: SessionRow,
  use: ToolUse,
): Promise<void> {
  const request = elicitationRequestFromToolInput(use.input);
  // The whole tool input rides in the body, because the typed request behind this row is
  // materialized after the fence — this transaction may not reach outside itself to
  // create the task the question hangs off.
  await tx.insert(sessionActivity).values({
    sessionId: session.id,
    organizationId: generalActivityOrganizationId(session),
    type: 'elicitation',
    body: {
      ...(use.input && typeof use.input === 'object' ? (use.input as Record<string, unknown>) : {}),
      text: request.question,
      actionSummary: request.actionSummary,
      toolUseId: use.id,
    },
  });
}

/** Insert a template proposal or standard gated action row for one non-`ask_user` tool call. */
async function insertActionActivity(params: InsertActionActivityParams): Promise<void> {
  const { tx, session, agentRow, principalPreferences, openedToolbox, proposalGroupId, use } =
    params;
  const decision = suggestionDecision(
    session,
    use.name,
    decideUserOwnedToolExecution(
      agentRow.approvalPolicy,
      principalPreferences.approvalMode,
      classifyTool(openedToolbox.annotations(use.name), openedToolbox.annotationSource(use.name)),
    ),
  );
  const target = openedToolbox.resolve(use.name);
  if (target.connection === DOCKET_CONNECTION && target.rawName === 'define_template') {
    const targetOrg = toolOrganizationId(use.input) ?? session.organizationId;
    if (!targetOrg) throw new NotFoundError('Workspace not found');
    await persistTemplateToolProposal(tx, {
      sessionId: session.id,
      orgId: targetOrg,
      toolUseId: use.id,
      proposalGroupId,
      raw: use.input,
      execute: mayExecuteTemplateAutomatically(session, decision),
    });
    return;
  }
  await tx.insert(sessionActivity).values({
    sessionId: session.id,
    organizationId:
      session.executorKind === 'athena' ? toolOrganizationId(use.input) : session.organizationId,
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

/**
 * Atomically persist the assistant message, usage accounting, and any tool/elicitation rows,
 * then materialize typed elicitation requests outside the transaction fence.
 */
export async function persistAssistantTurn(
  params: PersistAssistantTurnParams,
): Promise<readonly TurnMessage[]> {
  const {
    session,
    agentRow,
    principalPreferences,
    openedToolbox,
    lease,
    deps,
    messages,
    assistantMessage,
    turnUsage,
    usageBackend,
  } = params;
  const nextMessages = [...messages, assistantMessage];
  const uses = toolUsesOf(assistantMessage);
  uses.forEach((use) => {
    requireTailoringTool(session, use.name, use.input);
    requireContextGatheringTool(session, openedToolbox, use.name);
    requireSuggestionTool(session, openedToolbox, use);
  });
  const proposalGroupId = genId();
  const askedUser = uses.some((use) => use.name === ASK_USER_TOOL);

  // Persist the transcript and the gated/elicitation rows atomically, so a crash
  // between "model asked" and "rows exist" cannot strand an unanswerable tool_use.
  await persistGenerationEffect(lease, deps, 'assistant-turn', async (tx) => {
    // Folded into the transaction that already persists the turn, so a crash cannot leave the
    // transcript recorded and its cost unrecorded, and so accounting costs no extra round trip.
    await addRunUsage(tx, lease.runId, turnUsage, usageBackend);
    await saveTranscript(
      tx,
      session.id,
      generalActivityOrganizationId(session),
      nextMessages,
      session.ownerUserId,
    );
    for (const use of uses) {
      if (use.name === ASK_USER_TOOL) {
        await insertElicitationActivity(tx, session, use);
      } else {
        await insertActionActivity({
          tx,
          session,
          agentRow,
          principalPreferences,
          openedToolbox,
          proposalGroupId,
          use,
        });
      }
    }
  });

  // Give each question raised this turn its typed request: a task to hang off, a deadline, a
  // timeout policy, and — when it is time-sensitive — an actionable notification. Deliberately
  // outside the fence, because creating a task is not part of this generation's transaction;
  // it is idempotent and re-runs on the next turn if this process dies here.
  if (askedUser) await materializeSessionElicitations(session);
  return nextMessages;
}
