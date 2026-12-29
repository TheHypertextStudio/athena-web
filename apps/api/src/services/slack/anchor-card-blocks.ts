/**
 * `@docket/api` — Block Kit rendering, hashing, and signed HMAC controls for Live Anchor Cards.
 *
 * @remarks
 * Reuses the exact `BETTER_AUTH_SECRET` HMAC-SHA256 signing contract from
 * `external-agent-control-token.ts` while keeping Slack card actions isolated from Athena agent
 * control payloads.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { actor, db, task, team, type Database } from '@docket/db';
import type { SlackBlock } from '@docket/integrations';
import type { WorkStatusCategory } from '@docket/work/work-status-contract';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { env } from '../../env';
import { webAppOrigin } from '../../lib/github-app';
import { sanitizeSlackMrkdwn } from '../../lib/slack-untrusted';
import { loadStatusSets } from '../../lib/work-status';

/** Expiration lifetime for signed Anchor Card overflow control tokens (7 days). */
export const ANCHOR_CARD_CONTROL_TTL_MS = 7 * 24 * 60 * 60_000;

/** Slack's hard character limit for `overflow.options[].value`. */
export const SLACK_OVERFLOW_VALUE_MAX_LENGTH = 75;

const COMPACT_TOKEN_PREFIX = 'v1';

const ACTION_CODE_BY_KIND: Readonly<Record<AnchorCardActionKind, string>> = {
  assign_to_me: 'a',
  change_status: 's',
  add_to_today: 't',
  start_timer: 'm',
};

const ACTION_KIND_BY_CODE: Readonly<Record<string, AnchorCardActionKind>> = {
  a: 'assign_to_me',
  s: 'change_status',
  t: 'add_to_today',
  m: 'start_timer',
};

const anchorCardControlSchema = z.object({
  kind: z.enum(['assign_to_me', 'change_status', 'add_to_today', 'start_timer']),
  organizationId: z.string().min(1),
  taskId: z.string().min(1),
  teamId: z.string().min(1),
  channelId: z.string().min(1),
  sourceMessageTs: z.string().min(1),
  targetState: z.string().min(1).optional(),
});

/** Action kinds exposed in the Anchor Card overflow menu. */
export type AnchorCardActionKind = z.infer<typeof anchorCardControlSchema>['kind'];

/** Verified payload carried inside a signed Anchor Card overflow control token. */
export type AnchorCardControl = z.infer<typeof anchorCardControlSchema>;

/** Context fields bound into compact overflow-menu HMAC tokens (looked up from `slack_anchor_card`). */
export type AnchorCardControlContext = Omit<AnchorCardControl, 'kind' | 'targetState'>;

/** Action input bound into a compact overflow-menu HMAC token. */
export interface CompactAnchorCardControlInput extends AnchorCardControlContext {
  readonly kind: AnchorCardActionKind;
}

/** Rendered data snapshot used to build and hash one Live Anchor Card. */
export interface AnchorCardSnapshot {
  /** Docket Task ID. */
  readonly taskId: string;
  /** Short display key (for example, `DKT-142` or `ENG-4A2B1C`). */
  readonly taskKey: string;
  /** Task title. */
  readonly title: string;
  /** Workspace-defined workflow state display name (for example, `In progress`). */
  readonly stateLabel: string;
  /** Canonical workflow status category controlling the state indicator dot. */
  readonly stateCategory: WorkStatusCategory;
  /** Assignee display name, or `null` when unassigned. */
  readonly assigneeName: string | null;
  /** Formatted target date label (for example, `Due Jan 8`), or `null` when unset. */
  readonly targetDateLabel: string | null;
  /** Canonical Docket URL opened by the `Open in Docket` button. */
  readonly openUrl: string;
  /** Optional concise one-line receipt shown when the Task completes. */
  readonly completionReceipt?: string | null;
}

/** Signed control tokens attached to the Anchor Card overflow menu options. */
export interface AnchorCardControlTokens {
  readonly assignToMe: string;
  readonly changeStatus: string;
  readonly addToToday: string;
  readonly startTimer: string;
}

/** Reference passed to snapshot loader callbacks during card sync flushes. */
export interface AnchorCardSnapshotRef {
  readonly organizationId: string;
  readonly taskId: string;
}

interface SlackTextObject {
  readonly type: 'plain_text' | 'mrkdwn';
  readonly text: string;
}

interface SlackOverflowOption {
  readonly text: SlackTextObject;
  readonly value: string;
}

function controlSecret(): string {
  const value = env.BETTER_AUTH_SECRET || process.env['BETTER_AUTH_SECRET'];
  if (!value) {
    throw new TypeError('BETTER_AUTH_SECRET is required for Slack Anchor Card controls.');
  }
  return value;
}

function signBody(body: string): string {
  return createHmac('sha256', controlSecret()).update(body).digest('base64url');
}

/**
 * Sign one expiring Slack Anchor Card control token using `BETTER_AUTH_SECRET`.
 *
 * @param input - Scoped action kind, org, task, and Slack message identifiers.
 * @param nowMs - Reference epoch milliseconds (defaults to `Date.now()`).
 * @returns Opaque `base64url(payload).base64url(hmac)` token string.
 */
export function signAnchorCardControl(
  input: AnchorCardControl,
  nowMs: number = Date.now(),
): string {
  const body = Buffer.from(
    JSON.stringify({ ...input, exp: nowMs + ANCHOR_CARD_CONTROL_TTL_MS }),
    'utf8',
  ).toString('base64url');
  return `${body}.${signBody(body)}`;
}

/**
 * Verify and decode a signed Anchor Card control token.
 *
 * @param token - Raw control value echoed back by Slack.
 * @param nowMs - Reference epoch milliseconds (defaults to `Date.now()`).
 * @returns Decoded {@link AnchorCardControl} when signature and expiry are valid, else `null`.
 */
export function verifyAnchorCardControl(
  token: string,
  nowMs: number = Date.now(),
): AnchorCardControl | null {
  const [body, supplied] = token.split('.');
  if (!body || !supplied) return null;
  const expected = signBody(body);
  const suppliedBuffer = Buffer.from(supplied, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  if (
    suppliedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(suppliedBuffer, expectedBuffer)
  ) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as unknown;
    const timed = z.object({ exp: z.number() }).and(anchorCardControlSchema).safeParse(decoded);
    if (!timed.success || timed.data.exp < nowMs) return null;
    const { exp: _exp, ...control } = timed.data;
    return control;
  } catch {
    return null;
  }
}

function signCompactBody(code: string, exp36: string, context: AnchorCardControlContext): string {
  const canonical = [
    COMPACT_TOKEN_PREFIX,
    code,
    exp36,
    context.organizationId,
    context.taskId,
    context.teamId,
    context.channelId,
    context.sourceMessageTs,
  ].join('|');
  return signBody(canonical);
}

/** Return `true` when `token` uses the compact overflow-menu token format (`v1.<code>.<exp>.<sig>`). */
export function isCompactAnchorCardControlToken(token: string): boolean {
  return token.startsWith(`${COMPACT_TOKEN_PREFIX}.`);
}

/**
 * Sign a compact expiring overflow-menu token (`<= 56` chars, full 256-bit HMAC-SHA256).
 *
 * @remarks
 * Slack caps `overflow.options[].value` at 75 characters, which cannot fit raw Docket IDs plus
 * an HMAC. The signature binds `(org, task, team, channel, sourceMessageTs, kind, exp)`; the
 * handler reloads those identifiers from `slack_anchor_card` using Slack's signed `message.ts`.
 */
export function signCompactAnchorCardControl(
  input: CompactAnchorCardControlInput,
  nowMs: number = Date.now(),
): string {
  const code = ACTION_CODE_BY_KIND[input.kind];
  const expSec = Math.floor((nowMs + ANCHOR_CARD_CONTROL_TTL_MS) / 1000);
  const exp36 = expSec.toString(36);
  const signature = signCompactBody(code, exp36, input);
  return `${COMPACT_TOKEN_PREFIX}.${code}.${exp36}.${signature}`;
}

interface ParsedCompactToken {
  readonly code: string;
  readonly kind: AnchorCardActionKind;
  readonly exp36: string;
  readonly supplied: string;
}

function parseCompactToken(token: string, nowMs: number): ParsedCompactToken | null {
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [prefix, code, exp36, supplied] = parts;
  if (prefix !== COMPACT_TOKEN_PREFIX || !code || !exp36 || !supplied) return null;
  const kind = ACTION_KIND_BY_CODE[code];
  if (!kind || !/^[0-9a-z]+$/.test(exp36)) return null;
  const expSec = Number.parseInt(exp36, 36);
  if (!Number.isFinite(expSec) || expSec * 1000 < nowMs) return null;
  return { code, kind, exp36, supplied };
}

/**
 * Verify a compact overflow-menu token against its bound `slack_anchor_card` context.
 *
 * @param token - Raw `v1.<code>.<exp36>.<sig>` value echoed by Slack.
 * @param context - Persisted org, task, team, channel, and source message IDs for the card.
 * @param nowMs - Reference epoch milliseconds (defaults to `Date.now()`).
 * @returns Verified {@link AnchorCardControl} when authentic and unexpired, else `null`.
 */
export function verifyCompactAnchorCardControl(
  token: string,
  context: AnchorCardControlContext,
  nowMs: number = Date.now(),
): AnchorCardControl | null {
  const parsed = parseCompactToken(token, nowMs);
  if (!parsed) return null;
  const expected = signCompactBody(parsed.code, parsed.exp36, context);
  const suppliedBuffer = Buffer.from(parsed.supplied, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  if (
    suppliedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(suppliedBuffer, expectedBuffer)
  ) {
    return null;
  }
  return { ...context, kind: parsed.kind };
}

/** Build all four compact (`<= 75` char) overflow-menu control tokens for one Anchor Card. */
export function buildAnchorCardControlTokens(
  input: AnchorCardControlContext,
  nowMs: number = Date.now(),
): AnchorCardControlTokens {
  return {
    assignToMe: signCompactAnchorCardControl({ ...input, kind: 'assign_to_me' }, nowMs),
    changeStatus: signCompactAnchorCardControl({ ...input, kind: 'change_status' }, nowMs),
    addToToday: signCompactAnchorCardControl({ ...input, kind: 'add_to_today' }, nowMs),
    startTimer: signCompactAnchorCardControl({ ...input, kind: 'start_timer' }, nowMs),
  };
}

function stateIndicator(category: WorkStatusCategory): string {
  switch (category) {
    case 'completed':
      return '●';
    case 'started':
      return '◐';
    case 'unstarted':
      return '○';
    case 'backlog':
      return '◌';
    case 'canceled':
      return '×';
  }
}

function formatMetaLine(snapshot: AnchorCardSnapshot): string {
  const segments = [
    `${stateIndicator(snapshot.stateCategory)} ${sanitizeSlackMrkdwn(snapshot.stateLabel)}`,
    snapshot.assigneeName
      ? `Assigned to ${sanitizeSlackMrkdwn(snapshot.assigneeName)}`
      : 'Unassigned',
  ];
  if (snapshot.targetDateLabel) {
    segments.push(sanitizeSlackMrkdwn(snapshot.targetDateLabel));
  }
  return segments.join(' · ');
}

function overflowOption(label: string, value: string): SlackOverflowOption {
  if (value.length > SLACK_OVERFLOW_VALUE_MAX_LENGTH) {
    throw new RangeError(
      `Slack overflow option value exceeds ${SLACK_OVERFLOW_VALUE_MAX_LENGTH} characters (${value.length}).`,
    );
  }
  return {
    text: { type: 'plain_text', text: label },
    value,
  };
}

/**
 * Compute a deterministic SHA-256 digest of the rendered Anchor Card state to skip no-op edits.
 *
 * @param snapshot - Rendered card snapshot fields.
 * @returns Lowercase hex SHA-256 digest.
 */
export function computeAnchorCardStateHash(snapshot: AnchorCardSnapshot): string {
  const canonical = JSON.stringify({
    taskKey: snapshot.taskKey,
    title: snapshot.title,
    stateLabel: snapshot.stateLabel,
    stateCategory: snapshot.stateCategory,
    assigneeName: snapshot.assigneeName,
    targetDateLabel: snapshot.targetDateLabel,
    openUrl: snapshot.openUrl,
    completionReceipt: snapshot.completionReceipt ?? null,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Format a compact plain-text fallback summary for Slack notifications and screen readers.
 *
 * @param snapshot - Rendered card snapshot fields.
 * @returns One-line plain summary string.
 */
export function formatAnchorCardFallbackText(snapshot: AnchorCardSnapshot): string {
  const header = `${snapshot.taskKey} · ${snapshot.title}`;
  const details = [
    snapshot.stateLabel,
    snapshot.assigneeName ? `Assigned to ${snapshot.assigneeName}` : 'Unassigned',
    snapshot.targetDateLabel,
  ].filter((part): part is string => Boolean(part));
  return `${header} — ${details.join(' · ')}`;
}

/**
 * Build Slack Block Kit blocks for a compact Live Anchor Card.
 *
 * @param snapshot - Current canonical Task display fields.
 * @param controlTokens - Signed HMAC tokens for the compact overflow menu actions.
 * @returns Ordered Slack Block Kit array ready for `chat.postMessage` or `chat.update`.
 */
export function buildAnchorCardBlocks(
  snapshot: AnchorCardSnapshot,
  controlTokens: AnchorCardControlTokens,
): SlackBlock[] {
  const titleText = `*${sanitizeSlackMrkdwn(snapshot.taskKey)} · ${sanitizeSlackMrkdwn(snapshot.title)}*`;
  const blocks: SlackBlock[] = [
    {
      type: 'section',
      block_id: 'docket_anchor_card_header',
      text: { type: 'mrkdwn', text: titleText },
    },
    {
      type: 'context',
      block_id: 'docket_anchor_card_meta',
      elements: [{ type: 'mrkdwn', text: formatMetaLine(snapshot) }],
    },
  ];

  const receipt = snapshot.completionReceipt?.trim();
  if (receipt && snapshot.stateCategory === 'completed') {
    blocks.push({
      type: 'context',
      block_id: 'docket_anchor_card_receipt',
      elements: [{ type: 'mrkdwn', text: sanitizeSlackMrkdwn(receipt) }],
    });
  }

  blocks.push({
    type: 'actions',
    block_id: 'docket_anchor_card_actions',
    elements: [
      {
        type: 'button',
        action_id: 'docket_open_task',
        text: { type: 'plain_text', text: 'Open in Docket' },
        url: snapshot.openUrl,
      },
      {
        type: 'overflow',
        action_id: 'docket_anchor_card_overflow',
        options: [
          overflowOption('Assign to me', controlTokens.assignToMe),
          overflowOption('Change status', controlTokens.changeStatus),
          overflowOption('Add to Today', controlTokens.addToToday),
          overflowOption('Start timer', controlTokens.startTimer),
        ],
      },
    ],
  });

  return blocks;
}

function formatDueDateLabel(dueDate: Date | null): string | null {
  if (!dueDate) return null;
  const formatted = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(dueDate);
  return `Due ${formatted}`;
}

function taskDisplayKey(teamKey: string, taskId: string): string {
  return `${teamKey}-${taskId.slice(-6).toUpperCase()}`;
}

function taskOpenUrl(organizationId: string, taskId: string): string {
  const origin = webAppOrigin().replace(/\/$/, '');
  return `${origin}/orgs/${organizationId}/tasks/${taskId}`;
}

/**
 * Load the canonical Anchor Card snapshot for a Task directly from Postgres.
 *
 * @param ref - Organization and Task identifiers.
 * @param database - Optional Drizzle database handle.
 * @returns Snapshot fields when the task exists and is unarchived, else `null`.
 */
export async function loadAnchorCardSnapshot(
  ref: AnchorCardSnapshotRef,
  database: Database = db,
): Promise<AnchorCardSnapshot | null> {
  const [row] = await database
    .select({
      taskId: task.id,
      title: task.title,
      state: task.state,
      statusId: task.statusId,
      teamId: task.teamId,
      teamKey: team.key,
      assigneeName: actor.displayName,
      dueDate: task.dueDate,
    })
    .from(task)
    .innerJoin(team, eq(team.id, task.teamId))
    .leftJoin(actor, eq(actor.id, task.assigneeId))
    .where(
      and(
        eq(task.id, ref.taskId),
        eq(task.organizationId, ref.organizationId),
        isNull(task.archivedAt),
      ),
    )
    .limit(1);
  if (!row) return null;

  const statuses = await loadStatusSets(
    ref.organizationId,
    { entityTypes: ['task'], teamIds: [row.teamId] },
    database,
  );
  const resolved = statuses.byId(row.statusId);
  return {
    taskId: row.taskId,
    taskKey: taskDisplayKey(row.teamKey, row.taskId),
    title: row.title,
    stateLabel: resolved?.name ?? row.state,
    stateCategory: resolved?.category ?? 'unstarted',
    assigneeName: row.assigneeName ?? null,
    targetDateLabel: formatDueDateLabel(row.dueDate),
    openUrl: taskOpenUrl(ref.organizationId, row.taskId),
  };
}
