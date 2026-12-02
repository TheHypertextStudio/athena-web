/**
 * `@docket/api` — transcript initialization and DB-state reconciliation for unanswered tool uses.
 */
import { db, sessionActivity, task } from '@docket/db';
import type { TurnContentBlock, TurnMessage } from '@docket/athena/turn-protocol';
import { and, asc, eq } from 'drizzle-orm';

import type { SessionRow } from '../../routes/agent-session-helpers';
import { mailElicitationAttachmentContext } from '../../services/athena-mail/attachments';
import { hasRun } from '../approval-outcome';
import { markProvenance } from '../provenance';
import { generalActivityOrganizationId } from '../session-executor';
import { ASK_USER_TOOL, type ToolboxResult } from '../toolbox';
import { loadTranscript, saveTranscript } from '../transcript';
import { persistGenerationEffect, type LoopLeaseExecution, type ToolUse } from './types';

/** The reconciliation outcome for one unanswered `tool_use`. */
type Reconciled =
  | { readonly kind: 'result'; readonly result: ToolboxResult }
  | { readonly kind: 'await_approval' }
  | { readonly kind: 'await_input' };

/** Derive the runtime brief: linked task title -> seeded prompt -> session id. */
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

/** Initialize the durable conversation once, behind the generation fence. */
export async function loadOrStartTranscript(
  session: SessionRow,
  triageBrief: string | undefined,
  execution: LoopLeaseExecution,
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

/** Find the persisted elicitation prompt row matching one `ask_user` call. */
async function findElicitationPrompt(
  sessionId: string,
  toolUseId: string,
): Promise<{ readonly id: string; readonly createdAt: Date } | undefined> {
  const prompts = await db
    .select({ id: sessionActivity.id, createdAt: sessionActivity.createdAt })
    .from(sessionActivity)
    .where(and(eq(sessionActivity.sessionId, sessionId), eq(sessionActivity.type, 'elicitation')))
    .orderBy(asc(sessionActivity.createdAt));
  const withToolUseId = await Promise.all(
    prompts.map(async (prompt) => {
      const rows = await db
        .select({ body: sessionActivity.body })
        .from(sessionActivity)
        .where(eq(sessionActivity.id, prompt.id));
      return { ...prompt, toolUseId: rows[0]?.body['toolUseId'] };
    }),
  );
  return withToolUseId.find((prompt) => prompt.toolUseId === toolUseId);
}

/** Reconcile one unanswered `ask_user` tool call against elicitation response rows. */
async function reconcileAskUserToolUse(sessionId: string, use: ToolUse): Promise<Reconciled> {
  const prompt = await findElicitationPrompt(sessionId, use.id);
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
    const elicitationId =
      typeof answered.body['elicitationId'] === 'string' ? answered.body['elicitationId'] : '';
    const attachmentContext = await mailElicitationAttachmentContext(sessionId, elicitationId);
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

/** Reconcile one unanswered tool action against its persisted `session_activity` row. */
async function reconcileActionToolUse(sessionId: string, use: ToolUse): Promise<Reconciled> {
  const actions = await db
    .select({ body: sessionActivity.body, approvalStatus: sessionActivity.approvalStatus })
    .from(sessionActivity)
    .where(and(eq(sessionActivity.sessionId, sessionId), eq(sessionActivity.type, 'action')));
  const action = actions.find((candidate) => candidate.body.action?.toolCall?.toolUseId === use.id);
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

/** Answer one unanswered `tool_use` from DB state, or report what it is waiting on. */
async function reconcileToolUse(sessionId: string, use: ToolUse): Promise<Reconciled> {
  if (use.name === ASK_USER_TOOL) return reconcileAskUserToolUse(sessionId, use);
  return reconcileActionToolUse(sessionId, use);
}

/** Reconcile a turn's tool calls in order, stopping at the first unresolved approval or reply. */
export async function reconcileToolUses(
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
