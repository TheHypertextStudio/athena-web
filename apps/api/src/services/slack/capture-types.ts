/**
 * `@docket/api` — shared types, constants, Zod schemas, and emoji matching for Slack Quick Capture.
 */
import type { Database, attachment, task } from '@docket/db';
import type { SlackClient, SlackViewPayload } from '@docket/integrations';
import type { VocabularySkin } from '@docket/work/vocabulary';
import { z } from 'zod';

/** Slack `callback_id` for the Quick Capture Message Shortcut. */
export const QUICK_CAPTURE_SHORTCUT_CALLBACK_ID = 'docket_quick_capture';

/** Slack `callback_id` for the submitted Quick Capture modal view. */
export const QUICK_CAPTURE_CALLBACK_ID = 'docket_quick_capture_modal';

/** Stable Block Kit block and action identifiers for Quick Capture modal fields. */
export const QUICK_CAPTURE_ACTION_IDS = {
  titleBlock: 'qc_title',
  titleAction: 'title_input',
  workspaceBlock: 'qc_workspace',
  workspaceAction: 'workspace_select',
  teamBlock: 'qc_team',
  teamAction: 'team_select',
  parentBlock: 'qc_parent',
  parentAction: 'parent_select',
  assigneeBlock: 'qc_assignee',
  assigneeAction: 'assignee_select',
  priorityBlock: 'qc_priority',
  priorityAction: 'priority_select',
  dueDateBlock: 'qc_due_date',
  dueDateAction: 'due_date_picker',
  addToTodayBlock: 'qc_add_to_today',
  addToTodayAction: 'add_to_today_toggle',
  broadcastBlock: 'qc_broadcast',
  broadcastAction: 'broadcast_checkbox',
  draftWithAthenaBlock: 'qc_athena_draft',
  draftWithAthenaAction: 'docket_qc_draft_with_athena',
} as const;

/** Secondary `Draft with Athena` action slot contract rendered beside `Create` for paid orgs. */
export interface ReservedSecondaryActionSlot {
  readonly slotId: 'athena_draft';
  readonly label: 'Draft with Athena';
  readonly enabled: boolean;
  readonly targetPhase: 'phase_4';
}

/**
 * Active Phase 4 contract for the `Draft with Athena` button beside `Create`.
 */
export const RESERVED_ATHENA_DRAFT_SLOT: ReservedSecondaryActionSlot = {
  slotId: 'athena_draft',
  label: 'Draft with Athena',
  enabled: true,
  targetPhase: 'phase_4',
};

/** Maximum length for stored `slack_thread` attachment snippets. */
export const MAX_SNIPPET_CHARS = 280;
/** Maximum length of raw Slack message text persisted in modal `private_metadata`. */
export const MAX_METADATA_TEXT_CHARS = 1200;
/** Maximum length of a reply posted from the Docket thread drawer. */
export const MAX_REPLY_CHARS = 4000;

/** Allowed task priority levels offered in the Quick Capture modal. */
export type CapturePriority = 'none' | 'low' | 'medium' | 'high' | 'urgent';

/** Valid priority values accepted from Quick Capture modal submissions. */
export const VALID_CAPTURE_PRIORITIES: ReadonlySet<string> = new Set<CapturePriority>([
  'none',
  'low',
  'medium',
  'high',
  'urgent',
]);

/** Configured reaction capture emojis for an organization and optional user override. */
export interface CaptureEmojiConfig {
  /** Org-level configured emoji names (standard or custom, with or without colons). */
  readonly orgEmojis?: readonly string[];
  /** User-level override emoji names; when non-empty, supersedes `orgEmojis`. */
  readonly userEmojis?: readonly string[];
}

/** Selectable option rendered inside a Block Kit `static_select`. */
export interface CaptureSelectOption {
  readonly id: string;
  readonly label: string;
}

/** Selectable parent work object (Project, Initiative, or Program) in Quick Capture. */
export interface CaptureParentOption {
  readonly kind: 'project' | 'program' | 'initiative';
  readonly id: string;
  readonly label: string;
}

/** Contextual Anchor Card broadcast checkbox state passed in from `broadcast-policy.ts`. */
export interface QuickCaptureBroadcastSlot {
  /** Channel display name without leading `#`. */
  readonly channelName: string;
  /** Whether the checkbox starts checked when not disabled. */
  readonly preselected: boolean;
  /** When `true`, hard privacy rules block broadcasting and disable the control. */
  readonly disabled: boolean;
  /** One short application-owned reason line shown beneath the control. */
  readonly reason: string;
}

/** Channel binding defaults applied when opening Quick Capture in a bound channel. */
export interface QuickCaptureChannelDefaults {
  readonly targetKind: 'project' | 'initiative' | 'program' | 'team';
  readonly targetId: string;
  readonly channelName: string;
  readonly broadcastMode: 'contextual' | 'always_broadcast' | 'always_thread';
}

/** Source Slack message metadata carried into the modal and `slack_thread` attachment. */
export interface QuickCaptureSourceMessage {
  readonly integrationId: string;
  readonly organizationId: string;
  readonly organizationName: string;
  readonly teamId: string;
  readonly channelId: string;
  readonly channelName: string;
  readonly sourceMessageTs: string;
  readonly threadTs: string;
  readonly messageText: string;
  readonly permalink?: string | null;
  readonly authorSlackUserId?: string | null;
  readonly authorDisplayName?: string | null;
  readonly replyCount?: number;
  readonly isSlackConnect?: boolean;
}

/** Input to `buildQuickCaptureModalView`. */
export interface QuickCaptureModalInput {
  readonly source: QuickCaptureSourceMessage;
  readonly vocabulary?: VocabularySkin | null;
  readonly channelBinding?: QuickCaptureChannelDefaults | null;
  readonly workspaces: readonly CaptureSelectOption[];
  readonly teams: readonly CaptureSelectOption[];
  readonly parents?: readonly CaptureParentOption[];
  readonly assignees?: readonly CaptureSelectOption[];
  readonly defaultWorkspaceId?: string;
  readonly defaultTeamId?: string;
  readonly defaultParentValue?: string;
  readonly defaultAssigneeId?: string;
  readonly defaultPriority?: CapturePriority;
  readonly defaultDueDate?: string;
  readonly broadcastSlot: QuickCaptureBroadcastSlot;
  /** When `true`, renders the Phase 4 `Draft with Athena` action button for paid orgs. */
  readonly athenaDraftEnabled?: boolean;
}

/** Metadata stored inside Slack's modal `private_metadata` JSON string. */
export interface QuickCapturePrivateMetadata {
  readonly integrationId: string;
  readonly organizationId: string;
  readonly teamId: string;
  readonly channelId: string;
  readonly channelName: string;
  readonly sourceMessageTs: string;
  readonly threadTs: string;
  readonly permalink: string | null;
  readonly authorSlackUserId: string | null;
  readonly authorDisplayName: string | null;
  readonly sourceMessageText: string;
  readonly replyCount: number;
  readonly isSlackConnect: boolean;
  readonly broadcastDisabled: boolean;
  readonly broadcastReason: string;
  readonly idempotencyKey: string;
}

/** Context passed to an optional broadcast-policy resolver callback. */
export interface QuickCaptureBroadcastResolveContext {
  readonly source: QuickCaptureSourceMessage;
  readonly channelBinding: QuickCaptureChannelDefaults | null;
}

/** Trigger payload for opening the Quick Capture modal. */
export interface OpenQuickCaptureModalInput {
  readonly triggerKind: 'message_shortcut' | 'reaction_added';
  readonly triggerId: string;
  /** Reaction emoji name from Slack (`reaction_added.reaction`), required for reaction triggers. */
  readonly reactionName?: string;
  readonly emojiConfig?: CaptureEmojiConfig;
  readonly source: QuickCaptureSourceMessage;
  readonly slackClient: SlackClient;
  readonly vocabulary?: VocabularySkin | null;
  readonly channelBinding?: QuickCaptureChannelDefaults | null;
  readonly workspaces: readonly CaptureSelectOption[];
  readonly teams: readonly CaptureSelectOption[];
  readonly parents?: readonly CaptureParentOption[];
  readonly assignees?: readonly CaptureSelectOption[];
  readonly defaultAssigneeId?: string;
  readonly broadcastSlot?: QuickCaptureBroadcastSlot;
  readonly resolveBroadcastSlot?: (
    context: QuickCaptureBroadcastResolveContext,
  ) => Promise<QuickCaptureBroadcastSlot> | QuickCaptureBroadcastSlot;
  readonly database?: Database;
}

/** Result returned by `openQuickCaptureModal`. */
export interface OpenQuickCaptureModalResult {
  readonly opened: boolean;
  readonly reason?: 'emoji_not_configured';
  readonly viewId?: string;
  readonly view?: SlackViewPayload;
  readonly channelBinding?: QuickCaptureChannelDefaults | null;
}

/** Parsed fields from a Quick Capture modal submission. */
export interface QuickCaptureSubmission {
  readonly title: string;
  readonly workspaceId: string;
  readonly teamId?: string | null;
  readonly parentKind?: 'project' | 'program' | 'initiative' | null;
  readonly parentId?: string | null;
  readonly assigneeId?: string | null;
  readonly priority: CapturePriority;
  readonly dueDate?: string | null;
  readonly addToToday: boolean;
  readonly broadcastCard: boolean;
  readonly metadata: QuickCapturePrivateMetadata;
}

/** Input to `submitQuickCaptureModal`. */
export interface SubmitQuickCaptureModalInput {
  readonly submission: QuickCaptureSubmission;
  /** Acting Docket actor id committing the Task and attachment. */
  readonly actorId: string;
  /** Acting Docket user id (used for `daily_plan_item` lookup). */
  readonly userId: string;
  /** Optional override for today's ISO date (`YYYY-MM-DD`). */
  readonly todayDate?: string;
  /** Optional database or transaction override (defaults to pooled `db`). */
  readonly database?: Database;
}

/** Capture metadata returned so the coordinator can wire `anchor-cards.ts`. */
export interface QuickCaptureAnchorMetadata {
  readonly integrationId: string;
  readonly organizationId: string;
  readonly teamId: string;
  readonly channelId: string;
  readonly channelName: string;
  readonly sourceMessageTs: string;
  readonly threadTs: string;
  readonly permalink: string | null;
  readonly authorSlackUserId: string | null;
  readonly authorDisplayName: string | null;
  readonly shouldBroadcast: boolean;
  readonly broadcastDisabled: boolean;
  readonly broadcastReason: string;
  readonly idempotencyKey: string;
}

/** Result returned by `submitQuickCaptureModal`. */
export interface SubmitQuickCaptureModalResult {
  readonly deduplicated: boolean;
  readonly task: typeof task.$inferSelect;
  readonly attachment: typeof attachment.$inferSelect;
  readonly addedToToday: boolean;
  readonly sourcePersonId: string | null;
  readonly captureMetadata: QuickCaptureAnchorMetadata;
}

/** Persisted metadata shape stored inside `attachment.metadata` for `slack_thread` rows. */
export const SlackThreadAttachmentMetadata = z.object({
  teamId: z.string().min(1),
  channelId: z.string().min(1),
  channelName: z.string().min(1),
  threadTs: z.string().min(1),
  sourceMessageTs: z.string().min(1),
  permalink: z.string().nullable(),
  authorSlackUserId: z.string().nullable(),
  authorDisplayName: z.string().nullable(),
  replyCount: z.number().int().min(0),
  snippet: z.string(),
  isSlackConnect: z.boolean(),
  linkedAt: z.string(),
  idempotencyKey: z.string().min(1),
});
/** Persisted `slack_thread` attachment metadata value. */
export type SlackThreadAttachmentMetadata = z.infer<typeof SlackThreadAttachmentMetadata>;

/** One normalized Slack thread reply returned by the thread drawer endpoint. */
export const SlackThreadMessageOut = z.object({
  ts: z.string(),
  threadTs: z.string().nullable(),
  authorId: z.string().nullable(),
  authorName: z.string(),
  isBot: z.boolean(),
  text: z.string(),
  wrappedText: z.string(),
  sentAt: z.string().nullable(),
});
/** One normalized Slack thread reply value. */
export type SlackThreadMessageOut = z.infer<typeof SlackThreadMessageOut>;

/** Response shape for `GET /orgs/:orgId/attachments/:id/slack-thread`. */
export const SlackThreadReadOut = z.object({
  attachmentId: z.string(),
  title: z.string(),
  channelId: z.string(),
  channelName: z.string(),
  teamId: z.string(),
  threadTs: z.string(),
  permalink: z.string().nullable(),
  authorDisplayName: z.string().nullable(),
  replyCount: z.number().int().min(0),
  snippet: z.string(),
  isSlackConnect: z.boolean(),
  canReply: z.boolean(),
  replyBlockedReason: z.string().nullable(),
  messages: z.array(SlackThreadMessageOut),
  hasMore: z.boolean(),
});
/** Response value for reading a `slack_thread` attachment. */
export type SlackThreadReadOut = z.infer<typeof SlackThreadReadOut>;

/** Request body for `POST /orgs/:orgId/attachments/:id/slack-thread/reply`. */
export const SlackThreadReplyBody = z.object({
  text: z.string().trim().min(1, 'Write a reply before sending.').max(MAX_REPLY_CHARS),
  approvedActivityId: z.string().min(1).optional(),
});
/** Request body value for posting a thread reply. */
export type SlackThreadReplyBody = z.infer<typeof SlackThreadReplyBody>;

/** Response shape for `POST /orgs/:orgId/attachments/:id/slack-thread/proposals`. */
export const SlackThreadProposalOut = z.object({
  proposalId: z.string(),
  sessionId: z.string(),
  snapshotHash: z.string(),
  status: z.literal('proposed'),
});
/** Response value for creating an approval-gated Slack Connect draft proposal. */
export type SlackThreadProposalOut = z.infer<typeof SlackThreadProposalOut>;

/** Response shape for `POST /orgs/:orgId/attachments/:id/slack-thread/reply`. */
export const SlackThreadReplyOut = z.object({
  ok: z.literal(true),
  attachmentId: z.string(),
  channelId: z.string(),
  threadTs: z.string(),
  messageTs: z.string(),
});
/** Response value for posting a thread reply. */
export type SlackThreadReplyOut = z.infer<typeof SlackThreadReplyOut>;

/** Response shape for `DELETE /orgs/:orgId/attachments/:id/slack-thread`. */
export const SlackThreadUnlinkOut = z.object({
  id: z.string(),
  unlinked: z.literal(true),
  archivedAt: z.string(),
});
/** Response value for unlinking a `slack_thread` attachment. */
export type SlackThreadUnlinkOut = z.infer<typeof SlackThreadUnlinkOut>;

/** Input to `fetchSlackThreadAttachmentMessages`. */
export interface FetchSlackThreadMessagesInput {
  readonly orgId: string;
  readonly actorId: string;
  readonly userId: string;
  readonly attachmentId: string;
  readonly limit?: number;
  readonly slackClient?: SlackClient;
  readonly hasPostingAuthority?: boolean;
  readonly database?: Database;
}

/** Input to `replyToSlackThreadAttachment`. */
export interface ReplyToSlackThreadInput {
  readonly orgId: string;
  readonly actorId: string;
  readonly userId: string;
  readonly attachmentId: string;
  readonly text: string;
  readonly slackClient?: SlackClient;
  readonly hasPostingAuthority?: boolean;
  readonly isSlackConnect?: boolean;
  readonly approvedActivityId?: string;
  readonly database?: Database;
}

/** Input to `unlinkSlackThreadAttachment`. */
export interface UnlinkSlackThreadInput {
  readonly orgId: string;
  readonly actorId: string;
  readonly attachmentId: string;
  readonly database?: Database;
}

/** Source key used to build a deterministic Quick Capture idempotency token. */
export interface IdempotencySourceKey {
  readonly integrationId: string;
  readonly teamId: string;
  readonly channelId: string;
  readonly sourceMessageTs: string;
}

/** Normalize a Slack emoji shortcode (standard or custom) for comparison. */
export function normalizeEmojiName(raw: string): string {
  return raw.trim().replace(/^:+/, '').replace(/:+$/, '').toLowerCase();
}

/**
 * Resolve the active capture emoji list: user overrides supersede org defaults.
 * Returns an empty list when neither org nor user has configured capture emojis.
 */
export function resolveCaptureEmojis(config: CaptureEmojiConfig = {}): readonly string[] {
  const userList = (config.userEmojis ?? []).map(normalizeEmojiName).filter(Boolean);
  if (userList.length > 0) return [...new Set(userList)];
  const orgList = (config.orgEmojis ?? []).map(normalizeEmojiName).filter(Boolean);
  return [...new Set(orgList)];
}

/**
 * Determine whether a Slack `reaction_added` emoji matches any configured org/user emoji.
 * Returns `false` when no emoji is configured (no forced single default emoji).
 */
export function matchesCaptureEmoji(
  reactionName: string,
  config: CaptureEmojiConfig = {},
): boolean {
  const configured = resolveCaptureEmojis(config);
  if (configured.length === 0) return false;
  const normalized = normalizeEmojiName(reactionName);
  if (!normalized) return false;
  const baseName = normalized.split('::')[0] ?? normalized;
  return configured.some((candidate) => candidate === normalized || candidate === baseName);
}

/** Build the deterministic idempotency token for one Slack message capture. */
export function buildCaptureIdempotencyKey(source: IdempotencySourceKey): string {
  return `${source.integrationId}:${source.teamId}:${source.channelId}:${source.sourceMessageTs}`;
}

/** Build the stable `attachment.externalId` identifying one Slack thread. */
export function buildThreadExternalId(teamId: string, channelId: string, threadTs: string): string {
  return `${teamId}:${channelId}:${threadTs}`;
}

/** Format a Slack epoch timestamp string (`"1700000000.000100"`) as ISO 8601 when valid. */
export function formatSlackTs(ts: string): string | null {
  const seconds = Number(ts);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(seconds * 1000).toISOString();
}
