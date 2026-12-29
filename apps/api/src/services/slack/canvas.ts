/**
 * `@docket/api` — Living read-only Slack Canvas renderer and outbound synchronizer.
 *
 * @remarks
 * Maintains one pinned read-only Slack Canvas per bound channel when `canvasEnabled` is true
 * and the organization passes the Paid `channel_canvases` entitlement gate. Every untrusted
 * title/name is sanitized before Markdown interpolation, and private records are strictly
 * omitted in both the snapshot loader and renderer. Canvas edits NEVER write back into Docket.
 */
import { account, db, integration, type Database, type SlackBindingTargetKind } from '@docket/db';
import { RealSlackClient, SlackApiError, type SlackClient } from '@docket/integrations';
import { resolveVocabularyTerm, type VocabularySkin } from '@docket/work/vocabulary';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';

import { ApiError } from '../../error';
import { unsealCredential } from '../../lib/credentials';
import { assertSlackFeatureAllowed } from '../../lib/slack-entitlements';
import { stripSlackControlTokens } from '../../lib/slack-untrusted';
import {
  loadWorkObjectCanvasSnapshot,
  MAX_CANVAS_LIST_ITEMS,
  type CanvasBlockerInfo,
  type CanvasDeliverableInfo,
  type CanvasHealthInfo,
  type CanvasMilestoneInfo,
  type LoadCanvasSnapshotOptions,
  type WorkObjectCanvasSnapshot,
} from './canvas-snapshot';
import {
  getChannelBindingForChannel,
  updateChannelBindingCanvasId,
  type SlackChannelBindingRow,
} from './channel-bindings';

export {
  loadWorkObjectCanvasSnapshot,
  type CanvasBlockerInfo,
  type CanvasCycleInfo,
  type CanvasDeliverableInfo,
  type CanvasHealthInfo,
  type CanvasMilestoneInfo,
  type LoadCanvasSnapshotOptions,
  type WorkObjectCanvasSnapshot,
} from './canvas-snapshot';

/** Read-only Canvas policy: edits made inside Slack never mutate Docket records. */
export const SLACK_CANVAS_READ_ONLY_POLICY = 'read_only_from_docket' as const;

/** Input for {@link syncChannelCanvas}. */
export interface SyncChannelCanvasInput {
  readonly organizationId: string;
  readonly teamId: string;
  readonly channelId: string;
  readonly webOrigin?: string;
  readonly now?: Date;
}

/** Dependencies for {@link syncChannelCanvas}. */
export interface SyncChannelCanvasDeps {
  readonly slackClient?: SlackClient;
  readonly database?: Database;
  readonly loadSnapshot?: (
    binding: SlackChannelBindingRow,
    options: LoadCanvasSnapshotOptions,
  ) => Promise<WorkObjectCanvasSnapshot | null>;
}

/** Outcome returned by {@link syncChannelCanvas}. */
export const SlackCanvasSyncResultSchema = z.object({
  status: z.enum(['created', 'updated', 'skipped']),
  canvasId: z.string().nullable(),
  reason: z.enum(['canvas_disabled', 'target_unavailable']).nullable(),
  syncedAt: z.string(),
});

/** Outcome returned by {@link syncChannelCanvas}. */
export type SlackCanvasSyncResult = z.infer<typeof SlackCanvasSyncResultSchema>;

/** Extended internal result including rendered Markdown for diagnostics and tests. */
export interface SyncChannelCanvasOutcome extends SlackCanvasSyncResult {
  readonly markdown: string | null;
}

interface HealthBadgeMeta {
  readonly badge: string;
  readonly defaultLabel: string;
}

const HEALTH_BADGE_MAP: Readonly<Record<'on_track' | 'at_risk' | 'off_track', HealthBadgeMeta>> = {
  on_track: { badge: '🟢', defaultLabel: 'On track' },
  at_risk: { badge: '🟡', defaultLabel: 'At risk' },
  off_track: { badge: '🔴', defaultLabel: 'Off track' },
};

function sanitizeMarkdownText(raw: string): string {
  return stripSlackControlTokens(raw)
    .replaceAll('\n', ' ')
    .replaceAll('\t', ' ')
    .replaceAll('\\', '\\\\')
    .replaceAll('[', '\\[')
    .replaceAll(']', '\\]')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('https://') && !trimmed.startsWith('http://')) {
    return '';
  }
  return trimmed.replaceAll(')', '%29').replaceAll('(', '%28').replaceAll(/\s+/g, '');
}

function formatLink(label: string, url: string): string {
  const safeLabel = sanitizeMarkdownText(label) || 'Untitled';
  const safeUrl = sanitizeUrl(url);
  return safeUrl ? `[${safeLabel}](${safeUrl})` : safeLabel;
}

function formatShortDate(date: Date | null): string | null {
  if (!date) return null;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function formatIsoTimestamp(date: Date): string {
  return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function formatHealthLine(health: CanvasHealthInfo): string {
  const statusSuffix = health.statusName
    ? ` · Status: ${sanitizeMarkdownText(health.statusName)}`
    : '';
  if (!health.value) {
    return `⚪ ${sanitizeMarkdownText(health.label || 'No health set')}${statusSuffix}`;
  }
  const meta = HEALTH_BADGE_MAP[health.value];
  return `${meta.badge} ${sanitizeMarkdownText(health.label || meta.defaultLabel)}${statusSuffix}`;
}

function vocabSingular(
  skin: VocabularySkin | null | undefined,
  kind: SlackBindingTargetKind | 'task' | 'cycle',
): string {
  return resolveVocabularyTerm(skin, kind).singular;
}

function vocabPlural(
  skin: VocabularySkin | null | undefined,
  kind: 'task' | 'cycle' | 'project',
): string {
  return resolveVocabularyTerm(skin, kind).plural;
}

function renderMilestonesSection(milestones: readonly CanvasMilestoneInfo[]): string {
  const visible = milestones.filter((item) => !item.isPrivate).slice(0, MAX_CANVAS_LIST_ITEMS);
  if (visible.length === 0) return '## Milestones\n\nNo upcoming milestones.';
  const lines = visible.map((item) => {
    const due = formatShortDate(item.targetDate);
    const projectCtx = item.projectName ? ` · ${sanitizeMarkdownText(item.projectName)}` : '';
    const suffix = due ? ` — Due ${due}${projectCtx}` : projectCtx ? ` —${projectCtx}` : '';
    return `- ${formatLink(item.name, item.url)}${suffix}`;
  });
  return `## Milestones\n\n${lines.join('\n')}`;
}

function renderDeliverablesSection(
  deliverables: readonly CanvasDeliverableInfo[],
  taskPlural: string,
): string {
  const visible = deliverables.filter((item) => !item.isPrivate).slice(0, MAX_CANVAS_LIST_ITEMS);
  if (visible.length === 0) return `## Open deliverables & ${taskPlural}\n\nNo open items.`;
  const lines = visible.map((item) => {
    const parts: string[] = [];
    if (item.status) parts.push(sanitizeMarkdownText(item.status));
    if (item.ownerName) parts.push(sanitizeMarkdownText(item.ownerName));
    const due = formatShortDate(item.dueDate);
    if (due) parts.push(`Due ${due}`);
    const tag = item.kind === 'deliverable' ? '[Deliverable] ' : '';
    const suffix = parts.length > 0 ? ` — ${parts.join(' · ')}` : '';
    return `- ${tag}${formatLink(item.title, item.url)}${suffix}`;
  });
  return `## Open deliverables & ${taskPlural}\n\n${lines.join('\n')}`;
}

function renderBlockersSection(blockers: readonly CanvasBlockerInfo[]): string {
  const visible = blockers.filter((item) => !item.isPrivate).slice(0, MAX_CANVAS_LIST_ITEMS);
  if (visible.length === 0) return '## Blockers\n\nNo active blockers.';
  const lines = visible.map((item) => {
    const status = item.blockingStatus ? ` (${sanitizeMarkdownText(item.blockingStatus)})` : '';
    return `- ${formatLink(item.blockedTitle, item.blockedUrl)} is blocked by ${formatLink(item.blockingTitle, item.blockingUrl)}${status}`;
  });
  return `## Blockers\n\n${lines.join('\n')}`;
}

/**
 * Render a concise, vocabulary-aware, strictly read-only Slack Canvas Markdown document.
 *
 * @remarks
 * All untrusted text is sanitized to block Slack broadcast tokens, HTML/tag injection, and forged
 * Markdown links. Any item flagged `isPrivate` is omitted before rendering.
 */
export function renderWorkObjectCanvasMarkdown(snapshot: WorkObjectCanvasSnapshot): string {
  const skin = snapshot.vocabulary;
  const objectLabel = vocabSingular(skin, snapshot.targetKind);
  const cycleLabel = vocabSingular(skin, 'cycle');
  const taskPlural = vocabPlural(skin, 'task');

  const header = `# ${sanitizeMarkdownText(objectLabel)}: ${sanitizeMarkdownText(snapshot.targetName)}`;
  const readOnlyNote =
    `> Read-only view synced from Docket (${formatLink('Open in Docket', snapshot.targetUrl)}). ` +
    'Edits made in this Canvas do not write back to Docket.';
  const healthSection = `## Health\n\n${formatHealthLine(snapshot.health)}`;
  const cycleSection = snapshot.activeCycle
    ? `## Active ${sanitizeMarkdownText(cycleLabel)}\n\n` +
      `- ${formatLink(snapshot.activeCycle.name ?? `${cycleLabel} ${String(snapshot.activeCycle.number)}`, snapshot.activeCycle.url)}` +
      ` — ${formatShortDate(snapshot.activeCycle.startsAt) ?? ''} to ${formatShortDate(snapshot.activeCycle.endsAt) ?? ''}`
    : `## Active ${sanitizeMarkdownText(cycleLabel)}\n\nNo active ${sanitizeMarkdownText(cycleLabel).toLowerCase()}.`;

  return [
    header,
    readOnlyNote,
    healthSection,
    cycleSection,
    renderMilestonesSection(snapshot.milestones),
    renderDeliverablesSection(snapshot.openDeliverables, taskPlural),
    renderBlockersSection(snapshot.blockers),
    `---\n_Last synced from Docket on ${formatIsoTimestamp(snapshot.syncedAt)}._`,
  ].join('\n\n');
}

/**
 * Resolve the org's sealed workspace bot client (`xoxb-`) for outbound Canvas updates.
 */
export async function resolveSlackBotClientForOrg(
  organizationId: string,
  teamId: string,
  database: Database = db,
): Promise<SlackClient> {
  const [intg] = await database
    .select({ id: integration.id, status: integration.status })
    .from(integration)
    .where(and(eq(integration.organizationId, organizationId), eq(integration.provider, 'slack')))
    .orderBy(desc(integration.updatedAt))
    .limit(1);
  if (intg?.status !== 'connected') {
    throw new ApiError(
      409,
      'conflict',
      'Slack disconnected. Reconnect Slack in Organization Settings to update channel Canvases.',
    );
  }
  const [botAccount] = await database
    .select({ accessToken: account.accessToken })
    .from(account)
    .where(and(eq(account.providerId, 'slack'), eq(account.accountId, `bot:${teamId}`)))
    .orderBy(desc(account.updatedAt))
    .limit(1);
  if (!botAccount?.accessToken) {
    throw new ApiError(
      409,
      'conflict',
      'Slack workspace bot token is unavailable. Reconnect Slack in Organization Settings.',
    );
  }
  return new RealSlackClient({ token: unsealCredential(botAccount.accessToken) });
}

function mapCanvasSlackError(error: unknown): never {
  if (error instanceof SlackApiError) {
    if (error.httpStatus === 429 || error.code === 'ratelimited') {
      throw new ApiError(
        429,
        'rate_limited',
        'Slack is limiting Canvas updates right now. Try again shortly.',
      );
    }
    if (
      error.code === 'invalid_auth' ||
      error.code === 'token_revoked' ||
      error.code === 'missing_scope' ||
      error.httpStatus === 401
    ) {
      throw new ApiError(
        409,
        'conflict',
        'Slack disconnected or lacks Canvas permissions. Reconnect Slack in Organization Settings.',
      );
    }
    throw new ApiError(502, 'internal', 'Could not update the Slack channel Canvas. Try again.');
  }
  throw error;
}

function skippedOutcome(
  reason: 'canvas_disabled' | 'target_unavailable',
  canvasId: string | null,
  now: Date,
): SyncChannelCanvasOutcome {
  return {
    status: 'skipped',
    canvasId,
    reason,
    syncedAt: now.toISOString(),
    markdown: null,
  };
}

interface PushCanvasInput {
  readonly binding: SlackChannelBindingRow;
  readonly title: string;
  readonly markdown: string;
  readonly now: Date;
  readonly slackClient: SlackClient;
  readonly database: Database;
}

async function pushCanvasToSlack(input: PushCanvasInput): Promise<SyncChannelCanvasOutcome> {
  const { binding, title, markdown, now, slackClient, database } = input;
  try {
    if (!binding.canvasId) {
      const created = await slackClient.canvasesCreate({
        title,
        documentContent: { type: 'markdown', markdown },
      });
      await updateChannelBindingCanvasId(
        binding.organizationId,
        binding.id,
        created.canvasId,
        database,
      );
      return {
        status: 'created',
        canvasId: created.canvasId,
        reason: null,
        syncedAt: now.toISOString(),
        markdown,
      };
    }
    await slackClient.canvasesEdit({
      canvasId: binding.canvasId,
      changes: [{ operation: 'replace', documentContent: { type: 'markdown', markdown } }],
    });
    return {
      status: 'updated',
      canvasId: binding.canvasId,
      reason: null,
      syncedAt: now.toISOString(),
      markdown,
    };
  } catch (error) {
    mapCanvasSlackError(error);
  }
}

/**
 * Create or update the single pinned read-only Canvas for a bound Slack channel.
 *
 * @remarks
 * Strictly outbound: updates Slack via `canvases.create` or `canvases.edit` and persists only
 * `canvasId` on `slack_channel_binding`. No work-object tables are ever modified.
 *
 * @throws {ProductRequiredError} When the organization lacks an active Paid `shared_work` entitlement.
 * @throws {BillingGraceExpiredError} When the organization's payment grace period expired.
 */
export async function syncChannelCanvas(
  input: SyncChannelCanvasInput,
  deps: SyncChannelCanvasDeps = {},
): Promise<SyncChannelCanvasOutcome> {
  const database = deps.database ?? db;
  const now = input.now ?? new Date();
  const binding = await getChannelBindingForChannel(
    input.organizationId,
    input.teamId,
    input.channelId,
    database,
  );
  if (!binding) return skippedOutcome('target_unavailable', null, now);
  if (!binding.canvasEnabled) return skippedOutcome('canvas_disabled', binding.canvasId, now);

  await assertSlackFeatureAllowed(input.organizationId, 'channel_canvases', database);

  const loadSnapshot = deps.loadSnapshot ?? loadWorkObjectCanvasSnapshot;
  const snapshot = await loadSnapshot(binding, {
    ...(input.webOrigin ? { webOrigin: input.webOrigin } : {}),
    now,
    database,
  });
  if (!snapshot) return skippedOutcome('target_unavailable', binding.canvasId, now);

  const markdown = renderWorkObjectCanvasMarkdown(snapshot);
  const title =
    `${vocabSingular(snapshot.vocabulary, snapshot.targetKind)}: ${sanitizeMarkdownText(snapshot.targetName)}`.slice(
      0,
      250,
    );
  const slackClient =
    deps.slackClient ??
    (await resolveSlackBotClientForOrg(binding.organizationId, binding.teamId, database));

  return pushCanvasToSlack({ binding, title, markdown, now, slackClient, database });
}
