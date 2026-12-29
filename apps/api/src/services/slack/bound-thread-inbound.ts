/**
 * `@docket/api` — inbound Slack reply sync for opt-in bidirectional bound threads.
 *
 * @remarks
 * Drops bot echoes via `isSlackBotEcho`, enforces paid `bound_threads` entitlement, respects
 * `'explicit_only'` vs `'mirror_all_replies'` filtering, wraps Slack text behind untrusted
 * provenance delimiters, preserves unlinked speakers as `source-person` attribution without
 * sending invitations, and deduplicates retries per `(teamId, channelId, messageTs)`.
 */
import {
  comment,
  db,
  externalActor,
  slackBoundThread,
  sourcePersonReference,
  type Database,
} from '@docket/db';
import type { ChangeOrigin } from '@docket/work/provenance-contract';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import { isSlackBotEcho } from '../../lib/slack-app';
import { assertSlackFeatureAllowed } from '../../lib/slack-entitlements';
import {
  sanitizeSlackMrkdwn,
  wrapUntrustedSlackContent,
  type SlackUntrustedMetadata,
} from '../../lib/slack-untrusted';
import { recordLinkedDiscussion, safePermalink } from './activity-links';
import type {
  BoundThreadMode,
  BoundThreadReplyTrigger,
  IngestBoundThreadReplyDeps,
  IngestBoundThreadReplyInput,
  IngestBoundThreadReplyResult,
  SlackBoundThreadRow,
} from './bound-thread-types';

interface UpsertedSlackSpeaker {
  readonly externalActorId: string;
  readonly actorId: string | null;
  readonly displayName: string;
}

interface ExistingReplyComment {
  readonly id: string;
  readonly authorId: string | null;
  readonly externalActorId: string | null;
  readonly sourcePersonReferenceId: string | null;
}

interface ReplySyncTxResult {
  readonly deduplicated: boolean;
  readonly commentId: string;
  readonly authorActorId: string | null;
  readonly externalActorId: string;
  readonly sourcePersonReferenceId: string | null;
}

type BoundThreadTx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Build the stable idempotency key for one Slack reply `(teamId, channelId, messageTs)`. */
export function buildBoundThreadMessageKey(
  teamId: string,
  channelId: string,
  messageTs: string,
): string {
  return `slack_bound_thread:${teamId.trim()}:${channelId.trim()}:${messageTs.trim()}`;
}

/** Look up the bound thread attached to one Slack `(teamId, channelId, threadTs)`. */
export async function getBoundThreadByChannelThread(
  teamId: string,
  channelId: string,
  threadTs: string,
  database: Database = db,
): Promise<SlackBoundThreadRow | null> {
  const [row] = await database
    .select()
    .from(slackBoundThread)
    .where(
      and(
        eq(slackBoundThread.teamId, teamId),
        eq(slackBoundThread.channelId, channelId),
        eq(slackBoundThread.threadTs, threadTs),
      ),
    )
    .orderBy(desc(slackBoundThread.createdAt), desc(slackBoundThread.id))
    .limit(1);
  return row ?? null;
}

function isInboundReplyBotEcho(
  input: IngestBoundThreadReplyInput,
  ownBotUserId: string | undefined,
): boolean {
  if (input.rawEvent) {
    const envelope = 'event' in input.rawEvent ? input.rawEvent : { event: input.rawEvent };
    if (isSlackBotEcho(envelope, ownBotUserId)) return true;
  }
  return isSlackBotEcho(
    {
      event: {
        bot_id: input.botId ?? undefined,
        subtype: input.subtype ?? undefined,
        user: input.authorSlackUserId,
      },
    },
    ownBotUserId,
  );
}

function shouldSyncInboundReply(mode: BoundThreadMode, trigger: BoundThreadReplyTrigger): boolean {
  return trigger === 'reaction' || trigger === 'shortcut' || mode === 'mirror_all_replies';
}

function buildUntrustedMetadata(input: IngestBoundThreadReplyInput): SlackUntrustedMetadata {
  return {
    teamId: input.teamId,
    channelId: input.channelId,
    messageTs: input.messageTs,
    threadTs: input.threadTs,
    authorId: input.authorSlackUserId,
    ...(input.channelName ? { channelName: input.channelName } : {}),
  };
}

function buildReplyCommentOrigin(
  binding: SlackBoundThreadRow,
  speaker: UpsertedSlackSpeaker,
  messageKey: string,
): ChangeOrigin {
  return {
    v: 2,
    channel: 'sync',
    performer: {
      kind: 'person',
      ...(speaker.actorId ? { actorId: speaker.actorId } : {}),
      name: speaker.displayName,
    },
    integration: { id: binding.integrationId, provider: 'slack' },
    ref: { messageId: messageKey },
    tool: 'slack.bound_thread.reply',
  };
}

async function upsertSlackExternalActor(
  tx: BoundThreadTx,
  binding: SlackBoundThreadRow,
  input: IngestBoundThreadReplyInput,
): Promise<UpsertedSlackSpeaker> {
  const providedName = input.authorDisplayName?.trim();
  const displayName = providedName ?? `Slack user ${input.authorSlackUserId}`;
  const avatarUrl = safePermalink(input.authorAvatarUrl);
  // Preserve manual `actorId`, `matchedBy`, and `ignoredAt` decisions per `docs/engineering/specs/people.md`.
  const [extRow] = await tx
    .insert(externalActor)
    .values({
      organizationId: binding.organizationId,
      integrationId: binding.integrationId,
      externalId: input.authorSlackUserId,
      displayName,
      avatarUrl,
    })
    .onConflictDoUpdate({
      target: [externalActor.integrationId, externalActor.externalId],
      set: {
        updatedAt: new Date(),
        ...(providedName ? { displayName: providedName } : {}),
        ...(avatarUrl ? { avatarUrl } : {}),
      },
    })
    .returning({
      id: externalActor.id,
      actorId: externalActor.actorId,
      displayName: externalActor.displayName,
    });
  if (!extRow) throw new Error('Failed to upsert Slack external actor');
  return {
    externalActorId: extRow.id,
    actorId: extRow.actorId,
    displayName: extRow.displayName,
  };
}

async function findExistingReplyComment(
  tx: BoundThreadTx,
  binding: SlackBoundThreadRow,
  messageKey: string,
): Promise<ExistingReplyComment | null> {
  const [existing] = await tx
    .select({ id: comment.id, authorId: comment.authorId })
    .from(comment)
    .where(
      and(
        eq(comment.organizationId, binding.organizationId),
        eq(comment.subjectType, 'task'),
        eq(comment.subjectId, binding.taskId),
        isNull(comment.archivedAt),
        sql`${comment.origin}->'ref'->>'messageId' = ${messageKey}`,
      ),
    )
    .limit(1);
  if (!existing) return null;
  const [sourceRef] = await tx
    .select({
      id: sourcePersonReference.id,
      externalActorId: sourcePersonReference.externalActorId,
    })
    .from(sourcePersonReference)
    .where(
      and(
        eq(sourcePersonReference.organizationId, binding.organizationId),
        eq(sourcePersonReference.subjectType, 'comment'),
        eq(sourcePersonReference.subjectId, existing.id),
        eq(sourcePersonReference.field, 'author'),
        isNull(sourcePersonReference.detachedAt),
      ),
    )
    .limit(1);
  return {
    id: existing.id,
    authorId: existing.authorId,
    externalActorId: sourceRef?.externalActorId ?? null,
    sourcePersonReferenceId: sourceRef?.id ?? null,
  };
}

async function syncReplyInTransaction(
  tx: BoundThreadTx,
  binding: SlackBoundThreadRow,
  input: IngestBoundThreadReplyInput,
  messageKey: string,
  wrappedText: string,
): Promise<ReplySyncTxResult> {
  // Serialize concurrent retries for the same Slack reply without altering the comment schema.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${messageKey}, 0))`);
  const existing = await findExistingReplyComment(tx, binding, messageKey);
  if (existing) {
    return {
      deduplicated: true,
      commentId: existing.id,
      authorActorId: existing.authorId,
      externalActorId: existing.externalActorId ?? '',
      sourcePersonReferenceId: existing.sourcePersonReferenceId,
    };
  }
  const speaker = await upsertSlackExternalActor(tx, binding, input);
  const [inserted] = await tx
    .insert(comment)
    .values({
      organizationId: binding.organizationId,
      authorId: speaker.actorId,
      createdBy: speaker.actorId,
      origin: buildReplyCommentOrigin(binding, speaker, messageKey),
      subjectType: 'task',
      subjectId: binding.taskId,
      body: wrappedText,
    })
    .returning({ id: comment.id });
  if (!inserted) throw new Error('Failed to insert Slack bound-thread comment');
  const [refRow] = await tx
    .insert(sourcePersonReference)
    .values({
      organizationId: binding.organizationId,
      externalActorId: speaker.externalActorId,
      subjectType: 'comment',
      subjectId: inserted.id,
      field: 'author',
      actorId: speaker.actorId,
      sourceDisplayName: speaker.displayName,
    })
    .onConflictDoUpdate({
      target: [
        sourcePersonReference.subjectType,
        sourcePersonReference.subjectId,
        sourcePersonReference.field,
        sourcePersonReference.externalActorId,
      ],
      set: {
        actorId: speaker.actorId,
        sourceDisplayName: speaker.displayName,
        detachedAt: null,
        updatedAt: new Date(),
      },
    })
    .returning({ id: sourcePersonReference.id });
  return {
    deduplicated: false,
    commentId: inserted.id,
    authorActorId: speaker.actorId,
    externalActorId: speaker.externalActorId,
    sourcePersonReferenceId: refRow?.id ?? null,
  };
}

async function resolveBindingForReply(
  input: IngestBoundThreadReplyInput,
  database: Database,
): Promise<SlackBoundThreadRow | null> {
  const binding = await getBoundThreadByChannelThread(
    input.teamId,
    input.channelId,
    input.threadTs,
    database,
  );
  if (!binding) return null;
  if (input.organizationId && binding.organizationId !== input.organizationId) return null;
  return binding;
}

async function maybeRecordActivityEvent(
  binding: SlackBoundThreadRow,
  input: IngestBoundThreadReplyInput,
  authorDocketActorId: string | null,
  database: Database,
): Promise<string | null> {
  if (input.recordActivityEvent === false) return null;
  const activity = await recordLinkedDiscussion(
    {
      organizationId: binding.organizationId,
      entityId: binding.taskId,
      entityKind: 'work_item',
      source: 'slack',
      integrationId: binding.integrationId,
      workspaceOrGuildId: input.teamId,
      channelId: input.channelId,
      channelName: input.channelName ?? null,
      threadTs: input.threadTs,
      externalMessageId: input.messageTs,
      permalink: input.permalink ?? null,
      authorExternalId: input.authorSlackUserId,
      authorDisplayName: input.authorDisplayName ?? null,
      authorAvatarUrl: input.authorAvatarUrl ?? null,
      authorDocketActorId,
      text: input.text,
      occurredAt: input.occurredAt ?? new Date(),
      kind: 'comment',
    },
    database,
  );
  return activity.eventId;
}

/** Ingest a Slack thread reply as a Task comment with provenance, attribution, and idempotency. */
export async function ingestBoundThreadReply(
  input: IngestBoundThreadReplyInput,
  deps: IngestBoundThreadReplyDeps = {},
): Promise<IngestBoundThreadReplyResult> {
  if (isInboundReplyBotEcho(input, deps.ownBotUserId)) return { synced: false, reason: 'bot_echo' };
  const database = deps.database ?? db;
  const binding = await resolveBindingForReply(input, database);
  if (!binding) return { synced: false, reason: 'not_bound' };

  await assertSlackFeatureAllowed(binding.organizationId, 'bound_threads', database);
  if (!shouldSyncInboundReply(binding.mode, input.trigger)) {
    return { synced: false, reason: 'explicit_only_ignored' };
  }
  const messageKey = buildBoundThreadMessageKey(input.teamId, input.channelId, input.messageTs);
  const wrappedText = wrapUntrustedSlackContent(
    sanitizeSlackMrkdwn(input.text),
    buildUntrustedMetadata(input),
  );
  const synced = await database.transaction((tx) =>
    syncReplyInTransaction(tx, binding, input, messageKey, wrappedText),
  );
  const activityEventId = await maybeRecordActivityEvent(
    binding,
    input,
    synced.authorActorId,
    database,
  );
  return {
    synced: true,
    deduplicated: synced.deduplicated,
    bindingId: binding.id,
    organizationId: binding.organizationId,
    taskId: binding.taskId,
    commentId: synced.commentId,
    messageKey,
    wrappedText,
    authorActorId: synced.authorActorId,
    externalActorId: synced.externalActorId,
    sourcePersonReferenceId: synced.sourcePersonReferenceId,
    activityEventId,
  };
}
