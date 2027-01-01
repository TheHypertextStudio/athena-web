/**
 * `@docket/api` — Slack App Home interaction and modal submission handlers.
 *
 * @remarks
 * Verifies signed user-scoped action tokens and re-checks the acting Slack user's Docket identity
 * before delegating to canonical services (`pauseTimeRecord`, `stopTimeRecord`,
 * `approveGroupAndResumeSession`, `acceptNeedsYouReview`, `replyToNeedsYouWork`,
 * `answerElicitation`, `deferNeedsYouItem`, `delegateNeedsYouItem`, `answerContextRequest`,
 * `cancelSession`, and `markHubSinceSeen`).
 */
import { agentSession, db } from '@docket/db';
import { ActorId } from '@docket/identity-access/ids';
import type { SlackClient, SlackViewPayload } from '@docket/integrations';
import { DeferralReason } from '@docket/planning/deferral';
import { and, eq } from 'drizzle-orm';

import { approveGroupAndResumeSession } from '../../agent/loop/approval-resume';
import type { HubNeedsYouRef } from '../../contracts/hub-decisions';
import { ConflictError } from '../../error';
import { appProvenance, runWithProvenance } from '../../lib/provenance/context';
import { assertSlackFeatureAllowed } from '../../lib/slack-entitlements';
import { sanitizeSlackMrkdwn } from '../../lib/slack-untrusted';
import { cancelSession } from '../../mcp/tools-shared-session';
import { loadCallerScope } from '../../routes/hub-decisions';
import { pauseTimeRecord, stopTimeRecord } from '../../time/commands/lifecycle';
import { answerElicitation } from '../elicitation-service';
import { markHubSinceSeen } from '../hub-since';
import {
  acceptNeedsYouReview,
  answerContextRequest,
  deferNeedsYouItem,
  delegateNeedsYouItem,
  replyToNeedsYouWork,
} from '../needs-you/actions';
import { createAthenaDraftSuggestionFromCapture } from './athena-assistant';
import {
  APP_HOME_MODAL_IDS,
  publishAppHome,
  resolveSlackCaller,
  verifyAppHomeToken,
  type AppHomeTokenPayload,
  type SlackCaller,
} from './app-home';
import {
  buildContextReplyModal,
  buildDeferReasonModal,
  buildDelegateModal,
  buildQuestionModal,
  buildWorkReplyModal,
  readSelectedUserValue,
  readSelectValue,
  readTextValue,
} from './app-home-modals';

const DEFAULT_DEFER_HOURS = 2;

/** Input for {@link handleAppHomeAction}. */
export interface AppHomeActionInput {
  readonly teamId: string;
  readonly slackUserId: string;
  readonly actionId: string;
  readonly value: string;
  readonly triggerId?: string;
  readonly slackClient: SlackClient;
  readonly now?: Date;
  readonly webOrigin?: string;
}

/** Input for {@link handleAppHomeModalSubmit}. */
export interface AppHomeModalSubmitInput {
  readonly teamId: string;
  readonly slackUserId: string;
  readonly callbackId: string;
  readonly privateMetadata: string;
  readonly stateValues: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly slackClient: SlackClient;
  readonly now?: Date;
  readonly webOrigin?: string;
}

/** Outcome returned by App Home button/action handlers. */
export interface AppHomeActionResult {
  readonly ok: boolean;
  readonly message: string;
  readonly openedModal?: string;
  readonly viewPublished?: boolean;
}

/** Outcome returned by App Home modal submission handlers. */
export interface AppHomeModalSubmitResult {
  readonly ok: boolean;
  readonly message: string;
  readonly responseAction?: 'errors';
  readonly errors?: Readonly<Record<string, string>>;
  readonly viewPublished?: boolean;
}

interface ExecutedActionOutcome {
  readonly message: string;
  readonly refreshHome: boolean;
  readonly openedModal?: string;
}

/** Handle a signed Block Kit button click originating from App Home. */
export async function handleAppHomeAction(input: AppHomeActionInput): Promise<AppHomeActionResult> {
  const now = input.now ?? new Date();
  const token = verifyAppHomeToken(input.value, now.getTime());
  if (!token) {
    return { ok: false, message: 'This control expired. Reopen Docket Home to refresh.' };
  }
  const caller = await resolveSlackCaller(input.teamId, input.slackUserId);
  if (caller?.userId !== token.userId) {
    return { ok: false, message: 'Link your Slack account in Docket Settings before acting.' };
  }
  try {
    const outcome = await runWithProvenance(appProvenance('home'), () =>
      executeVerifiedAction(caller, token, input, now),
    );
    if (outcome.refreshHome) {
      await publishAppHome({
        userId: caller.userId,
        slackUserId: caller.slackUserId,
        slackClient: input.slackClient,
        options: { now },
        ...(input.webOrigin ? { webOrigin: input.webOrigin } : {}),
      });
    }
    return {
      ok: true,
      message: outcome.message,
      ...(outcome.openedModal ? { openedModal: outcome.openedModal } : {}),
      viewPublished: outcome.refreshHome,
    };
  } catch (error) {
    return { ok: false, message: safeActionErrorMessage(error) };
  }
}

/** Handle a Slack modal `view_submission` initiated from App Home. */
export async function handleAppHomeModalSubmit(
  input: AppHomeModalSubmitInput,
): Promise<AppHomeModalSubmitResult> {
  const now = input.now ?? new Date();
  const token = verifyAppHomeToken(input.privateMetadata, now.getTime());
  if (!token) {
    return { ok: false, message: 'This form expired. Reopen Docket Home and try again.' };
  }
  const caller = await resolveSlackCaller(input.teamId, input.slackUserId);
  if (caller?.userId !== token.userId) {
    return { ok: false, message: 'Link your Slack account in Docket Settings before submitting.' };
  }
  try {
    const result = await runWithProvenance(appProvenance('home'), () =>
      submitVerifiedModal(caller, token, input, now),
    );
    if (!result.ok) return result;
    await publishAppHome({
      userId: caller.userId,
      slackUserId: caller.slackUserId,
      slackClient: input.slackClient,
      options: { now },
      ...(input.webOrigin ? { webOrigin: input.webOrigin } : {}),
    });
    return { ...result, viewPublished: true };
  } catch (error) {
    return { ok: false, message: safeActionErrorMessage(error) };
  }
}

async function executeVerifiedAction(
  caller: SlackCaller,
  token: AppHomeTokenPayload,
  input: AppHomeActionInput,
  now: Date,
): Promise<ExecutedActionOutcome> {
  const modalOutcome = await openVerifiedActionModal(token, input, now);
  if (modalOutcome) return modalOutcome;
  switch (token.kind) {
    case 'timer_pause':
      await pauseTimeRecord(caller.userId, token.timeRecordId);
      return { message: 'Focus timer paused.', refreshHome: true };
    case 'timer_done':
      await stopTimeRecord(caller.userId, token.timeRecordId);
      return { message: 'Focus timer stopped.', refreshHome: true };
    case 'decision':
      return executeDecisionAction(caller, token);
    case 'review_accept':
      await acceptNeedsYouReview(caller.userId, token.claimId);
      return { message: 'Review accepted and task completed.', refreshHome: true };
    case 'defer':
      return executeDeferAction(caller, token, input, now);
    case 'ask_athena_context':
      return executeAskAthenaContextAction(caller, token, now);
    case 'session_stop':
      await stopWorkingSession(caller, token);
      return { message: 'Session stopped.', refreshHome: true };
    case 'since_seen':
      await markHubSinceSeen(caller.userId, new Date(token.through), now);
      return { message: 'Marked caught up across all clients.', refreshHome: true };
    default:
      return { message: 'Opened modal.', refreshHome: false };
  }
}

async function openVerifiedActionModal(
  token: AppHomeTokenPayload,
  input: AppHomeActionInput,
  now: Date,
): Promise<ExecutedActionOutcome | null> {
  switch (token.kind) {
    case 'work_reply':
      return openModal(
        input,
        APP_HOME_MODAL_IDS.workReply,
        buildWorkReplyModal(token, now.getTime()),
      );
    case 'question':
      return openModal(
        input,
        APP_HOME_MODAL_IDS.question,
        buildQuestionModal(token, now.getTime()),
      );
    case 'context_reply':
      return openModal(
        input,
        APP_HOME_MODAL_IDS.contextReply,
        buildContextReplyModal(token, now.getTime()),
      );
    case 'delegate':
      return openModal(
        input,
        APP_HOME_MODAL_IDS.delegate,
        buildDelegateModal(token, now.getTime()),
      );
    default:
      return null;
  }
}

async function executeAskAthenaContextAction(
  caller: SlackCaller,
  token: Extract<AppHomeTokenPayload, { kind: 'ask_athena_context' }>,
  now: Date,
): Promise<ExecutedActionOutcome> {
  await assertSlackFeatureAllowed(token.organizationId, 'athena_assistant');
  await createAthenaDraftSuggestionFromCapture({
    organizationId: token.organizationId,
    actorId: caller.actorId,
    teamId: caller.teamId,
    channelId: caller.slackUserId,
    threadTs: String(Math.floor(now.getTime() / 1000)),
    messageTs: String(Math.floor(now.getTime() / 1000)),
    messageText: `Gather context for Needs you item: ${token.title}`,
    authorSlackUserId: caller.slackUserId,
  });
  return { message: 'Asked Athena to prepare context for review in Docket.', refreshHome: true };
}

async function openModal(
  input: AppHomeActionInput,
  modalId: string,
  view: SlackViewPayload,
): Promise<ExecutedActionOutcome> {
  if (!input.triggerId) return { message: 'Missing Slack trigger.', refreshHome: false };
  await input.slackClient.viewsOpen({ triggerId: input.triggerId, view });
  return { message: 'Opened modal.', refreshHome: false, openedModal: modalId };
}

async function executeDecisionAction(
  caller: SlackCaller,
  token: Extract<AppHomeTokenPayload, { kind: 'decision' }>,
): Promise<ExecutedActionOutcome> {
  if (token.executorKind === 'registered_agent') {
    if (!token.organizationId) throw new ConflictError('This proposal is missing its workspace.');
    const scope = await loadCallerScope(caller.userId);
    if (!scope.decidingOrgIds.includes(token.organizationId)) {
      throw new ConflictError('You do not have permission to decide this proposal.');
    }
    const actorMatch = scope.callers.find((entry) => entry.organizationId === token.organizationId);
    await approveGroupAndResumeSession({
      orgId: token.organizationId,
      approverActorId: actorMatch?.id ?? null,
      sessionId: token.sessionId,
      proposalGroupId: token.proposalGroupId,
      decision: token.decision,
    });
  } else {
    await approveGroupAndResumeSession({
      orgId: token.organizationId ?? caller.organizationId,
      approverActorId: null,
      sessionId: token.sessionId,
      proposalGroupId: token.proposalGroupId,
      decision: token.decision,
    });
  }
  return {
    message: token.decision === 'approve' ? 'Proposal approved.' : 'Proposal rejected.',
    refreshHome: true,
  };
}

async function executeDeferAction(
  caller: SlackCaller,
  token: Extract<AppHomeTokenPayload, { kind: 'defer' }>,
  input: AppHomeActionInput,
  now: Date,
): Promise<ExecutedActionOutcome> {
  const ref = parseNeedsYouRef(token.itemRefJson);
  const until = computeDefaultDeferUntil(now, token.expiresAt);
  try {
    await deferNeedsYouItem(caller.userId, ref, until);
    return { message: 'Snoozed until later.', refreshHome: true };
  } catch (error) {
    if (error instanceof ConflictError && error.code === 'defer_reason_required') {
      return openModal(
        input,
        APP_HOME_MODAL_IDS.deferReason,
        buildDeferReasonModal(token, until, now.getTime()),
      );
    }
    throw error;
  }
}

async function submitVerifiedModal(
  caller: SlackCaller,
  token: AppHomeTokenPayload,
  input: AppHomeModalSubmitInput,
  now: Date,
): Promise<AppHomeModalSubmitResult> {
  switch (input.callbackId) {
    case APP_HOME_MODAL_IDS.workReply:
      return submitWorkReplyModal(caller, token, input.stateValues);
    case APP_HOME_MODAL_IDS.question:
      return submitQuestionModal(caller, token, input.stateValues, now);
    case APP_HOME_MODAL_IDS.deferReason:
      return submitDeferReasonModal(caller, token, input.stateValues);
    case APP_HOME_MODAL_IDS.delegate:
      return submitDelegateModal(caller, token, input);
    case APP_HOME_MODAL_IDS.contextReply:
      return submitContextReplyModal(caller, token, input.stateValues);
    default:
      return { ok: false, message: 'Unknown form submission.' };
  }
}

async function submitWorkReplyModal(
  caller: SlackCaller,
  token: AppHomeTokenPayload,
  stateValues: AppHomeModalSubmitInput['stateValues'],
): Promise<AppHomeModalSubmitResult> {
  if (token.kind !== 'work_reply') return { ok: false, message: 'Form metadata mismatch.' };
  const answer = readTextValue(stateValues, 'reply_block', 'reply_input');
  if (!answer) {
    return modalFieldError('reply_block', 'Enter a reply before submitting.');
  }
  await replyToNeedsYouWork({ userId: caller.userId, claimId: token.claimId, answer });
  return { ok: true, message: 'Reply saved and task returned to the agent queue.' };
}

async function submitQuestionModal(
  caller: SlackCaller,
  token: AppHomeTokenPayload,
  stateValues: AppHomeModalSubmitInput['stateValues'],
  now: Date,
): Promise<AppHomeModalSubmitResult> {
  if (token.kind !== 'question') return { ok: false, message: 'Form metadata mismatch.' };
  const raw = readTextValue(stateValues, 'answer_block', 'answer_input');
  if (!raw) return modalFieldError('answer_block', 'Enter an answer before submitting.');
  const outcome = await answerElicitation({
    elicitationId: token.elicitationId,
    userId: caller.userId,
    value: coerceQuestionAnswer(token.specKind, raw),
    now,
  });
  if (!outcome.ok) {
    return modalFieldError('answer_block', 'Check the answer format and try again.');
  }
  return { ok: true, message: 'Question answered.' };
}

async function submitDeferReasonModal(
  caller: SlackCaller,
  token: AppHomeTokenPayload,
  stateValues: AppHomeModalSubmitInput['stateValues'],
): Promise<AppHomeModalSubmitResult> {
  if (token.kind !== 'defer') return { ok: false, message: 'Form metadata mismatch.' };
  const kind = readSelectValue(stateValues, 'reason_kind_block', 'reason_kind_input');
  const note = readTextValue(stateValues, 'reason_note_block', 'reason_note_input');
  const parsedReason = DeferralReason.safeParse(
    kind === 'other' ? { kind, note: note ?? '' } : { kind, ...(note ? { note } : {}) },
  );
  if (!parsedReason.success) {
    return modalFieldError(
      'reason_note_block',
      'Pick a reason and add a note when choosing Other.',
    );
  }
  const ref = parseNeedsYouRef(token.itemRefJson);
  const until = token.expiresAt
    ? new Date(token.expiresAt)
    : computeDefaultDeferUntil(new Date(), null);
  await deferNeedsYouItem(caller.userId, ref, until, { reason: parsedReason.data });
  return { ok: true, message: 'Snoozed until later. Your reason is private.' };
}

async function submitDelegateModal(
  caller: SlackCaller,
  token: AppHomeTokenPayload,
  input: AppHomeModalSubmitInput,
): Promise<AppHomeModalSubmitResult> {
  if (token.kind !== 'delegate') return { ok: false, message: 'Form metadata mismatch.' };
  const teammateSlackId = readSelectedUserValue(
    input.stateValues,
    'teammate_block',
    'teammate_input',
  );
  if (!teammateSlackId) return modalFieldError('teammate_block', 'Select a teammate.');
  const teammate = await resolveSlackCaller(input.teamId, teammateSlackId);
  if (teammate?.organizationId !== token.organizationId) {
    return modalFieldError('teammate_block', 'Pick a teammate who is linked in this workspace.');
  }
  const note = readTextValue(input.stateValues, 'note_block', 'note_input') ?? undefined;
  const ref = parseNeedsYouRef(token.itemRefJson);
  if (ref.kind === 'context_request') {
    return { ok: false, message: 'Context requests cannot be delegated again.' };
  }
  await delegateNeedsYouItem(caller.userId, {
    item: ref,
    to: { kind: 'member', actorId: ActorId.parse(teammate.actorId) },
    ...(note ? { note } : {}),
  });
  const noteLine = note ? `\n>${sanitizeSlackMrkdwn(note)}` : '';
  await input.slackClient.chatPostMessage({
    channel: teammateSlackId,
    text: `Context requested: ${token.title}. Answering shares context only and does not transfer approval authority.`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Context request · ${sanitizeSlackMrkdwn(token.title)}*\nA teammate asked for context before deciding.${noteLine}\n_Answering shares context only and does not transfer approval authority._`,
        },
      },
    ],
  });
  return { ok: true, message: 'Context request sent without transferring approval authority.' };
}

async function submitContextReplyModal(
  caller: SlackCaller,
  token: AppHomeTokenPayload,
  stateValues: AppHomeModalSubmitInput['stateValues'],
): Promise<AppHomeModalSubmitResult> {
  if (token.kind !== 'context_reply') return { ok: false, message: 'Form metadata mismatch.' };
  const summary = readTextValue(stateValues, 'context_block', 'context_input');
  if (!summary)
    return modalFieldError('context_block', 'Enter a context summary before submitting.');
  await answerContextRequest(caller.userId, token.requestId, summary);
  return { ok: true, message: 'Context sent.' };
}

async function stopWorkingSession(
  caller: SlackCaller,
  token: Extract<AppHomeTokenPayload, { kind: 'session_stop' }>,
): Promise<void> {
  if (token.executorKind === 'registered_agent') {
    if (!token.organizationId) throw new ConflictError('Session is missing its workspace.');
    await cancelSession(token.organizationId, token.sessionId);
    return;
  }
  const [updated] = await db
    .update(agentSession)
    .set({ status: 'canceled', endedAt: new Date() })
    .where(
      and(
        eq(agentSession.id, token.sessionId),
        eq(agentSession.executorKind, 'athena'),
        eq(agentSession.ownerUserId, caller.userId),
      ),
    )
    .returning({ id: agentSession.id });
  if (!updated) throw new ConflictError('Session is no longer running.');
}

function modalFieldError(blockId: string, message: string): AppHomeModalSubmitResult {
  return { ok: false, message, responseAction: 'errors', errors: { [blockId]: message } };
}

function parseNeedsYouRef(itemRefJson: string): HubNeedsYouRef {
  return JSON.parse(itemRefJson) as HubNeedsYouRef;
}

function computeDefaultDeferUntil(now: Date, expiresAt: string | null): Date {
  const defaultUntil = new Date(now.getTime() + DEFAULT_DEFER_HOURS * 60 * 60_000);
  if (!expiresAt) return defaultUntil;
  const deadline = new Date(expiresAt);
  if (deadline <= defaultUntil) {
    const half = now.getTime() + Math.floor((deadline.getTime() - now.getTime()) / 2);
    return new Date(Math.max(now.getTime() + 60_000, half));
  }
  return defaultUntil;
}

function coerceQuestionAnswer(specKind: string, raw: string): unknown {
  if (specKind === 'confirm') {
    const lowered = raw.trim().toLowerCase();
    return lowered === 'yes' || lowered === 'true' || lowered === 'confirm';
  }
  if (specKind === 'number') return Number(raw.trim());
  return raw;
}

function safeActionErrorMessage(error: unknown): string {
  if (error instanceof ConflictError) return error.message;
  return 'Could not complete that action. Open Docket to finish it.';
}
