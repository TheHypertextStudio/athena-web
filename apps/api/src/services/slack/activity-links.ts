/**
 * `@docket/api` — durable, deduplicated Slack and Discord linked discussions for Task Activity.
 *
 * @remarks
 * Projects explicitly correlated Slack (`link_shared`, bound-thread replies) and Discord mention
 * events stored in the canonical `event` table into entity Activity histories. Records match only
 * durable `docketEntityId` associations (`entity_association = 'matched'`) — never title-only
 * matches — enforce workspace/source visibility before pagination, deduplicate retries, and label
 * every entry explicitly as `related_discussion` without implying delegation, ownership,
 * causation, or completion.
 */
import {
  actor,
  db,
  event,
  integration,
  slackChannelBinding,
  type Database,
  type EventDetail,
} from '@docket/db';
import type {
  RelatedDiscussionAuthorKind,
  RelatedDiscussionSource,
} from '@docket/connections/activity-contract';
import type { ActorRef, CanonicalEntityKind, EntityRef } from '@docket/connections/event-contract';
import { ActorId } from '@docket/identity-access/ids';
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';

import { stripSlackControlTokens } from '../../lib/slack-untrusted';

/** Supported source systems for external related-discussion entries. */
export const RELATED_DISCUSSION_SOURCES: readonly RelatedDiscussionSource[] = ['slack', 'discord'];

/** Maximum excerpt length projected into a Task Activity related-discussion entry. */
export const MAX_DISCUSSION_EXCERPT_CHARS = 500;

const DISCUSSION_EVENT_KINDS = ['mention', 'message', 'comment'] as const;

/** Input for durably recording one Slack or Discord linked discussion reference. */
export interface RecordLinkedDiscussionInput {
  /** Owning organization id for the referenced Docket entity. */
  readonly organizationId: string;
  /** Durable target Docket entity id (never a title match). */
  readonly entityId: string;
  /** Canonical entity kind of the target (defaults to `'work_item'`). */
  readonly entityKind?: CanonicalEntityKind;
  /** Connected chat source. */
  readonly source: RelatedDiscussionSource;
  /** Integration row id that received the message, when known. */
  readonly integrationId?: string | null;
  /** Slack workspace (`T…`) or Discord guild id, when known. */
  readonly workspaceOrGuildId?: string | null;
  /** Native channel identifier. */
  readonly channelId: string;
  /** Display channel name without leading `#`, when known. */
  readonly channelName?: string | null;
  /** Thread root timestamp or identifier, when inside a thread. */
  readonly threadTs?: string | null;
  /** Native message timestamp or id (part of the retry dedupe key). */
  readonly externalMessageId: string;
  /** Canonical external permalink back to the message/thread. */
  readonly permalink?: string | null;
  /** Author's native id in Slack or Discord. */
  readonly authorExternalId: string;
  /** Author's display name from the source, when known. */
  readonly authorDisplayName?: string | null;
  /** Author's avatar URL from the source, when known. */
  readonly authorAvatarUrl?: string | null;
  /** Resolved Docket actor id when the speaker maps to one. */
  readonly authorDocketActorId?: string | null;
  /** Message text snapshot stored as an untrusted, sanitized excerpt. */
  readonly text: string;
  /** Source timestamp when the message was posted. */
  readonly occurredAt: Date;
  /** Canonical event verb (defaults to `'mention'`). */
  readonly kind?: 'mention' | 'message' | 'comment';
}

/** Result of {@link recordLinkedDiscussion}. */
export interface RecordLinkedDiscussionResult {
  readonly dedupeKey: string;
  readonly inserted: boolean;
  readonly eventId: string | null;
}

/** One normalized, visibility-checked related discussion row projected into Task Activity. */
export interface RelatedDiscussionRow {
  readonly id: string;
  readonly relation: 'related_discussion';
  readonly source: RelatedDiscussionSource;
  readonly integrationId: string | null;
  readonly channelId: string | null;
  readonly channelName: string | null;
  readonly authorName: string | null;
  readonly authorKind: RelatedDiscussionAuthorKind;
  readonly docketActorId: string | null;
  readonly permalink: string | null;
  readonly excerpt: string | null;
  readonly occurredAt: Date;
}

/** Parameters for reading a task's visibility-filtered related discussions. */
export interface ReadTaskRelatedDiscussionsInput {
  /** Task organization boundary. */
  readonly orgId: string;
  /** Durable target task id. */
  readonly taskId: string;
  /** Whether the caller is permitted to view the target task. */
  readonly canViewTask: boolean;
  /** Optional SQL cursor predicate applied to `(event.occurredAt, event.id)`. */
  readonly after?: SQL | undefined;
  /** Maximum rows to return after visibility filtering and deduplication. */
  readonly limit: number;
  /**
   * Optional per-event source-visibility check (for example, private Slack channel membership).
   * Runs strictly before pagination so restricted messages never leak titles or leave gaps.
   */
  readonly canViewSource?: (row: RelatedDiscussionCandidate) => boolean | Promise<boolean>;
  /** Optional database or transaction handle. */
  readonly database?: Database;
}

/** Raw event candidate passed to optional `canViewSource` visibility hooks. */
export interface RelatedDiscussionCandidate {
  readonly id: string;
  readonly organizationId: string;
  readonly sourceSystem: RelatedDiscussionSource;
  readonly integrationId: string | null;
  readonly channelId: string | null;
  readonly teamOrGuildId: string | null;
  readonly permalink: string | null;
}

/** Validate an external permalink, permitting only credential-free `http:`/`https:` URLs. */
export function safePermalink(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username !== '' || parsed.password !== '') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Extract a display channel name (without leading `#`) when stored inside an event title. */
export function extractSlackChannelName(
  title: string | null | undefined,
  summary: string | null | undefined,
): string | null {
  for (const candidate of [title, summary]) {
    if (!candidate) continue;
    const match = /#([a-z0-9][a-z0-9._-]{0,79})/i.exec(candidate);
    if (match?.[1]) return match[1];
  }
  return null;
}

/** Parameters for building a deterministic related-discussion dedupe key. */
export interface DiscussionDedupeKeyInput {
  readonly source: RelatedDiscussionSource;
  readonly workspaceOrGuildId?: string | null;
  readonly channelId: string;
  readonly externalMessageId: string;
  readonly entityId: string;
}

/** Build the deterministic per-org dedupe key for one linked message and entity pair. */
export function buildDiscussionDedupeKey(input: DiscussionDedupeKeyInput): string {
  const trimmedScope = input.workspaceOrGuildId?.trim() ?? '';
  const scope = trimmedScope.length > 0 ? trimmedScope : 'default';
  return [
    'related_discussion',
    input.source,
    scope,
    input.channelId.trim(),
    input.externalMessageId.trim(),
    input.entityId.trim(),
  ].join(':');
}

function sanitizeExcerpt(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = stripSlackControlTokens(raw).trim();
  if (cleaned.length === 0) return null;
  if (cleaned.length <= MAX_DISCUSSION_EXCERPT_CHARS) return cleaned;
  return `${cleaned.slice(0, MAX_DISCUSSION_EXCERPT_CHARS - 1).trimEnd()}…`;
}

function buildDetail(input: RecordLinkedDiscussionInput): EventDetail {
  const cleanedText = sanitizeExcerpt(input.text) ?? '';
  if (input.source === 'slack') {
    return {
      schema: 'slack.message',
      channelId: input.channelId,
      threadTs: input.threadTs ?? null,
      text: cleanedText,
      channelType: null,
    };
  }
  return {
    schema: 'discord.message',
    channelId: input.channelId,
    guildId: input.workspaceOrGuildId ?? null,
    text: cleanedText,
  };
}

function discussionTitle(
  source: RelatedDiscussionSource,
  channelName: string | null | undefined,
): string {
  const label = source === 'slack' ? 'Slack' : 'Discord';
  const normalizedChannel = channelName?.replace(/^#/, '').trim();
  if (normalizedChannel) return `Related discussion in ${label} #${normalizedChannel}`;
  return `Related discussion in ${label}`;
}

/**
 * Record one durable, deduplicated Slack or Discord linked discussion on a Docket entity.
 *
 * @param input - Explicit entity link and sanitized external message metadata.
 * @param database - Optional database or transaction handle (defaults to the API pool).
 * @returns Whether a new canonical `event` row was inserted or deduplicated.
 */
export async function recordLinkedDiscussion(
  input: RecordLinkedDiscussionInput,
  database: Database = db,
): Promise<RecordLinkedDiscussionResult> {
  const dedupeKey = buildDiscussionDedupeKey(input);
  const permalink = safePermalink(input.permalink);
  const entityKind = input.entityKind ?? 'work_item';
  const title = discussionTitle(input.source, input.channelName);
  const excerpt = sanitizeExcerpt(input.text);
  const actorRef: ActorRef = {
    source: input.source,
    externalId: input.authorExternalId,
    displayName: input.authorDisplayName ?? null,
    avatarUrl: safePermalink(input.authorAvatarUrl),
    docketActorId: input.authorDocketActorId ? ActorId.parse(input.authorDocketActorId) : null,
  };
  const entityRef: EntityRef = {
    kind: entityKind,
    source: 'docket',
    externalId: input.entityId,
    title: null,
    url: null,
    docketEntityId: input.entityId,
  };

  const inserted = await database
    .insert(event)
    .values({
      organizationId: input.organizationId,
      sourceSystem: input.source,
      integrationId: input.integrationId ?? null,
      externalUrl: permalink,
      kind: input.kind ?? 'mention',
      occurredAt: input.occurredAt,
      title,
      summary: excerpt,
      permalink,
      actor: actorRef,
      entity: entityRef,
      entityKind,
      entityAssociation: 'matched',
      docketEntityId: input.entityId,
      participants: [actorRef],
      detail: buildDetail(input),
      externalId: input.externalMessageId,
      dedupeKey,
    })
    .onConflictDoNothing({ target: [event.organizationId, event.dedupeKey] })
    .returning({ id: event.id });

  const row = inserted[0];
  return {
    dedupeKey,
    inserted: Boolean(row),
    eventId: row?.id ?? null,
  };
}

interface RawDiscussionEventRow {
  readonly id: string;
  readonly organizationId: string;
  readonly sourceSystem: string;
  readonly integrationId: string | null;
  readonly externalUrl: string | null;
  readonly permalink: string | null;
  readonly title: string;
  readonly summary: string | null;
  readonly actor: ActorRef | null;
  readonly detail: EventDetail | null;
  readonly externalId: string | null;
  readonly occurredAt: Date;
}

interface ChannelMeta {
  readonly channelId: string | null;
  readonly teamOrGuildId: string | null;
  readonly rawText: string | null;
  readonly threadTs: string | null;
}

function channelMetaOf(row: RawDiscussionEventRow): ChannelMeta {
  if (row.detail?.schema === 'slack.message') {
    return {
      channelId: row.detail.channelId,
      teamOrGuildId: null,
      rawText: row.detail.text,
      threadTs: row.detail.threadTs,
    };
  }
  if (row.detail?.schema === 'discord.message') {
    return {
      channelId: row.detail.channelId,
      teamOrGuildId: row.detail.guildId,
      rawText: row.detail.text,
      threadTs: null,
    };
  }
  return { channelId: null, teamOrGuildId: null, rawText: null, threadTs: null };
}

function logicalDedupIdentity(row: RawDiscussionEventRow): string {
  const permalink = safePermalink(row.permalink ?? row.externalUrl);
  if (permalink) return `${row.sourceSystem}:url:${permalink}`;
  const meta = channelMetaOf(row);
  if (meta.channelId && row.externalId) {
    return `${row.sourceSystem}:msg:${meta.teamOrGuildId ?? ''}:${meta.channelId}:${row.externalId}`;
  }
  return `${row.sourceSystem}:id:${row.id}`;
}

interface LoadedActorInfo {
  readonly kind: string;
  readonly displayName: string;
}

interface LoadedSourceContext {
  readonly integrationOrgById: ReadonlyMap<string, string>;
  readonly channelBindingOrgByChannel: ReadonlyMap<string, ReadonlySet<string>>;
  readonly actorById: ReadonlyMap<string, LoadedActorInfo>;
}

async function loadSourceContext(
  rows: readonly RawDiscussionEventRow[],
  orgId: string,
  database: Database,
): Promise<LoadedSourceContext> {
  const integrationIds = [
    ...new Set(rows.flatMap((row) => (row.integrationId ? [row.integrationId] : []))),
  ];
  const channelIds = [
    ...new Set(
      rows.flatMap((row) => {
        const channelId = channelMetaOf(row).channelId;
        return row.sourceSystem === 'slack' && channelId ? [channelId] : [];
      }),
    ),
  ];
  const actorIds = [
    ...new Set(rows.flatMap((row) => (row.actor?.docketActorId ? [row.actor.docketActorId] : []))),
  ];

  const [integrationRows, bindingRows, actorRows] = await Promise.all([
    integrationIds.length > 0
      ? database
          .select({ id: integration.id, organizationId: integration.organizationId })
          .from(integration)
          .where(inArray(integration.id, integrationIds))
      : Promise.resolve([]),
    channelIds.length > 0
      ? database
          .select({
            channelId: slackChannelBinding.channelId,
            organizationId: slackChannelBinding.organizationId,
          })
          .from(slackChannelBinding)
          .where(inArray(slackChannelBinding.channelId, channelIds))
      : Promise.resolve([]),
    actorIds.length > 0
      ? database
          .select({ id: actor.id, kind: actor.kind, displayName: actor.displayName })
          .from(actor)
          .where(
            and(
              eq(actor.organizationId, orgId),
              inArray(actor.id, actorIds),
              isNull(actor.archivedAt),
            ),
          )
      : Promise.resolve([]),
  ]);

  const channelBindingOrgByChannel = new Map<string, Set<string>>();
  for (const row of bindingRows) {
    const existing = channelBindingOrgByChannel.get(row.channelId) ?? new Set<string>();
    existing.add(row.organizationId);
    channelBindingOrgByChannel.set(row.channelId, existing);
  }

  return {
    integrationOrgById: new Map(integrationRows.map((row) => [row.id, row.organizationId])),
    channelBindingOrgByChannel,
    actorById: new Map(
      actorRows.map((row) => [row.id, { kind: row.kind, displayName: row.displayName }]),
    ),
  };
}

function passesBuiltInSourceVisibility(
  row: RawDiscussionEventRow,
  orgId: string,
  context: LoadedSourceContext,
): boolean {
  if (row.organizationId !== orgId) return false;
  if (row.integrationId) {
    const integrationOrg = context.integrationOrgById.get(row.integrationId);
    if (integrationOrg !== orgId) return false;
  }
  if (row.sourceSystem === 'slack') {
    const channelId = channelMetaOf(row).channelId;
    if (channelId) {
      const boundOrgs = context.channelBindingOrgByChannel.get(channelId);
      // If a Slack channel is bound exclusively to another org, never surface its messages here.
      if (boundOrgs && boundOrgs.size > 0 && !boundOrgs.has(orgId)) return false;
    }
  }
  return true;
}

function resolveAuthorAttribution(
  row: RawDiscussionEventRow,
  context: LoadedSourceContext,
): {
  readonly authorKind: RelatedDiscussionAuthorKind;
  readonly authorName: string | null;
  readonly docketActorId: string | null;
} {
  const actorRef = row.actor;
  const linkedActor = actorRef?.docketActorId
    ? context.actorById.get(actorRef.docketActorId)
    : undefined;
  if (linkedActor) {
    return {
      authorKind: linkedActor.kind === 'agent' ? 'agent' : 'human',
      authorName: linkedActor.displayName,
      docketActorId: actorRef?.docketActorId ?? null,
    };
  }
  return {
    authorKind: 'source_person',
    authorName: actorRef?.displayName ?? actorRef?.externalId ?? null,
    docketActorId: null,
  };
}

function toRelatedDiscussionRow(
  row: RawDiscussionEventRow,
  context: LoadedSourceContext,
): RelatedDiscussionRow {
  const source: RelatedDiscussionSource = row.sourceSystem === 'discord' ? 'discord' : 'slack';
  const meta = channelMetaOf(row);
  const attribution = resolveAuthorAttribution(row, context);
  return {
    id: row.id,
    relation: 'related_discussion',
    source,
    integrationId: row.integrationId,
    channelId: meta.channelId,
    channelName: extractSlackChannelName(row.title, row.summary),
    authorName: attribution.authorName,
    authorKind: attribution.authorKind,
    docketActorId: attribution.docketActorId,
    permalink: safePermalink(row.permalink ?? row.externalUrl),
    excerpt: sanitizeExcerpt(meta.rawText ?? row.summary),
    occurredAt: row.occurredAt,
  };
}

async function isCandidateAllowed(
  row: RawDiscussionEventRow,
  input: ReadTaskRelatedDiscussionsInput,
  context: LoadedSourceContext,
): Promise<boolean> {
  if (!passesBuiltInSourceVisibility(row, input.orgId, context)) return false;
  if (!input.canViewSource) return true;
  const meta = channelMetaOf(row);
  return input.canViewSource({
    id: row.id,
    organizationId: row.organizationId,
    sourceSystem: row.sourceSystem === 'discord' ? 'discord' : 'slack',
    integrationId: row.integrationId,
    channelId: meta.channelId,
    teamOrGuildId: meta.teamOrGuildId,
    permalink: safePermalink(row.permalink ?? row.externalUrl),
  });
}

async function collectDiscussionBatch(
  batch: readonly RawDiscussionEventRow[],
  input: ReadTaskRelatedDiscussionsInput,
  database: Database,
  seenLogicalKeys: Set<string>,
  collected: RelatedDiscussionRow[],
): Promise<boolean> {
  const context = await loadSourceContext(batch, input.orgId, database);
  for (const row of batch) {
    if (!(await isCandidateAllowed(row, input, context))) continue;
    const dedupeId = logicalDedupIdentity(row);
    if (seenLogicalKeys.has(dedupeId)) continue;
    seenLogicalKeys.add(dedupeId);
    collected.push(toRelatedDiscussionRow(row, context));
    if (collected.length >= input.limit) return true;
  }
  return false;
}

/**
 * Read durability-matched, permission-checked, deduplicated Slack and Discord discussions for one
 * task, applying visibility filtering strictly before returning the bounded slice.
 *
 * @param input - Task scope, caller visibility, cursor predicate, and page bound.
 * @returns Chronologically ordered related-discussion rows safe to merge into Task Activity.
 */
export async function readTaskRelatedDiscussions(
  input: ReadTaskRelatedDiscussionsInput,
): Promise<RelatedDiscussionRow[]> {
  if (!input.canViewTask || input.limit <= 0) return [];
  const database = input.database ?? db;
  const batchSize = Math.max(input.limit * 2, 32);
  const collected: RelatedDiscussionRow[] = [];
  const seenLogicalKeys = new Set<string>();
  let cursorAfter = input.after;

  for (;;) {
    const batch = await database
      .select({
        id: event.id,
        organizationId: event.organizationId,
        sourceSystem: event.sourceSystem,
        integrationId: event.integrationId,
        externalUrl: event.externalUrl,
        permalink: event.permalink,
        title: event.title,
        summary: event.summary,
        actor: event.actor,
        detail: event.detail,
        externalId: event.externalId,
        occurredAt: event.occurredAt,
      })
      .from(event)
      .where(
        and(
          eq(event.organizationId, input.orgId),
          eq(event.entityAssociation, 'matched'),
          eq(event.docketEntityId, input.taskId),
          inArray(event.sourceSystem, [...RELATED_DISCUSSION_SOURCES]),
          inArray(event.kind, [...DISCUSSION_EVENT_KINDS]),
          cursorAfter,
        ),
      )
      .orderBy(asc(event.occurredAt), asc(event.id))
      .limit(batchSize);

    if (batch.length === 0) break;
    const filled = await collectDiscussionBatch(batch, input, database, seenLogicalKeys, collected);
    if (filled || batch.length < batchSize) break;
    const last = batch.at(-1);
    if (!last) break;
    cursorAfter = sql`(${event.occurredAt} > ${last.occurredAt} OR (${event.occurredAt} = ${last.occurredAt} AND ${event.id} > ${last.id}))`;
  }

  return collected;
}
