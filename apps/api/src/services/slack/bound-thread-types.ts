/**
 * `@docket/api` — shared types for opt-in bidirectional Slack bound threads.
 */
import type { Database, slackBoundThread, SlackBoundThreadMode } from '@docket/db';
import type { SlackClient } from '@docket/integrations';

/** Database row shape for `slack_bound_thread`. */
export type SlackBoundThreadRow = typeof slackBoundThread.$inferSelect;

/** Allowed inbound sync modes for an opt-in bound thread. */
export type BoundThreadMode = SlackBoundThreadMode;

/** Inbound Slack trigger kinds accepted by `ingestBoundThreadReply`. */
export type BoundThreadReplyTrigger = 'plain_reply' | 'reaction' | 'shortcut';

/** Input for `enableBoundThread`. */
export interface EnableBoundThreadInput {
  /** Organization owning the Task and Slack integration. */
  readonly organizationId: string;
  /** Slack integration row (`integration.id`) backing the bot grant. */
  readonly integrationId: string;
  /** Target Docket Task ID. */
  readonly taskId: string;
  /** Slack workspace identifier (`T…`). */
  readonly teamId: string;
  /** Slack channel identifier (`C…`, `G…`). */
  readonly channelId: string;
  /** Root Slack thread timestamp (`thread_ts`). */
  readonly threadTs: string;
  /** Inbound reply sync mode (defaults to `'explicit_only'`). */
  readonly mode?: BoundThreadMode;
  /** Whether the channel is a Slack Connect channel (hard-blocks outbound replies in Phases 1–3). */
  readonly isSlackConnect?: boolean;
  /** Docket actor enabling the binding, when known. */
  readonly enabledBy?: string | null;
}

/** Input for `disableBoundThread`. */
export interface DisableBoundThreadInput {
  /** Organization owning the Task. */
  readonly organizationId: string;
  /** Target Docket Task ID. */
  readonly taskId: string;
  /** Optional Slack workspace filter to disable a single binding. */
  readonly teamId?: string;
  /** Optional Slack channel filter to disable a single binding. */
  readonly channelId?: string;
  /** Optional Slack thread timestamp filter to disable a single binding. */
  readonly threadTs?: string;
}

/** Result returned by `disableBoundThread`. */
export interface DisableBoundThreadResult {
  readonly disabled: boolean;
  readonly removedCount: number;
}

interface BoundThreadUpdateCommon {
  /** Organization owning the Task. */
  readonly organizationId: string;
  /** Target Docket Task ID. */
  readonly taskId: string;
  /** Optional display key such as `DKT-142`. */
  readonly taskKey?: string | null;
  /** Optional Task title for context. */
  readonly taskTitle?: string | null;
  /** Optional canonical Docket URL for an `Open in Docket` button. */
  readonly openUrl?: string | null;
  /** Optional human or agent name performing the update. */
  readonly actorName?: string | null;
  /** Required human-approved `session_activity.id` snapshot when posting to Slack Connect. */
  readonly approvedActivityId?: string;
}

/** Outbound update emitted on a Task workflow state transition. */
export interface BoundThreadStatusTransitionUpdate extends BoundThreadUpdateCommon {
  readonly kind: 'status_transition';
  readonly fromStatus?: string | null;
  readonly toStatus: string;
}

/** Outbound update emitted when a deliverable is attached to a Task. */
export interface BoundThreadDeliverableAttachedUpdate extends BoundThreadUpdateCommon {
  readonly kind: 'deliverable_attached';
  readonly deliverableTitle: string;
  readonly deliverableUrl?: string | null;
}

/** Outbound update emitted when a Task's milestone changes. */
export interface BoundThreadMilestoneChangedUpdate extends BoundThreadUpdateCommon {
  readonly kind: 'milestone_changed';
  readonly previousMilestoneName?: string | null;
  readonly milestoneName?: string | null;
}

/** Outbound update emitted for a Task comment; internal comments omit or clear `shareToSlack`. */
export interface BoundThreadCommentUpdate extends BoundThreadUpdateCommon {
  readonly kind: 'comment';
  readonly commentId?: string | null;
  readonly body: string;
  /** Must be explicitly `true` for the comment to leave Docket. */
  readonly shareToSlack?: boolean;
}

/** Discriminated union of Task events eligible for outbound bound-thread posting. */
export type BoundThreadOutboundUpdate =
  | BoundThreadStatusTransitionUpdate
  | BoundThreadDeliverableAttachedUpdate
  | BoundThreadMilestoneChangedUpdate
  | BoundThreadCommentUpdate;

/** Dependencies injected into `publishTaskUpdateToBoundThread`. */
export interface PublishBoundThreadUpdateDeps {
  readonly slackClient: SlackClient;
  readonly database?: Database;
}

/** Result when an outbound update posted successfully to Slack. */
export interface PublishBoundThreadUpdatePublished {
  readonly published: true;
  readonly bindingId: string;
  readonly channelId: string;
  readonly threadTs: string;
  readonly messageTs: string;
  readonly text: string;
}

/** Result when an outbound update was intentionally skipped without calling Slack. */
export interface PublishBoundThreadUpdateSkipped {
  readonly published: false;
  readonly reason: 'not_bound' | 'internal_comment';
}

/** Return type for `publishTaskUpdateToBoundThread`. */
export type PublishBoundThreadUpdateResult =
  PublishBoundThreadUpdatePublished | PublishBoundThreadUpdateSkipped;

/** Input for `ingestBoundThreadReply`. */
export interface IngestBoundThreadReplyInput {
  /** Slack workspace identifier (`T…`). */
  readonly teamId: string;
  /** Slack channel identifier (`C…`, `G…`). */
  readonly channelId: string;
  /** Root thread timestamp (`thread_ts`). */
  readonly threadTs: string;
  /** Native timestamp of the reply message (`ts`), part of the idempotency key. */
  readonly messageTs: string;
  /** Raw text body of the Slack reply. */
  readonly text: string;
  /** Native Slack user ID of the speaker (`U…`, `W…`). */
  readonly authorSlackUserId: string;
  /** Speaker display name from Slack, when available. */
  readonly authorDisplayName?: string | null;
  /** Speaker avatar URL from Slack, when available. */
  readonly authorAvatarUrl?: string | null;
  /** Display channel name without leading `#`, when available. */
  readonly channelName?: string | null;
  /** Canonical Slack permalink back to the reply, when available. */
  readonly permalink?: string | null;
  /** Source timestamp when the reply was posted. */
  readonly occurredAt?: Date;
  /** How this reply entered ingestion. */
  readonly trigger: BoundThreadReplyTrigger;
  /** Optional tenant guard ensuring the matched binding belongs to this org. */
  readonly organizationId?: string;
  /** Optional Slack `bot_id` field for bot-echo suppression. */
  readonly botId?: string | null;
  /** Optional Slack event `subtype` field for bot-echo suppression. */
  readonly subtype?: string | null;
  /** Optional raw Slack Events API envelope or event payload checked via `isSlackBotEcho`. */
  readonly rawEvent?: Record<string, unknown> | null;
  /** Whether to also record a `related_discussion` Task Activity event (defaults to `true`). */
  readonly recordActivityEvent?: boolean;
}

/** Dependencies injected into `ingestBoundThreadReply`. */
export interface IngestBoundThreadReplyDeps {
  /** Installed Docket bot user ID (`U…`/`B…`) used to suppress self-echo loops. */
  readonly ownBotUserId?: string;
  readonly database?: Database;
}

/** Result when an inbound Slack reply synced to (or deduplicated against) a Task comment. */
export interface IngestBoundThreadReplySynced {
  readonly synced: true;
  readonly deduplicated: boolean;
  readonly bindingId: string;
  readonly organizationId: string;
  readonly taskId: string;
  readonly commentId: string;
  readonly messageKey: string;
  readonly wrappedText: string;
  readonly authorActorId: string | null;
  readonly externalActorId: string;
  readonly sourcePersonReferenceId: string | null;
  readonly activityEventId: string | null;
}

/** Result when an inbound Slack reply was intentionally ignored. */
export interface IngestBoundThreadReplySkipped {
  readonly synced: false;
  readonly reason: 'bot_echo' | 'not_bound' | 'explicit_only_ignored';
}

/** Return type for `ingestBoundThreadReply`. */
export type IngestBoundThreadReplyResult =
  IngestBoundThreadReplySynced | IngestBoundThreadReplySkipped;
