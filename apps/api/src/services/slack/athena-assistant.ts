/**
 * `@docket/api` — Phase 4 Athena-in-Slack assistant, streaming, Huddle synthesis, and
 * snapshot-approval-gated Slack Connect outbound workflows.
 */
import { agentSession, db, genId, sessionActivity, type Database } from '@docket/db';
import {
  SlackApiError,
  type SlackAssistantSuggestedPrompt,
  type SlackBlock,
  type SlackClient,
} from '@docket/integrations';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { CapabilityError } from '../../error';
import { ensureDefaultAgent } from '../../lib/default-agent';
import { assertSlackFeatureAllowed } from '../../lib/slack-entitlements';
import {
  computeSlackOutboundSnapshotHash,
  sanitizeSlackMrkdwn,
  stripSlackControlTokens,
  verifySlackOutboundApprovalSnapshot,
  wrapUntrustedSlackContent,
  type SlackOutboundSnapshotInput,
} from '../../lib/slack-untrusted';
import {
  MAX_METADATA_TEXT_CHARS,
  QUICK_CAPTURE_ACTION_IDS,
  type QuickCaptureSourceMessage,
} from './capture-types';

const STREAM_FALLBACK_CODES: ReadonlySet<string> = new Set([
  'unknown_method',
  'method_not_found',
  'method_deprecated',
  'not_allowed_token_type',
  'missing_scope',
]);

const outboundSnapshotSchema = z.object({
  organizationId: z.string(),
  channelId: z.string(),
  threadTs: z.string(),
  text: z.string(),
  targetKind: z.enum(['slack_connect_reply', 'huddle_followup']),
  snapshotHash: z.string(),
  approvalOrigin: z.enum(['docket_app', 'slack_untrusted']).default('docket_app'),
  approvedByActorId: z.string().nullable().default(null),
});

/** Stored approval snapshot metadata placed on `session_activity.body.slackOutboundSnapshot`. */
export interface SlackOutboundProposalSnapshot {
  readonly organizationId: string;
  readonly channelId: string;
  readonly threadTs: string;
  readonly text: string;
  readonly targetKind: 'slack_connect_reply' | 'huddle_followup';
  readonly snapshotHash: string;
  readonly approvalOrigin: 'docket_app' | 'slack_untrusted';
  readonly approvedByActorId: string | null;
}

/** Input for {@link handleAssistantThreadStarted}. */
export interface AssistantThreadStartedInput {
  readonly organizationId: string;
  readonly channelId: string;
  readonly threadTs: string;
  readonly contextChannelName?: string | null;
  readonly slackClient: SlackClient;
  readonly database?: Database;
}

/** Input for {@link handleAssistantThreadContextChanged}. */
export interface AssistantThreadContextChangedInput {
  readonly organizationId: string;
  readonly channelId: string;
  readonly threadTs: string;
  readonly contextChannelName?: string | null;
  readonly slackClient: SlackClient;
  readonly database?: Database;
}

/** Input for {@link streamAthenaReplyToSlack}. */
export interface StreamAthenaReplyInput {
  readonly organizationId: string;
  readonly channelId: string;
  readonly threadTs: string;
  readonly chunks: readonly string[];
  readonly fallbackText?: string;
  readonly blocks?: readonly SlackBlock[];
  readonly slackClient: SlackClient;
  readonly database?: Database;
}

/** Result returned by {@link streamAthenaReplyToSlack}. */
export interface StreamAthenaReplyResult {
  readonly mode: 'stream' | 'fallback_post';
  readonly channel: string;
  readonly ts: string;
}

/** Input for {@link createAthenaDraftSuggestionFromCapture}. */
export interface CreateAthenaDraftInput {
  readonly organizationId: string;
  readonly actorId: string;
  readonly teamId: string;
  readonly channelId: string;
  readonly channelName?: string;
  readonly threadTs: string;
  readonly messageTs: string;
  readonly messageText: string;
  readonly authorSlackUserId?: string | null;
  readonly database?: Database;
}

/** Input for {@link synthesizeHuddleFollowUps}. */
export interface SynthesizeHuddleInput {
  readonly organizationId: string;
  readonly actorId: string;
  readonly teamId: string;
  readonly channelId: string;
  readonly threadTs: string;
  readonly messageTs: string;
  readonly summary: string;
  readonly authorSlackUserId?: string | null;
  readonly database?: Database;
}

/** Input for {@link proposeSlackConnectOutboundReply}. */
export interface ProposeSlackConnectReplyInput {
  readonly organizationId: string;
  readonly actorId: string;
  readonly channelId: string;
  readonly threadTs: string;
  readonly text: string;
  readonly taskId?: string | null;
  readonly database?: Database;
}

/** Result returned when creating a pending Athena draft, Huddle proposal, or Slack Connect draft. */
export interface AthenaProposalResult {
  readonly sessionId: string;
  readonly proposalId: string;
  readonly proposalGroupId: string;
  readonly status: 'proposed';
  readonly snapshotHash?: string;
}

/** Input for {@link assertApprovedSlackConnectOutbound}. */
export interface AssertApprovedOutboundInput {
  readonly organizationId: string;
  readonly channelId: string;
  readonly threadTs: string;
  readonly text: string;
  readonly approvedActivityId: string | null | undefined;
  readonly database?: Database;
}

/** Build the Quick Capture `Draft with Athena` button action block for paid orgs. */
export function buildAthenaDraftSlot(source: QuickCaptureSourceMessage): readonly SlackBlock[] {
  const value = JSON.stringify({
    organizationId: source.organizationId,
    teamId: source.teamId,
    channelId: source.channelId,
    channelName: source.channelName.replace(/^#/, ''),
    threadTs: source.threadTs,
    messageTs: source.sourceMessageTs,
    messageText: stripSlackControlTokens(source.messageText).slice(0, MAX_METADATA_TEXT_CHARS),
    authorSlackUserId: source.authorSlackUserId ?? null,
  });
  return [
    {
      type: 'actions',
      block_id: QUICK_CAPTURE_ACTION_IDS.draftWithAthenaBlock,
      elements: [
        {
          type: 'button',
          action_id: QUICK_CAPTURE_ACTION_IDS.draftWithAthenaAction,
          text: { type: 'plain_text', text: 'Draft with Athena', emoji: false },
          value,
        },
      ],
    },
  ];
}

/** Build context-aware suggested prompts for Slack's assistant split-pane. */
export function buildAssistantSuggestedPrompts(
  channelName?: string | null,
): readonly SlackAssistantSuggestedPrompt[] {
  const clean = channelName ? sanitizeSlackMrkdwn(channelName.replace(/^#/, '')) : null;
  if (clean) {
    return [
      {
        title: `Summarize #${clean}`,
        message: `Summarize open commitments in #${clean} without creating tasks.`,
      },
      {
        title: 'Draft follow-up',
        message: `Draft a pending task suggestion from this #${clean} thread for review.`,
      },
      {
        title: 'Check Today',
        message: 'Show my current Today priorities and any overdue Needs you items.',
      },
    ];
  }
  return [
    {
      title: 'What needs me?',
      message: 'List my highest-urgency Needs you items from Docket.',
    },
    {
      title: 'Draft a task',
      message: 'Draft a pending task suggestion from my notes for review in Docket.',
    },
    {
      title: 'Check Today',
      message: 'Show my accepted Today plan and remaining focus blocks.',
    },
  ];
}

/** Initialize the Slack assistant split-pane thread title and dynamic prompts. */
export async function handleAssistantThreadStarted(
  input: AssistantThreadStartedInput,
): Promise<void> {
  await assertSlackFeatureAllowed(input.organizationId, 'athena_assistant', input.database);
  await input.slackClient.assistantThreadsSetTitle({
    channelId: input.channelId,
    threadTs: input.threadTs,
    title: 'Athena · Docket',
  });
  await input.slackClient.assistantThreadsSetSuggestedPrompts({
    channelId: input.channelId,
    threadTs: input.threadTs,
    title: 'Suggested next steps',
    prompts: buildAssistantSuggestedPrompts(input.contextChannelName),
  });
}

/** Refresh Slack assistant suggested prompts when the user changes channel context. */
export async function handleAssistantThreadContextChanged(
  input: AssistantThreadContextChangedInput,
): Promise<void> {
  await assertSlackFeatureAllowed(input.organizationId, 'athena_assistant', input.database);
  await input.slackClient.assistantThreadsSetSuggestedPrompts({
    channelId: input.channelId,
    threadTs: input.threadTs,
    title: 'Context updated',
    prompts: buildAssistantSuggestedPrompts(input.contextChannelName),
  });
}

/**
 * Stream Athena output to a Slack thread using `chat.startStream`/`appendStream`/`stopStream`,
 * falling back to `chat.postMessage` when the workspace lacks streaming method support.
 */
export async function streamAthenaReplyToSlack(
  input: StreamAthenaReplyInput,
): Promise<StreamAthenaReplyResult> {
  await assertSlackFeatureAllowed(input.organizationId, 'athena_assistant', input.database);
  const nonEmpty = input.chunks.filter((chunk) => chunk.length > 0);
  const joined = nonEmpty.join('');
  const combined =
    joined.length > 0 ? joined : (input.fallbackText ?? 'Athena finished processing.');
  try {
    const started = await input.slackClient.chatStartStream({
      channel: input.channelId,
      threadTs: input.threadTs,
      markdownText: nonEmpty[0] ?? combined,
    });
    for (const chunk of nonEmpty.slice(1)) {
      await input.slackClient.chatAppendStream({
        channel: started.channel,
        ts: started.ts,
        markdownText: chunk,
      });
    }
    await input.slackClient.chatStopStream({
      channel: started.channel,
      ts: started.ts,
      ...(input.blocks ? { blocks: input.blocks } : {}),
    });
    return { mode: 'stream', channel: started.channel, ts: started.ts };
  } catch (error) {
    if (!(error instanceof SlackApiError) || !STREAM_FALLBACK_CODES.has(error.code)) {
      throw error;
    }
    const posted = await input.slackClient.chatPostMessage({
      channel: input.channelId,
      threadTs: input.threadTs,
      text: combined,
      ...(input.blocks ? { blocks: input.blocks } : {}),
      unfurlLinks: false,
      unfurlMedia: false,
    });
    return { mode: 'fallback_post', channel: posted.channel, ts: posted.ts };
  }
}

/**
 * Create a pending Athena draft Suggestion from a Quick Capture message.
 * Wraps Slack text as untrusted provenance and never auto-creates a Task.
 */
export async function createAthenaDraftSuggestionFromCapture(
  input: CreateAthenaDraftInput,
): Promise<AthenaProposalResult> {
  await assertSlackFeatureAllowed(input.organizationId, 'athena_assistant', input.database);
  const wrapped = wrapUntrustedSlackContent(input.messageText, {
    teamId: input.teamId,
    channelId: input.channelId,
    threadTs: input.threadTs,
    messageTs: input.messageTs,
    ...(input.channelName ? { channelName: input.channelName } : {}),
    ...(input.authorSlackUserId ? { authorId: input.authorSlackUserId } : {}),
  });
  return createProposedSlackSession({
    organizationId: input.organizationId,
    actorId: input.actorId,
    externalRunRef: `slack-draft:${input.teamId}:${input.channelId}:${input.messageTs}`,
    promptText: wrapped,
    proposalKind: 'slack_draft_suggestion',
    proposalSummary: 'Draft task suggestion from Slack thread',
    ...(input.database ? { database: input.database } : {}),
  });
}

/**
 * Synthesize Huddle notes into a pending approval-gated Athena Suggestion session.
 * Never executes mutations or sends external messages automatically.
 */
export async function synthesizeHuddleFollowUps(
  input: SynthesizeHuddleInput,
): Promise<AthenaProposalResult> {
  await assertSlackFeatureAllowed(input.organizationId, 'huddle_synthesis', input.database);
  const wrapped = wrapUntrustedSlackContent(input.summary, {
    teamId: input.teamId,
    channelId: input.channelId,
    threadTs: input.threadTs,
    messageTs: input.messageTs,
    ...(input.authorSlackUserId ? { authorId: input.authorSlackUserId } : {}),
  });
  return createProposedSlackSession({
    organizationId: input.organizationId,
    actorId: input.actorId,
    externalRunRef: `slack-huddle:${input.teamId}:${input.channelId}:${input.messageTs}`,
    promptText: wrapped,
    proposalKind: 'slack_huddle_followup',
    proposalSummary: 'Review Huddle follow-up suggestions',
    ...(input.database ? { database: input.database } : {}),
  });
}

/**
 * Create an immutable approval-gated proposal for an outbound Slack Connect reply.
 * Requires a human in signed-in Docket to approve the exact snapshot hash before sending.
 */
export async function proposeSlackConnectOutboundReply(
  input: ProposeSlackConnectReplyInput,
): Promise<AthenaProposalResult> {
  await assertSlackFeatureAllowed(input.organizationId, 'slack_connect_reply', input.database);
  const cleanedText = stripSlackControlTokens(input.text).trim();
  const snapshotInput: SlackOutboundSnapshotInput = {
    organizationId: input.organizationId,
    channelId: input.channelId,
    threadTs: input.threadTs,
    text: cleanedText,
    targetKind: 'slack_connect_reply',
  };
  const snapshotHash = computeSlackOutboundSnapshotHash(snapshotInput);
  const snapshot: SlackOutboundProposalSnapshot = {
    ...snapshotInput,
    snapshotHash,
    approvalOrigin: 'docket_app',
    approvedByActorId: null,
  };
  const created = await createProposedSlackSession({
    organizationId: input.organizationId,
    actorId: input.actorId,
    externalRunRef: `slack-connect-proposal:${input.organizationId}:${input.channelId}:${input.threadTs}:${snapshotHash.slice(0, 16)}`,
    taskId: input.taskId ?? null,
    promptText: cleanedText,
    proposalKind: 'slack_connect_reply',
    proposalSummary: 'Send reply to Slack Connect thread',
    extraBody: { slackOutboundSnapshot: snapshot },
    ...(input.database ? { database: input.database } : {}),
  });
  return { ...created, snapshotHash };
}

/**
 * Enforce that a Slack Connect outbound message carries a human-approved, untampered snapshot.
 *
 * @throws {CapabilityError} When `approvedActivityId` is missing, unapproved, originated in Slack, or mismatches the exact message.
 */
export async function assertApprovedSlackConnectOutbound(
  input: AssertApprovedOutboundInput,
): Promise<void> {
  const database = input.database ?? db;
  if (!input.approvedActivityId) {
    throw new CapabilityError(
      'Slack Connect replies require an approved draft snapshot from Docket before sending.',
    );
  }
  const [activity] = await database
    .select({
      organizationId: sessionActivity.organizationId,
      approvalStatus: sessionActivity.approvalStatus,
      body: sessionActivity.body,
    })
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.id, input.approvedActivityId),
        eq(sessionActivity.organizationId, input.organizationId),
      ),
    )
    .limit(1);
  if (!activity) {
    throw new CapabilityError('Approved Slack Connect draft snapshot was not found.');
  }
  const parsed = outboundSnapshotSchema.safeParse(activity.body['slackOutboundSnapshot']);
  verifySlackOutboundApprovalSnapshot(
    {
      organizationId: input.organizationId,
      channelId: input.channelId,
      threadTs: input.threadTs,
      text: input.text,
      targetKind: 'slack_connect_reply',
    },
    parsed.success
      ? {
          approvalStatus: activity.approvalStatus,
          approvedByActorId: parsed.data.approvedByActorId,
          approvalOrigin: parsed.data.approvalOrigin,
          snapshotHash: parsed.data.snapshotHash,
        }
      : null,
  );
}

interface CreateProposedSlackSessionInput {
  readonly organizationId: string;
  readonly actorId: string;
  readonly externalRunRef: string;
  readonly taskId?: string | null;
  readonly promptText: string;
  readonly proposalKind: string;
  readonly proposalSummary: string;
  readonly extraBody?: Readonly<Record<string, unknown>>;
  readonly database?: Database;
}

type DbTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

async function findExistingProposal(
  tx: DbTransaction,
  externalRunRef: string,
  fallbackGroupId: string,
): Promise<{ sessionId: string; result: AthenaProposalResult | null }> {
  const [existing] = await tx
    .select({ id: agentSession.id })
    .from(agentSession)
    .where(eq(agentSession.externalRunRef, externalRunRef))
    .limit(1);
  if (!existing) return { sessionId: '', result: null };
  const [proposal] = await tx
    .select({ id: sessionActivity.id, proposalGroupId: sessionActivity.proposalGroupId })
    .from(sessionActivity)
    .where(and(eq(sessionActivity.sessionId, existing.id), eq(sessionActivity.type, 'action')))
    .limit(1);
  if (!proposal) return { sessionId: existing.id, result: null };
  return {
    sessionId: existing.id,
    result: {
      sessionId: existing.id,
      proposalId: proposal.id,
      proposalGroupId: proposal.proposalGroupId ?? fallbackGroupId,
      status: 'proposed',
    },
  };
}

async function insertProposedActivities(
  tx: DbTransaction,
  sessionId: string,
  proposalGroupId: string,
  input: CreateProposedSlackSessionInput,
): Promise<AthenaProposalResult> {
  await tx.insert(sessionActivity).values({
    sessionId,
    organizationId: input.organizationId,
    type: 'response',
    body: {
      text: input.promptText,
      author: 'user',
      provenance: 'external_agent',
      origin: input.externalRunRef,
    },
  });
  const [activity] = await tx
    .insert(sessionActivity)
    .values({
      sessionId,
      organizationId: input.organizationId,
      type: 'action',
      approvalStatus: 'proposed',
      proposalGroupId,
      body: {
        text: input.proposalSummary,
        provenance: 'external_agent',
        origin: input.externalRunRef,
        action: {
          kind: input.proposalKind,
          mode: 'suggestion',
          summary: input.proposalSummary,
        },
        ...(input.extraBody ?? {}),
      },
    })
    .returning({ id: sessionActivity.id });
  if (!activity) throw new Error('Failed to create Athena Slack proposal activity.');
  return { sessionId, proposalId: activity.id, proposalGroupId, status: 'proposed' };
}

async function createProposedSlackSession(
  input: CreateProposedSlackSessionInput,
): Promise<AthenaProposalResult> {
  const database = input.database ?? db;
  const defaultAgent = await ensureDefaultAgent(input.organizationId, input.actorId);
  const proposalGroupId = genId();
  return database.transaction(async (tx) => {
    const found = await findExistingProposal(tx, input.externalRunRef, proposalGroupId);
    if (found.result) return found.result;
    let sessionId = found.sessionId;
    if (!sessionId) {
      const [session] = await tx
        .insert(agentSession)
        .values({
          organizationId: input.organizationId,
          executorKind: 'registered_agent',
          agentId: defaultAgent.id,
          taskId: input.taskId ?? null,
          trigger: 'delegation',
          status: 'awaiting_approval',
          initiatorId: input.actorId,
          externalRunRef: input.externalRunRef,
        })
        .returning({ id: agentSession.id });
      if (!session) throw new Error('Failed to create Athena Slack proposal session.');
      sessionId = session.id;
    }
    return insertProposedActivities(tx, sessionId, proposalGroupId, input);
  });
}
