/**
 * `@docket/api` — permission-safe Slack link unfurling with inline signed work actions.
 *
 * @remarks
 * Parses canonical Docket URLs for Tasks, Projects, Cycles, Initiatives, Programs, Milestones,
 * Deliverables, and Views. Before publishing a channel-visible unfurl via `chat.unfurl`, the
 * resolver verifies that the target record belongs to a shared organization linked to the Slack
 * workspace, respects any channel binding org boundary, and satisfies record visibility rules.
 * Private, personal-workspace, missing, and cross-workspace URLs fall back strictly to a
 * user-scoped ephemeral preview with neutral copy and zero leakage of title, owner, or org name.
 */
import { db, integration, slackChannelBinding, type Database } from '@docket/db';
import type {
  ActionsBlockElement,
  SlackBlock,
  SlackClient,
  SlackUnfurlPayload,
} from '@docket/integrations';
import { and, eq, sql } from 'drizzle-orm';

import { webAppOrigin } from '../../lib/github-app';
import { sanitizeSlackMrkdwn, stripSlackControlTokens } from '../../lib/slack-untrusted';
import { recordLinkedDiscussion, safePermalink } from './activity-links';
import { loadSlackOrgSettingsView } from './presence-settings';
import {
  handleUnfurlAction,
  signUnfurlActionToken,
  verifyUnfurlActionToken,
  type HandleUnfurlActionInput,
  type HandleUnfurlActionResult,
  type UnfurlActionKind,
  type UnfurlActionTokenPayload,
} from './unfurl-actions';
import {
  resolvePublicCard,
  type DocketUnfurlKind,
  type ParsedDocketUrl,
  type ResolvedPublicCard,
  type UnfurlLookupContext,
} from './unfurl-resolvers';

export {
  handleUnfurlAction,
  signUnfurlActionToken,
  verifyUnfurlActionToken,
  type DocketUnfurlKind,
  type HandleUnfurlActionInput,
  type HandleUnfurlActionResult,
  type ParsedDocketUrl,
  type UnfurlActionKind,
  type UnfurlActionTokenPayload,
};

const SEGMENT_SAFE_PATTERN = /^[A-Za-z0-9._-]+$/;

const DIRECT_SECTION_KINDS: Readonly<Record<string, DocketUnfurlKind>> = {
  tasks: 'task',
  projects: 'project',
  cycles: 'cycle',
  initiatives: 'initiative',
  programs: 'program',
  milestones: 'milestone',
  deliverables: 'deliverable',
  views: 'view',
};

/** Block Kit `action_id` map used for inline unfurl controls. */
export const UNFURL_ACTION_IDS: Readonly<Record<UnfurlActionKind | 'open', string>> = {
  assign_to_me: 'docket_unfurl_assign_to_me',
  change_status: 'docket_unfurl_change_status',
  add_to_today: 'docket_unfurl_add_to_today',
  start_timer: 'docket_unfurl_start_timer',
  open: 'docket_unfurl_open',
};

/** Input to {@link handleSlackLinkShared}. */
export interface HandleSlackLinkSharedInput {
  readonly teamId: string;
  readonly channelId: string;
  readonly messageTs: string;
  readonly slackUserId: string;
  readonly urls: readonly string[];
  readonly client: SlackClient;
  readonly channelName?: string | null;
  readonly messageText?: string | null;
  readonly permalink?: string | null;
  readonly allowedHosts?: readonly string[];
  readonly recordActivityLinks?: boolean;
  readonly database?: Database;
  readonly nowMs?: number;
}

/** Structured outcome returned by {@link handleSlackLinkShared}. */
export interface HandleSlackLinkSharedResult {
  readonly publicUrls: readonly string[];
  readonly privateUrls: readonly string[];
  readonly ignoredUrls: readonly string[];
}

/**
 * Exact neutral copy for private, personal-workspace, missing, or cross-workspace unfurl previews.
 *
 * @param kind - Record kind inferred from the pasted URL structure.
 * @returns Neutral user-scoped copy revealing zero title, owner, status, or org metadata.
 */
export function formatPrivateUnfurlCopy(kind: DocketUnfurlKind): string {
  return `This link points to a private Docket ${kind}. Only you can see this preview.`;
}

function defaultAllowedHosts(): ReadonlySet<string> {
  try {
    return new Set([new URL(webAppOrigin()).hostname.toLowerCase()]);
  } catch {
    return new Set();
  }
}

function isSafeSegment(segment: string | undefined): segment is string {
  return Boolean(segment && segment.length <= 128 && SEGMENT_SAFE_PATTERN.test(segment));
}

function matchNestedSegment(
  orgId: string,
  section: string,
  segments: readonly string[],
): Omit<ParsedDocketUrl, 'url'> | null {
  const id = segments[3];
  const nestedId = segments[5];
  if (
    section === 'projects' &&
    segments.length === 6 &&
    segments[4] === 'milestones' &&
    isSafeSegment(id) &&
    isSafeSegment(nestedId)
  ) {
    return { kind: 'milestone', orgId, projectId: id, id: nestedId };
  }
  const deliverableId = segments[4];
  if (
    section === 'library' &&
    segments.length === 5 &&
    (id === 'deliverable' || id === 'deliverables') &&
    isSafeSegment(deliverableId)
  ) {
    return { kind: 'deliverable', orgId, id: deliverableId };
  }
  return null;
}

function matchPathSegments(
  segments: readonly string[],
  searchParams: URLSearchParams,
): Omit<ParsedDocketUrl, 'url'> | null {
  if (segments[0] !== 'orgs' || !isSafeSegment(segments[1])) return null;
  const orgId = segments[1];
  const section = segments[2] ?? '';
  if (segments.length === 4 && isSafeSegment(segments[3])) {
    const kind = DIRECT_SECTION_KINDS[section];
    return kind ? { kind, orgId, id: segments[3] } : null;
  }
  if (section === 'views' && segments.length === 3) {
    const viewId = searchParams.get('viewId') ?? searchParams.get('view') ?? undefined;
    return isSafeSegment(viewId) ? { kind: 'view', orgId, id: viewId } : null;
  }
  return matchNestedSegment(orgId, section, segments);
}

/**
 * Parse canonical Docket URLs for all eight unfurlable record kinds, ignoring non-Docket or
 * malformed URLs.
 *
 * @param urls - Raw URLs extracted from a Slack `link_shared` event.
 * @param allowedHosts - Optional hostname allowlist (defaults to the configured web app origin).
 * @returns Deduplicated parsed Docket URL targets in input order.
 */
export function parseDocketUrls(
  urls: readonly string[],
  allowedHosts?: readonly string[],
): ParsedDocketUrl[] {
  const hostSet = allowedHosts
    ? new Set(allowedHosts.map((host) => host.trim().toLowerCase()).filter(Boolean))
    : defaultAllowedHosts();
  const seen = new Set<string>();
  const results: ParsedDocketUrl[] = [];

  for (const raw of urls) {
    if (seen.has(raw)) continue;
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
    if (parsed.username !== '' || parsed.password !== '') continue;
    if (!hostSet.has(parsed.hostname.toLowerCase())) continue;
    const segments = parsed.pathname.split('/').filter((segment) => segment.length > 0);
    const match = matchPathSegments(segments, parsed.searchParams);
    if (!match) continue;
    seen.add(raw);
    results.push({ url: raw, ...match });
  }
  return results;
}

function signTaskAction(
  card: ResolvedPublicCard,
  ctx: UnfurlLookupContext,
  kind: UnfurlActionKind,
): string {
  return signUnfurlActionToken(
    {
      kind,
      organizationId: card.orgId,
      recordKind: 'task',
      recordId: card.recordId,
      slackTeamId: ctx.teamId,
      channelId: ctx.channelId,
      messageTs: ctx.messageTs,
    },
    ctx.nowMs,
  );
}

function buildTaskActionElements(
  card: ResolvedPublicCard,
  ctx: UnfurlLookupContext,
): ActionsBlockElement[] {
  const elements: ActionsBlockElement[] = [
    {
      type: 'button',
      text: { type: 'plain_text', text: 'Assign to me' },
      action_id: UNFURL_ACTION_IDS.assign_to_me,
      value: signTaskAction(card, ctx, 'assign_to_me'),
    },
  ];
  if (card.statusOptions && card.statusOptions.length > 0) {
    const token = signTaskAction(card, ctx, 'change_status');
    elements.push({
      type: 'static_select',
      placeholder: { type: 'plain_text', text: 'Change status' },
      action_id: UNFURL_ACTION_IDS.change_status,
      options: card.statusOptions.map((option) => ({
        text: { type: 'plain_text', text: option.name.slice(0, 75) },
        value: JSON.stringify({ token, statusKey: option.key }),
      })),
    });
  }
  elements.push(
    {
      type: 'button',
      text: { type: 'plain_text', text: 'Add to Today' },
      action_id: UNFURL_ACTION_IDS.add_to_today,
      value: signTaskAction(card, ctx, 'add_to_today'),
    },
    {
      type: 'button',
      text: { type: 'plain_text', text: 'Start timer' },
      action_id: UNFURL_ACTION_IDS.start_timer,
      value: signTaskAction(card, ctx, 'start_timer'),
    },
  );
  return elements;
}

function buildPublicUnfurlPayload(
  card: ResolvedPublicCard,
  url: string,
  ctx: UnfurlLookupContext,
): SlackUnfurlPayload {
  const safeTitle = sanitizeSlackMrkdwn(card.title);
  const safeType = sanitizeSlackMrkdwn(card.typeLabel);
  const metaParts = [
    card.badge ? sanitizeSlackMrkdwn(card.badge) : null,
    card.ownerName ? `Owner: ${sanitizeSlackMrkdwn(card.ownerName)}` : null,
    card.targetDate ? `Target: ${card.targetDate}` : null,
    card.parentContext ? sanitizeSlackMrkdwn(card.parentContext) : null,
  ].filter((part): part is string => part !== null);

  const blocks: SlackBlock[] = [
    {
      type: 'section',
      text: { type: 'mrkdwn', text: `*${safeType} · ${card.identifier}*\n<${url}|${safeTitle}>` },
    },
  ];
  if (metaParts.length > 0) {
    blocks.push({
      type: 'context',
      elements: [{ type: 'mrkdwn', text: metaParts.join(' · ') }],
    });
  }

  const elements = card.kind === 'task' ? buildTaskActionElements(card, ctx) : [];
  elements.push({
    type: 'button',
    text: { type: 'plain_text', text: 'Open in Docket' },
    action_id: UNFURL_ACTION_IDS.open,
    url,
  });
  blocks.push({ type: 'actions', elements });

  return {
    blocks,
    fallback: `${stripSlackControlTokens(card.typeLabel)} · ${card.identifier} · ${stripSlackControlTokens(card.title)}`,
  };
}

function buildPrivateEphemeralBlocks(target: ParsedDocketUrl): SlackBlock[] {
  return [
    {
      type: 'section',
      text: { type: 'mrkdwn', text: formatPrivateUnfurlCopy(target.kind) },
      accessory: {
        type: 'button',
        text: { type: 'plain_text', text: 'Open in Docket' },
        action_id: UNFURL_ACTION_IDS.open,
        url: target.url,
      },
    },
  ];
}

async function loadUnfurlContext(input: HandleSlackLinkSharedInput): Promise<UnfurlLookupContext> {
  const database = input.database ?? db;
  const [connectedIntegrations, bindingRows] = await Promise.all([
    database
      .select({ id: integration.id, organizationId: integration.organizationId })
      .from(integration)
      .where(
        and(
          eq(integration.provider, 'slack'),
          eq(integration.status, 'connected'),
          sql`${integration.connection}->>'externalWorkspaceId' = ${input.teamId}`,
        ),
      ),
    database
      .select({ organizationId: slackChannelBinding.organizationId })
      .from(slackChannelBinding)
      .where(
        and(
          eq(slackChannelBinding.teamId, input.teamId),
          eq(slackChannelBinding.channelId, input.channelId),
        ),
      )
      .limit(1),
  ]);

  const linkedOrgIds = new Set<string>();
  const integrationIdByOrgId = new Map<string, string>();
  for (const row of connectedIntegrations) {
    linkedOrgIds.add(row.organizationId);
    if (!integrationIdByOrgId.has(row.organizationId)) {
      integrationIdByOrgId.set(row.organizationId, row.id);
    }
  }
  return {
    teamId: input.teamId,
    channelId: input.channelId,
    messageTs: input.messageTs,
    nowMs: input.nowMs ?? Date.now(),
    linkedOrgIds,
    integrationIdByOrgId,
    bindingOrgId: bindingRows[0]?.organizationId ?? null,
    database,
  };
}

function shouldRecordLink(
  input: HandleSlackLinkSharedInput,
  target: ParsedDocketUrl,
  ctx: UnfurlLookupContext,
): boolean {
  if (!input.recordActivityLinks || target.kind !== 'task') return false;
  if (!ctx.linkedOrgIds.has(target.orgId)) return false;
  return !ctx.bindingOrgId || ctx.bindingOrgId === target.orgId;
}

/** Whether the organization's "Link previews" switch allows Docket to answer a pasted link. */
async function previewsEnabled(orgId: string, ctx: UnfurlLookupContext): Promise<boolean> {
  if (!ctx.linkedOrgIds.has(orgId)) return true;
  const view = await loadSlackOrgSettingsView(orgId, ctx.database);
  return view.settings.publicUnfurlEnabled;
}

/**
 * Handle a Slack `link_shared` event with strict workspace and record visibility checks.
 *
 * @param input - Shared URLs, Slack message identifiers, and API client.
 * @returns Partitioned URL lists showing which links received public unfurls vs ephemeral previews.
 */
export async function handleSlackLinkShared(
  input: HandleSlackLinkSharedInput,
): Promise<HandleSlackLinkSharedResult> {
  const parsedTargets = parseDocketUrls(input.urls, input.allowedHosts);
  const parsedUrlSet = new Set(parsedTargets.map((target) => target.url));
  const ignoredUrls = input.urls.filter((url) => !parsedUrlSet.has(url));
  if (parsedTargets.length === 0) {
    return { publicUrls: [], privateUrls: [], ignoredUrls };
  }

  const ctx = await loadUnfurlContext(input);
  const publicUnfurls: Record<string, SlackUnfurlPayload> = {};
  const publicUrls: string[] = [];
  const privateUrls: string[] = [];

  for (const target of parsedTargets) {
    if (!(await previewsEnabled(target.orgId, ctx))) continue;
    const card = await resolvePublicCard(target, ctx);
    if (card) {
      publicUnfurls[target.url] = buildPublicUnfurlPayload(card, target.url, ctx);
      publicUrls.push(target.url);
    } else {
      privateUrls.push(target.url);
      await input.client.chatPostEphemeral({
        channel: input.channelId,
        user: input.slackUserId,
        text: formatPrivateUnfurlCopy(target.kind),
        blocks: buildPrivateEphemeralBlocks(target),
      });
    }
    if (shouldRecordLink(input, target, ctx)) {
      await recordLinkedDiscussion(
        {
          organizationId: target.orgId,
          entityId: target.id,
          entityKind: 'work_item',
          source: 'slack',
          integrationId: ctx.integrationIdByOrgId.get(target.orgId) ?? null,
          workspaceOrGuildId: input.teamId,
          channelId: input.channelId,
          channelName: input.channelName ?? null,
          externalMessageId: input.messageTs,
          permalink: safePermalink(input.permalink),
          authorExternalId: input.slackUserId,
          text: input.messageText ?? 'Shared link to task in Slack.',
          occurredAt: new Date(ctx.nowMs),
          kind: 'mention',
        },
        ctx.database,
      );
    }
  }

  if (publicUrls.length > 0) {
    await input.client.chatUnfurl({
      channel: input.channelId,
      ts: input.messageTs,
      unfurls: publicUnfurls,
    });
  }
  return { publicUrls, privateUrls, ignoredUrls };
}
