/**
 * `@docket/api` — posts the task card for a message just saved from the Quick Capture form.
 */
import { SlackApiError, type SlackClient } from '@docket/integrations';

import type { SlackCaller } from './app-home';
import { loadAnchorCardSnapshot, postInitialAnchorCard } from './anchor-cards';
import { evaluateAnchorCardBroadcast, resolveUserBroadcastChoice } from './broadcast-policy';
import type { QuickCaptureSubmission, SubmitQuickCaptureModalResult } from './capture';
import type { SlackRouterDeps } from './router';
import { defaultLoadCaptureOrgContext, parseSlackTsMs } from './router-context';

/** What posting the card of one saved message needs. */
export interface PostAnchorCardArgs {
  readonly caller: SlackCaller;
  readonly submission: QuickCaptureSubmission;
  readonly submitted: SubmitQuickCaptureModalResult;
  readonly client: SlackClient;
  readonly receivedAt: Date;
  readonly deps: SlackRouterDeps;
}

/**
 * Post the card for a newly saved task where the broadcast rules allow it.
 *
 * @remarks
 * A channel the bot was never invited to gets no card; the task is already saved.
 */
export async function postQuickCaptureAnchorCard(args: PostAnchorCardArgs): Promise<void> {
  const { caller, submission, submitted, client, receivedAt, deps } = args;
  if (submitted.deduplicated) return;
  const orgCtx = await (deps.loadCaptureOrgContext ?? defaultLoadCaptureOrgContext)(
    caller,
    submission.metadata.channelId,
  );
  const decision = evaluateAnchorCardBroadcast({
    isPersonalWorkspace: orgCtx.isPersonalWorkspace,
    visibility: 'public',
    destinationOrganizationId: submitted.task.organizationId,
    channelLinkedOrganizationId: orgCtx.isPersonalWorkspace ? null : caller.organizationId,
    channelBroadcastMode: orgCtx.channelBinding?.broadcastMode ?? 'contextual',
    channelIsBoundToDestination: orgCtx.channelBinding !== null,
    isThreadReply: submission.metadata.threadTs !== submission.metadata.sourceMessageTs,
    messageTimestampMs: parseSlackTsMs(submission.metadata.sourceMessageTs, receivedAt.getTime()),
    nowMs: receivedAt.getTime(),
    newerChannelMessageCount: 0,
    recentBroadcastCount: orgCtx.recentBroadcastCount,
    capturerActorId: caller.actorId,
    assigneeActorId: submitted.task.assigneeId,
    priority: submission.priority,
  });
  const broadcast = resolveUserBroadcastChoice(decision, submission.broadcastCard);
  const snapshot = await (deps.loadAnchorSnapshot ?? loadAnchorCardSnapshot)({
    organizationId: submitted.task.organizationId,
    taskId: submitted.task.id,
  });
  if (!snapshot) return;
  try {
    await (deps.postAnchorCard ?? postInitialAnchorCard)(
      {
        organizationId: submitted.task.organizationId,
        integrationId: submission.metadata.integrationId,
        teamId: submission.metadata.teamId,
        channelId: submission.metadata.channelId,
        sourceMessageTs: submission.metadata.sourceMessageTs,
        broadcast,
        snapshot,
        nowMs: receivedAt.getTime(),
      },
      { slackClient: client },
    );
  } catch (error) {
    // The task is already saved. A channel the bot was never invited to just gets no card.
    if (!(error instanceof SlackApiError && CARD_UNREACHABLE_CODES.has(error.code))) throw error;
  }
}

/** Slack error codes that mean the bot cannot post in the channel a message was captured from. */
const CARD_UNREACHABLE_CODES: ReadonlySet<string> = new Set([
  'channel_not_found',
  'is_archived',
  'not_in_channel',
]);
