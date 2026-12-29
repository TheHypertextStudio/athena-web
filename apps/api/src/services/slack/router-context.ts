/**
 * `@docket/api` — shared payload parsing, DB context loading, and broadcast helpers for the
 * unified Slack router.
 */
import { account, db, integration, organization, slackChannelBinding, team } from '@docket/db';
import { MockSlackClient, RealSlackClient, type SlackClient } from '@docket/integrations';
import { and, desc, eq, sql } from 'drizzle-orm';

import { unsealCredential } from '../../lib/credentials';
import { isSlackMockMode } from '../../lib/slack-app';
import type { SlackCaller } from './app-home';
import {
  countRecentBroadcasts,
  evaluateAnchorCardBroadcast,
  type AnchorCardPriority,
} from './broadcast-policy';
import type {
  CaptureEmojiConfig,
  QuickCaptureBroadcastSlot,
  QuickCaptureChannelDefaults,
} from './capture';

/** Team dropdown option passed into the Quick Capture modal. */
export interface QuickCaptureTeamOption {
  readonly id: string;
  readonly label: string;
}

/** Organization and channel facts loaded before opening or committing Quick Capture. */
export interface QuickCaptureOrgContext {
  readonly organizationName: string;
  readonly isPersonalWorkspace: boolean;
  readonly teams: readonly QuickCaptureTeamOption[];
  readonly channelBinding: QuickCaptureChannelDefaults | null;
  readonly recentBroadcastCount: number;
}

/** Options for computing the contextual Anchor Card broadcast slot. */
export interface BroadcastSlotOptions {
  readonly isThreadReply: boolean;
  readonly messageTimestampMs: number;
  readonly nowMs: number;
  readonly priority?: AnchorCardPriority;
  readonly assigneeActorId?: string | null;
  readonly capturerActorId?: string | null;
}

/** Computed broadcast slot for the Quick Capture modal checkbox. */
export interface BroadcastSlotResult {
  readonly slot: QuickCaptureBroadcastSlot;
  readonly defaultBroadcast: boolean;
}

/** Narrow an unknown value to a plain object record, or `null` otherwise. */
export function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** Read a non-empty string property from a nullable record. */
export function readString(obj: Record<string, unknown> | null, key: string): string | undefined {
  const val = obj?.[key];
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

/** Read a non-empty string property nested one level inside `root`. */
export function readNestedString(
  root: Record<string, unknown>,
  parentKey: string,
  childKey: string,
): string | undefined {
  return readString(asRecord(root[parentKey]), childKey);
}

/** Parse a Slack epoch timestamp string into milliseconds, falling back when absent or invalid. */
export function parseSlackTsMs(ts: string | undefined, fallbackMs: number): number {
  if (!ts) return fallbackMs;
  const seconds = Number(ts);
  return Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds * 1000) : fallbackMs;
}

/** Narrow an unknown modal `state.values` map to a typed record of records. */
export function toRecordMap(
  value: unknown,
): Readonly<Record<string, Readonly<Record<string, unknown>>>> {
  const rec = asRecord(value);
  if (!rec) return {};
  return rec as Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

/** Parsed Slack message shortcut envelope used by the Quick Capture dispatcher. */
export interface ParsedShortcutEnvelope {
  readonly teamId: string;
  readonly slackUserId: string;
  readonly triggerId: string;
  readonly channelId: string;
  readonly channelName: string;
  readonly messageTs: string;
  readonly threadTs: string;
  readonly messageText: string;
  readonly authorSlackUserId: string | null;
}

/** Parse a Slack `message_action` payload into a normalized shortcut envelope. */
export function parseShortcutEnvelope(
  payload: Record<string, unknown>,
): ParsedShortcutEnvelope | null {
  const teamId = readNestedString(payload, 'team', 'id');
  const slackUserId = readNestedString(payload, 'user', 'id');
  const triggerId = readString(payload, 'trigger_id');
  const channelId = readNestedString(payload, 'channel', 'id');
  const message = asRecord(payload['message']);
  const messageTs = readString(message, 'ts');
  if (!teamId || !slackUserId || !triggerId || !channelId || !messageTs) return null;
  return {
    teamId,
    slackUserId,
    triggerId,
    channelId,
    channelName: readNestedString(payload, 'channel', 'name') ?? channelId,
    messageTs,
    threadTs: readString(message, 'thread_ts') ?? messageTs,
    messageText: readString(message, 'text') ?? '',
    authorSlackUserId: readString(message, 'user') ?? null,
  };
}

/** Read the submitted value from a Slack button or `static_select` / `overflow` action. */
export function extractActionValue(action: Record<string, unknown>): string {
  const direct = readString(action, 'value');
  if (direct) return direct;
  return readString(asRecord(action['selected_option']), 'value') ?? '';
}

/** Send an ephemeral feedback message when both a Slack client and channel ID are available. */
export async function notifyEphemeral(
  client: SlackClient | null,
  channelId: string | undefined,
  slackUserId: string,
  text: string,
): Promise<void> {
  if (!client || !channelId) return;
  await client.chatPostEphemeral({ channel: channelId, user: slackUserId, text });
}

/** Resolve the bot `SlackClient` for a Slack workspace team ID, or a mock client in local/test. */
export async function defaultResolveBotClient(teamId: string): Promise<SlackClient | null> {
  const [intg] = await db
    .select({ id: integration.id })
    .from(integration)
    .where(
      and(
        eq(integration.provider, 'slack'),
        eq(integration.status, 'connected'),
        sql`${integration.connection}->>'externalWorkspaceId' = ${teamId}`,
      ),
    )
    .limit(1);
  if (intg) {
    const [botAcct] = await db
      .select({ accessToken: account.accessToken })
      .from(account)
      .where(and(eq(account.providerId, 'slack'), eq(account.accountId, `bot:${teamId}`)))
      .orderBy(desc(account.updatedAt))
      .limit(1);
    if (botAcct?.accessToken) {
      const token = unsealCredential(botAcct.accessToken);
      return token === 'mock-bot' || token === 'mock'
        ? new MockSlackClient()
        : new RealSlackClient({ token });
    }
  }
  return isSlackMockMode() ? new MockSlackClient() : null;
}

/** Load org metadata, teams, channel binding defaults, and recent broadcast count for capture. */
export async function defaultLoadCaptureOrgContext(
  caller: SlackCaller,
  channelId: string,
): Promise<QuickCaptureOrgContext> {
  const [orgRows, teamRows, bindingRows, recentBroadcastCount] = await Promise.all([
    db
      .select({ name: organization.name, isPersonal: organization.isPersonal })
      .from(organization)
      .where(eq(organization.id, caller.organizationId))
      .limit(1),
    db
      .select({ id: team.id, name: team.name })
      .from(team)
      .where(eq(team.organizationId, caller.organizationId)),
    db
      .select({
        targetKind: slackChannelBinding.targetKind,
        targetId: slackChannelBinding.targetId,
        channelName: slackChannelBinding.channelName,
        broadcastMode: slackChannelBinding.broadcastMode,
      })
      .from(slackChannelBinding)
      .where(
        and(
          eq(slackChannelBinding.organizationId, caller.organizationId),
          eq(slackChannelBinding.teamId, caller.teamId),
          eq(slackChannelBinding.channelId, channelId),
        ),
      )
      .limit(1),
    countRecentBroadcasts({ teamId: caller.teamId, channelId }),
  ]);
  const org = orgRows[0];
  return {
    organizationName: org?.name ?? 'Workspace',
    isPersonalWorkspace: org?.isPersonal ?? false,
    teams: teamRows.map((row) => ({ id: row.id, label: row.name })),
    channelBinding: bindingRows[0] ?? null,
    recentBroadcastCount,
  };
}

/** Load org default and personal override capture emojis from `integration.config`. */
export async function defaultLoadEmojiConfig(caller: SlackCaller): Promise<CaptureEmojiConfig> {
  const [row] = await db
    .select({ config: integration.config })
    .from(integration)
    .where(eq(integration.id, caller.integrationId))
    .limit(1);
  const cfg = asRecord(row?.config);
  const orgEmoji = readString(asRecord(cfg?.['slackOrgSettings']), 'defaultCaptureEmoji');
  const userPrefsAll = asRecord(cfg?.['slackUserPreferences']);
  const userEmoji = readString(asRecord(userPrefsAll?.[caller.userId]), 'personalCaptureEmoji');
  return {
    ...(orgEmoji ? { orgEmojis: [orgEmoji] } : {}),
    ...(userEmoji ? { userEmojis: [userEmoji] } : {}),
  };
}

/** Compute the contextual broadcast policy slot rendered inside the Quick Capture modal. */
export function buildBroadcastSlot(
  channelName: string,
  orgCtx: QuickCaptureOrgContext,
  options: BroadcastSlotOptions,
): BroadcastSlotResult {
  const decision = evaluateAnchorCardBroadcast({
    isPersonalWorkspace: orgCtx.isPersonalWorkspace,
    visibility: 'public',
    destinationOrganizationId: orgCtx.isPersonalWorkspace ? 'personal' : 'shared',
    channelLinkedOrganizationId: orgCtx.isPersonalWorkspace ? null : 'shared',
    channelBroadcastMode: orgCtx.channelBinding?.broadcastMode ?? 'contextual',
    channelIsBoundToDestination: orgCtx.channelBinding !== null,
    isThreadReply: options.isThreadReply,
    messageTimestampMs: options.messageTimestampMs,
    nowMs: options.nowMs,
    newerChannelMessageCount: 0,
    recentBroadcastCount: orgCtx.recentBroadcastCount,
    capturerActorId: options.capturerActorId ?? null,
    assigneeActorId: options.assigneeActorId ?? null,
    priority: options.priority ?? 'none',
  });
  return {
    slot: {
      channelName: channelName.replace(/^#/, ''),
      preselected: decision.broadcast,
      disabled: decision.disabled,
      reason: decision.reason,
    },
    defaultBroadcast: decision.broadcast,
  };
}
