/**
 * `@docket/api` — Live Anchor Cards lifecycle: posting, debounced in-place updates, completion
 * reaction write-back, and public re-exports for rendering and signed action handling.
 */
import { db, slackAnchorCard, type Database } from '@docket/db';
import { SlackApiError, type SlackClient } from '@docket/integrations';
import { and, eq, isNull, lte } from 'drizzle-orm';

import {
  buildAnchorCardBlocks,
  buildAnchorCardControlTokens,
  computeAnchorCardStateHash,
  formatAnchorCardFallbackText,
  loadAnchorCardSnapshot,
  type AnchorCardSnapshot,
  type AnchorCardSnapshotRef,
} from './anchor-card-blocks';
import {
  handleAnchorCardAction as dispatchAnchorCardAction,
  type HandleAnchorCardActionDeps,
  type HandleAnchorCardActionInput,
  type HandleAnchorCardActionResult,
  type ScheduleAnchorCardUpdateInput,
} from './anchor-card-actions';

export {
  ANCHOR_CARD_CONTROL_TTL_MS,
  SLACK_OVERFLOW_VALUE_MAX_LENGTH,
  buildAnchorCardBlocks,
  buildAnchorCardControlTokens,
  computeAnchorCardStateHash,
  formatAnchorCardFallbackText,
  isCompactAnchorCardControlToken,
  loadAnchorCardSnapshot,
  signAnchorCardControl,
  signCompactAnchorCardControl,
  verifyAnchorCardControl,
  verifyCompactAnchorCardControl,
  type AnchorCardActionKind,
  type AnchorCardControl,
  type AnchorCardControlContext,
  type AnchorCardControlTokens,
  type AnchorCardSnapshot,
  type AnchorCardSnapshotRef,
  type CompactAnchorCardControlInput,
} from './anchor-card-blocks';

export {
  type AnchorCardActionFailure,
  type AnchorCardActionFailureReason,
  type AnchorCardActionSuccess,
  type HandleAnchorCardActionDeps,
  type HandleAnchorCardActionInput,
  type HandleAnchorCardActionResult,
  type ScheduleAnchorCardUpdateInput,
  type StartAnchorCardTimerInput,
} from './anchor-card-actions';

/** Default debounce delay for coalescing rapid Anchor Card edits (20 seconds). */
export const DEFAULT_DEBOUNCE_MS = 20_000;

/** Minimum allowed debounce window per the design brief anti-noise guardrail (15 seconds). */
export const MIN_DEBOUNCE_MS = 15_000;

/** Maximum allowed debounce window per the design brief anti-noise guardrail (30 seconds). */
export const MAX_DEBOUNCE_MS = 30_000;

/** Reaction name written back to the source Slack message when a Task completes. */
export const COMPLETION_REACTION_NAME = 'white_check_mark';

/** Database row shape for `slack_anchor_card`. */
export type SlackAnchorCardRow = typeof slackAnchorCard.$inferSelect;

/** Input for {@link postInitialAnchorCard}. */
export interface PostInitialAnchorCardInput {
  readonly organizationId: string;
  readonly integrationId: string;
  readonly teamId: string;
  readonly channelId: string;
  readonly sourceMessageTs: string;
  readonly broadcast: boolean;
  readonly snapshot: AnchorCardSnapshot;
  readonly nowMs?: number;
}

/** Dependencies for {@link postInitialAnchorCard}. */
export interface PostInitialAnchorCardDeps {
  readonly slackClient: SlackClient;
  readonly database?: Database;
}

/** Scope passed to Slack client resolver callbacks during card sync flushes. */
export interface AnchorCardClientRef {
  readonly organizationId: string;
  readonly integrationId: string;
  readonly teamId: string;
}

/** Input for {@link flushPendingAnchorCardUpdates}. */
export interface FlushPendingAnchorCardUpdatesInput {
  readonly organizationId?: string;
  readonly nowMs?: number;
  readonly limit?: number;
  readonly resolveSlackClient: (ref: AnchorCardClientRef) => Promise<SlackClient>;
  readonly loadSnapshot?: (ref: AnchorCardSnapshotRef) => Promise<AnchorCardSnapshot | null>;
  readonly database?: Database;
}

/** Summary returned by {@link flushPendingAnchorCardUpdates}. */
export interface FlushAnchorCardUpdatesResult {
  readonly inspected: number;
  readonly updated: number;
  readonly skipped: number;
  readonly failed: number;
}

/** Input for {@link completeAnchorCard}. */
export interface CompleteAnchorCardInput {
  readonly card: SlackAnchorCardRow;
  readonly snapshot: AnchorCardSnapshot;
  readonly completionReceipt?: string | null;
  readonly nowMs?: number;
}

/** Dependencies for {@link completeAnchorCard}. */
export interface CompleteAnchorCardDeps {
  readonly slackClient: SlackClient;
  readonly database?: Database;
}

/** Outcome returned by {@link completeAnchorCard}. */
export interface CompleteAnchorCardResult {
  readonly reacted: boolean;
  readonly updated: boolean;
  readonly stateHash: string;
}

function clampDebounceMs(debounceMs: number | undefined): number {
  const value = debounceMs ?? DEFAULT_DEBOUNCE_MS;
  return Math.min(MAX_DEBOUNCE_MS, Math.max(MIN_DEBOUNCE_MS, value));
}

/**
 * Post the initial Live Anchor Card in a Slack thread (optionally broadcast) and record it.
 *
 * @param input - Org, integration, Slack thread identifiers, broadcast flag, and Task snapshot.
 * @param deps - Injected `SlackClient` and optional Drizzle database handle.
 * @returns The newly persisted `slack_anchor_card` row.
 */
export async function postInitialAnchorCard(
  input: PostInitialAnchorCardInput,
  deps: PostInitialAnchorCardDeps,
): Promise<SlackAnchorCardRow> {
  const nowMs = input.nowMs ?? Date.now();
  const now = new Date(nowMs);
  const database = deps.database ?? db;
  const controlTokens = buildAnchorCardControlTokens(
    {
      organizationId: input.organizationId,
      taskId: input.snapshot.taskId,
      teamId: input.teamId,
      channelId: input.channelId,
      sourceMessageTs: input.sourceMessageTs,
    },
    nowMs,
  );
  const blocks = buildAnchorCardBlocks(input.snapshot, controlTokens);
  const stateHash = computeAnchorCardStateHash(input.snapshot);

  const posted = await deps.slackClient.chatPostMessage({
    channel: input.channelId,
    threadTs: input.sourceMessageTs,
    ...(input.broadcast ? { replyBroadcast: true } : {}),
    text: formatAnchorCardFallbackText(input.snapshot),
    blocks,
    unfurlLinks: false,
    unfurlMedia: false,
  });

  const [row] = await database
    .insert(slackAnchorCard)
    .values({
      organizationId: input.organizationId,
      integrationId: input.integrationId,
      taskId: input.snapshot.taskId,
      teamId: input.teamId,
      channelId: input.channelId,
      sourceMessageTs: input.sourceMessageTs,
      anchorMessageTs: posted.ts,
      isBroadcast: input.broadcast,
      lastSyncedAt: now,
      pendingSyncAt: null,
      lastStateHash: stateHash,
    })
    .returning();
  if (!row) {
    throw new Error('Failed to record posted Slack Anchor Card.');
  }
  return row;
}

/**
 * Mark all Anchor Cards for a Task as needing an in-place update after the debounce window.
 *
 * @remarks
 * Uses leading-edge coalescing: cards that already have a `pendingSyncAt` keep their existing
 * scheduled timestamp so rapid consecutive edits coalesce into one `chat.update`.
 *
 * @param input - Task scope and optional debounce override (clamped to 15–30 seconds).
 * @param database - Optional Drizzle database handle.
 * @returns Number of Anchor Cards newly scheduled for update.
 */
export async function scheduleAnchorCardUpdate(
  input: ScheduleAnchorCardUpdateInput,
  database: Database = db,
): Promise<number> {
  const nowMs = input.nowMs ?? Date.now();
  const pendingAt = new Date(nowMs + clampDebounceMs(input.debounceMs));
  const updated = await database
    .update(slackAnchorCard)
    .set({ pendingSyncAt: pendingAt })
    .where(
      and(
        eq(slackAnchorCard.organizationId, input.organizationId),
        eq(slackAnchorCard.taskId, input.taskId),
        isNull(slackAnchorCard.pendingSyncAt),
      ),
    )
    .returning({ id: slackAnchorCard.id });
  return updated.length;
}

async function syncOnePendingCard(
  card: SlackAnchorCardRow,
  input: FlushPendingAnchorCardUpdatesInput,
  database: Database,
  nowMs: number,
  now: Date,
): Promise<'updated' | 'skipped' | 'failed'> {
  try {
    const loadSnapshot =
      input.loadSnapshot ?? ((ref: AnchorCardSnapshotRef) => loadAnchorCardSnapshot(ref, database));
    const snapshot = await loadSnapshot({
      organizationId: card.organizationId,
      taskId: card.taskId,
    });
    if (!snapshot) {
      await database
        .update(slackAnchorCard)
        .set({ pendingSyncAt: null })
        .where(eq(slackAnchorCard.id, card.id));
      return 'skipped';
    }

    const nextHash = computeAnchorCardStateHash(snapshot);
    if (nextHash === card.lastStateHash) {
      await database
        .update(slackAnchorCard)
        .set({ pendingSyncAt: null })
        .where(eq(slackAnchorCard.id, card.id));
      return 'skipped';
    }

    const client = await input.resolveSlackClient({
      organizationId: card.organizationId,
      integrationId: card.integrationId,
      teamId: card.teamId,
    });
    if (snapshot.stateCategory === 'completed') {
      await completeAnchorCard({ card, snapshot, nowMs }, { slackClient: client, database });
      return 'updated';
    }
    const controlTokens = buildAnchorCardControlTokens(
      {
        organizationId: card.organizationId,
        taskId: card.taskId,
        teamId: card.teamId,
        channelId: card.channelId,
        sourceMessageTs: card.sourceMessageTs,
      },
      nowMs,
    );
    await client.chatUpdate({
      channel: card.channelId,
      ts: card.anchorMessageTs,
      text: formatAnchorCardFallbackText(snapshot),
      blocks: buildAnchorCardBlocks(snapshot, controlTokens),
    });
    await database
      .update(slackAnchorCard)
      .set({ lastSyncedAt: now, pendingSyncAt: null, lastStateHash: nextHash })
      .where(eq(slackAnchorCard.id, card.id));
    return 'updated';
  } catch {
    return 'failed';
  }
}

/**
 * Flush all due Anchor Card updates in place via `chat.update`.
 *
 * @remarks
 * Skips Slack API calls whenever the recomputed state hash matches `lastStateHash`. Never calls
 * `chat.postMessage`.
 *
 * @param input - Clock, optional org filter, batch limit, Slack client resolver, and snapshot loader.
 * @returns Counts of inspected, updated, skipped, and failed cards.
 */
export async function flushPendingAnchorCardUpdates(
  input: FlushPendingAnchorCardUpdatesInput,
): Promise<FlushAnchorCardUpdatesResult> {
  const nowMs = input.nowMs ?? Date.now();
  const now = new Date(nowMs);
  const database = input.database ?? db;
  const dueCondition = input.organizationId
    ? and(
        eq(slackAnchorCard.organizationId, input.organizationId),
        lte(slackAnchorCard.pendingSyncAt, now),
      )
    : lte(slackAnchorCard.pendingSyncAt, now);

  const cards = await database
    .select()
    .from(slackAnchorCard)
    .where(dueCondition)
    .limit(input.limit ?? 50);

  let updated = 0;
  let skipped = 0;
  let failed = 0;
  for (const card of cards) {
    const outcome = await syncOnePendingCard(card, input, database, nowMs, now);
    if (outcome === 'updated') updated += 1;
    else if (outcome === 'skipped') skipped += 1;
    else failed += 1;
  }
  return { inspected: cards.length, updated, skipped, failed };
}

async function addCompletionReaction(
  slackClient: SlackClient,
  card: SlackAnchorCardRow,
): Promise<boolean> {
  try {
    await slackClient.reactionsAdd({
      channel: card.channelId,
      timestamp: card.sourceMessageTs,
      name: COMPLETION_REACTION_NAME,
    });
    return true;
  } catch (error) {
    if (error instanceof SlackApiError && error.code === 'already_reacted') {
      return false;
    }
    throw error;
  }
}

/**
 * Add `:white_check_mark:` to the source Slack message and update the Anchor Card to Done.
 *
 * @param input - Existing Anchor Card row, completed Task snapshot, and optional one-line receipt.
 * @param deps - Injected `SlackClient` and optional Drizzle database handle.
 * @returns Whether a reaction was added, whether the card was edited, and the resulting hash.
 */
export async function completeAnchorCard(
  input: CompleteAnchorCardInput,
  deps: CompleteAnchorCardDeps,
): Promise<CompleteAnchorCardResult> {
  const nowMs = input.nowMs ?? Date.now();
  const now = new Date(nowMs);
  const database = deps.database ?? db;
  const completedSnapshot: AnchorCardSnapshot = {
    ...input.snapshot,
    stateCategory: 'completed',
    ...(input.completionReceipt !== undefined
      ? { completionReceipt: input.completionReceipt }
      : {}),
  };

  const reacted = await addCompletionReaction(deps.slackClient, input.card);
  const nextHash = computeAnchorCardStateHash(completedSnapshot);
  if (nextHash === input.card.lastStateHash) {
    await database
      .update(slackAnchorCard)
      .set({ pendingSyncAt: null })
      .where(eq(slackAnchorCard.id, input.card.id));
    return { reacted, updated: false, stateHash: nextHash };
  }

  const controlTokens = buildAnchorCardControlTokens(
    {
      organizationId: input.card.organizationId,
      taskId: input.card.taskId,
      teamId: input.card.teamId,
      channelId: input.card.channelId,
      sourceMessageTs: input.card.sourceMessageTs,
    },
    nowMs,
  );
  await deps.slackClient.chatUpdate({
    channel: input.card.channelId,
    ts: input.card.anchorMessageTs,
    text: formatAnchorCardFallbackText(completedSnapshot),
    blocks: buildAnchorCardBlocks(completedSnapshot, controlTokens),
  });
  await database
    .update(slackAnchorCard)
    .set({ lastSyncedAt: now, pendingSyncAt: null, lastStateHash: nextHash })
    .where(eq(slackAnchorCard.id, input.card.id));
  return { reacted, updated: true, stateHash: nextHash };
}

/**
 * Verify a signed Anchor Card control token and live workspace permissions, then run the action.
 */
export async function handleAnchorCardAction(
  input: HandleAnchorCardActionInput,
  deps: HandleAnchorCardActionDeps = {},
): Promise<HandleAnchorCardActionResult> {
  const database = deps.database ?? db;
  return dispatchAnchorCardAction(input, deps, (scheduleInput) =>
    scheduleAnchorCardUpdate(scheduleInput, database),
  );
}
