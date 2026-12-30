/**
 * `@docket/api` — deterministic 6-step Anchor Card broadcast policy.
 *
 * @remarks
 * Evaluates whether a newly captured Live Anchor Card should default to broadcasting into the
 * originating Slack channel (`reply_broadcast: true`) or staying inside the source message's
 * thread. Runs top to bottom with zero model calls so privacy blocks, channel overrides,
 * staleness/depth guards, and burst cooldowns always hold deterministically.
 */
import { db, slackAnchorCard, type SlackBroadcastMode } from '@docket/db';
import { and, count, eq, gte } from 'drizzle-orm';

/** Source messages strictly older than 2 hours are treated as stale and kept in-thread. */
export const STALENESS_MS = 2 * 60 * 60 * 1000;

/** Source messages with this many or more newer channel messages stay in-thread. */
export const MAX_NEWER_CHANNEL_MESSAGES = 5;

/** Sliding window length used to detect broadcast bursts in a single channel (10 minutes). */
export const BURST_WINDOW_MS = 10 * 60 * 1000;

/** Broadcasts in one channel inside {@link BURST_WINDOW_MS} that trigger cooldown demotion. */
export const BURST_BROADCAST_LIMIT = 2;

/** Task priority values recognized by the contextual broadcast cascade. */
export type AnchorCardPriority = 'none' | 'low' | 'medium' | 'high' | 'urgent';

/** Visibility values enforced by the privacy block rule. */
export type AnchorCardVisibility = 'public' | 'private';

/** Delivery placement computed for an Anchor Card. */
export type AnchorCardBroadcastPlacement =
  'reply_broadcast' | 'thread_reply' | 'ephemeral_or_private_thread';

/** Identifier of the cascade rule that determined the placement. */
export type AnchorCardBroadcastRule =
  | 'privacy_block'
  | 'channel_override'
  | 'thread_depth_or_staleness'
  | 'burst_cooldown'
  | 'contextual_broadcast'
  | 'default_fallback';

/** Input facts evaluated by {@link evaluateAnchorCardBroadcast}. */
export interface AnchorCardBroadcastInput {
  /** Whether the destination Docket workspace is a personal (org-of-one) workspace. */
  readonly isPersonalWorkspace: boolean;
  /** Visibility of the created or linked Docket record. */
  readonly visibility: AnchorCardVisibility;
  /** Organization ID of the destination Docket record. */
  readonly destinationOrganizationId: string;
  /** Organization ID linked to the Slack channel's workspace install, or `null` when unknown. */
  readonly channelLinkedOrganizationId: string | null;
  /** Per-channel admin override (`contextual`, `always_broadcast`, or `always_thread`). */
  readonly channelBroadcastMode: SlackBroadcastMode;
  /** Whether the Slack channel is bound to the destination Project/Initiative/Program/Team. */
  readonly channelIsBoundToDestination: boolean;
  /** Whether the captured Slack message is already a reply inside an existing thread. */
  readonly isThreadReply: boolean;
  /** Epoch milliseconds when the captured Slack message was posted. */
  readonly messageTimestampMs: number;
  /** Current epoch milliseconds used for staleness comparison. */
  readonly nowMs: number;
  /** Count of newer top-level messages posted below the source message in the channel. */
  readonly newerChannelMessageCount: number;
  /** Count of broadcast Anchor Cards posted in the same channel during the last 10 minutes. */
  readonly recentBroadcastCount: number;
  /** Docket actor ID of the person who triggered capture, or `null` when unknown. */
  readonly capturerActorId: string | null;
  /** Docket actor ID assigned to the captured Task, or `null` when unassigned. */
  readonly assigneeActorId: string | null;
  /** Priority of the captured Task. */
  readonly priority: AnchorCardPriority;
  /** Optional Phase 4 Athena synthesis hint (only applied after Rules 1–4 hard guards). */
  readonly synthesisHint?: 'team_commitment' | 'personal_note' | null;
}

/** Deterministic placement decision and plain-language reason shown under the modal checkbox. */
export interface AnchorCardBroadcastDecision {
  /** Whether `Also post card to #<channel>` defaults to checked (`reply_broadcast: true`). */
  readonly broadcast: boolean;
  /** Whether the modal checkbox is locked unchecked by a hard privacy block. */
  readonly disabled: boolean;
  /** Resolved delivery placement mode. */
  readonly mode: AnchorCardBroadcastPlacement;
  /** Which cascade rule produced this decision. */
  readonly rule: AnchorCardBroadcastRule;
  /** One-line plain-language reason rendered beneath the checkbox. */
  readonly reason: string;
}

/** Parameters for {@link countRecentBroadcasts}. */
export interface CountRecentBroadcastsInput {
  /** Slack workspace/team ID (`T…`). */
  readonly teamId: string;
  /** Slack channel ID (`C…` / `G…`). */
  readonly channelId: string;
  /** Reference epoch milliseconds (defaults to `Date.now()`). */
  readonly nowMs?: number;
  /** Sliding window override in milliseconds (defaults to {@link BURST_WINDOW_MS}). */
  readonly windowMs?: number;
}

/** Narrow database reader accepted by {@link countRecentBroadcasts}. */
export type SlackBroadcastReader = Pick<typeof db, 'select'>;

function privacyBlock(reason: string): AnchorCardBroadcastDecision {
  return {
    broadcast: false,
    disabled: true,
    mode: 'ephemeral_or_private_thread',
    rule: 'privacy_block',
    reason,
  };
}

function threadReply(
  rule: Exclude<AnchorCardBroadcastRule, 'privacy_block' | 'contextual_broadcast'>,
  reason: string,
): AnchorCardBroadcastDecision {
  return {
    broadcast: false,
    disabled: false,
    mode: 'thread_reply',
    rule,
    reason,
  };
}

function broadcastDecision(
  rule: 'channel_override' | 'contextual_broadcast',
  reason: string,
): AnchorCardBroadcastDecision {
  return {
    broadcast: true,
    disabled: false,
    mode: 'reply_broadcast',
    rule,
    reason,
  };
}

function evaluatePrivacyBlock(input: AnchorCardBroadcastInput): AnchorCardBroadcastDecision | null {
  if (input.isPersonalWorkspace) {
    return privacyBlock('Unchecked: personal workspace');
  }
  if (input.visibility === 'private') {
    return privacyBlock('Unchecked: private record');
  }
  if (
    input.channelLinkedOrganizationId === null ||
    input.channelLinkedOrganizationId !== input.destinationOrganizationId
  ) {
    return privacyBlock('Unchecked: workspace does not match this channel');
  }
  return null;
}

function evaluateChannelOverride(mode: SlackBroadcastMode): AnchorCardBroadcastDecision | null {
  if (mode === 'always_thread') {
    return threadReply('channel_override', 'Unchecked: channel is set to always thread');
  }
  if (mode === 'always_broadcast') {
    return broadcastDecision('channel_override', 'Checked: channel is set to always broadcast');
  }
  return null;
}

function evaluateDepthAndStaleness(
  input: AnchorCardBroadcastInput,
): AnchorCardBroadcastDecision | null {
  if (input.isThreadReply) {
    return threadReply('thread_depth_or_staleness', 'Unchecked: captured inside a thread');
  }
  if (input.nowMs - input.messageTimestampMs > STALENESS_MS) {
    return threadReply(
      'thread_depth_or_staleness',
      'Unchecked: source message is older than 2 hours',
    );
  }
  if (input.newerChannelMessageCount >= MAX_NEWER_CHANNEL_MESSAGES) {
    return threadReply(
      'thread_depth_or_staleness',
      'Unchecked: 5 or more newer messages below this capture',
    );
  }
  return null;
}

function evaluateContextualBroadcast(
  input: AnchorCardBroadcastInput,
): AnchorCardBroadcastDecision | null {
  if (input.channelIsBoundToDestination) {
    return broadcastDecision('contextual_broadcast', 'Checked: fresh request in bound channel');
  }
  if (input.assigneeActorId !== null && input.assigneeActorId !== input.capturerActorId) {
    return broadcastDecision('contextual_broadcast', 'Checked: assigned to a teammate');
  }
  if (input.priority === 'urgent') {
    return broadcastDecision('contextual_broadcast', 'Checked: urgent priority task');
  }
  if (input.priority === 'high') {
    return broadcastDecision('contextual_broadcast', 'Checked: high priority task');
  }
  if (input.synthesisHint === 'team_commitment') {
    return broadcastDecision(
      'contextual_broadcast',
      'Checked: thread looks like a team commitment',
    );
  }
  return null;
}

/**
 * Evaluate the deterministic 6-step Anchor Card broadcast policy cascade.
 *
 * @param input - Workspace privacy, channel override, message age/depth, burst count, and task facts.
 * @returns Whether to broadcast, whether the checkbox is locked, placement mode, rule, and reason.
 */
export function evaluateAnchorCardBroadcast(
  input: AnchorCardBroadcastInput,
): AnchorCardBroadcastDecision {
  const blocked = evaluatePrivacyBlock(input);
  if (blocked) return blocked;

  const override = evaluateChannelOverride(input.channelBroadcastMode);
  if (override) return override;

  const guarded = evaluateDepthAndStaleness(input);
  if (guarded) return guarded;

  if (input.recentBroadcastCount >= BURST_BROADCAST_LIMIT) {
    return threadReply('burst_cooldown', 'Unchecked: burst cooldown active');
  }

  const contextual = evaluateContextualBroadcast(input);
  if (contextual) return contextual;

  if (input.synthesisHint === 'personal_note') {
    return threadReply('default_fallback', 'Unchecked: thread looks like a personal note');
  }

  return threadReply('default_fallback', 'Unchecked: unbound channel with standard priority');
}

/**
 * Resolve the effective broadcast flag after applying a user's modal checkbox toggle.
 *
 * @remarks
 * Hard privacy blocks (Rule 1) cannot be overridden by flipping the checkbox.
 *
 * @param decision - Result from {@link evaluateAnchorCardBroadcast}.
 * @param userRequestedBroadcast - Value submitted from the Quick Capture modal checkbox.
 * @returns `true` only when the user requested broadcast and no hard privacy block applies.
 */
export function resolveUserBroadcastChoice(
  decision: AnchorCardBroadcastDecision,
  userRequestedBroadcast: boolean,
): boolean {
  if (decision.disabled) return false;
  return userRequestedBroadcast;
}

/**
 * Count broadcast Anchor Cards posted in one Slack channel within the burst cooldown window.
 *
 * @param input - Slack workspace/channel identifiers and optional clock/window overrides.
 * @param database - Optional Drizzle database reader (defaults to shared `db`).
 * @returns Number of broadcast Anchor Cards created at or after the window cutoff.
 */
export async function countRecentBroadcasts(
  input: CountRecentBroadcastsInput,
  database: SlackBroadcastReader = db,
): Promise<number> {
  const nowMs = input.nowMs ?? Date.now();
  const windowMs = input.windowMs ?? BURST_WINDOW_MS;
  const cutoff = new Date(nowMs - windowMs);
  const [row] = await database
    .select({ value: count() })
    .from(slackAnchorCard)
    .where(
      and(
        eq(slackAnchorCard.teamId, input.teamId),
        eq(slackAnchorCard.channelId, input.channelId),
        eq(slackAnchorCard.isBroadcast, true),
        gte(slackAnchorCard.createdAt, cutoff),
      ),
    );
  return row?.value ?? 0;
}
