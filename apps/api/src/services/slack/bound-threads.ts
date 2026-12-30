/**
 * `@docket/api` — opt-in bidirectional Slack bound threads for high-stakes Tasks.
 *
 * @remarks
 * Disabled by default on ordinary Tasks. Enabling, publishing, and inbound syncing require an
 * active paid `shared_work` entitlement (`assertSlackFeatureAllowed(orgId, 'bound_threads')`).
 * Unmarked internal comments never leave Docket, and Slack Connect outbound replies require a
 * paid `slack_connect_reply` entitlement plus a human-approved immutable snapshot in Docket.
 */
import { db, integration, slackBoundThread, task, type Database } from '@docket/db';
import type { SlackBlock } from '@docket/integrations';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { NotFoundError } from '../../error';
import { assertSlackFeatureAllowed } from '../../lib/slack-entitlements';
import { sanitizeSlackMrkdwn } from '../../lib/slack-untrusted';
import { safePermalink } from './activity-links';
import { assertApprovedSlackConnectOutbound } from './athena-assistant';
import type {
  BoundThreadCommentUpdate,
  BoundThreadDeliverableAttachedUpdate,
  BoundThreadMilestoneChangedUpdate,
  BoundThreadMode,
  BoundThreadOutboundUpdate,
  BoundThreadStatusTransitionUpdate,
  DisableBoundThreadInput,
  DisableBoundThreadResult,
  EnableBoundThreadInput,
  PublishBoundThreadUpdateDeps,
  PublishBoundThreadUpdateResult,
  SlackBoundThreadRow,
} from './bound-thread-types';

export * from './bound-thread-types';
export {
  buildBoundThreadMessageKey,
  getBoundThreadByChannelThread,
  ingestBoundThreadReply,
} from './bound-thread-inbound';

interface FormattedOutboundMessage {
  readonly text: string;
  readonly blocks: SlackBlock[];
}

/** Enable or update an opt-in bidirectional bound thread for a paid org's Task. */
export async function enableBoundThread(
  input: EnableBoundThreadInput,
  database: Database = db,
): Promise<SlackBoundThreadRow> {
  await assertSlackFeatureAllowed(input.organizationId, 'bound_threads', database);
  const [taskRow] = await database
    .select({ id: task.id })
    .from(task)
    .where(
      and(
        eq(task.id, input.taskId),
        eq(task.organizationId, input.organizationId),
        isNull(task.archivedAt),
      ),
    )
    .limit(1);
  if (!taskRow) throw new NotFoundError('Task not found');
  const [intgRow] = await database
    .select({ id: integration.id })
    .from(integration)
    .where(
      and(
        eq(integration.id, input.integrationId),
        eq(integration.organizationId, input.organizationId),
      ),
    )
    .limit(1);
  if (!intgRow) throw new NotFoundError('Slack integration not found');

  const mode: BoundThreadMode = input.mode ?? 'explicit_only';
  const isSlackConnect = input.isSlackConnect ?? false;
  const [saved] = await database
    .insert(slackBoundThread)
    .values({
      organizationId: input.organizationId,
      integrationId: input.integrationId,
      taskId: input.taskId,
      teamId: input.teamId,
      channelId: input.channelId,
      threadTs: input.threadTs,
      mode,
      enabledBy: input.enabledBy ?? null,
      isSlackConnect,
    })
    .onConflictDoUpdate({
      target: [
        slackBoundThread.organizationId,
        slackBoundThread.taskId,
        slackBoundThread.teamId,
        slackBoundThread.channelId,
        slackBoundThread.threadTs,
      ],
      set: {
        integrationId: input.integrationId,
        mode,
        enabledBy: input.enabledBy ?? null,
        isSlackConnect,
        updatedAt: new Date(),
      },
    })
    .returning();
  if (!saved) throw new Error('Failed to save Slack bound thread');
  return saved;
}

/** Disable bound-thread sync for a Task; remains allowed after a plan downgrade. */
export async function disableBoundThread(
  input: DisableBoundThreadInput,
  database: Database = db,
): Promise<DisableBoundThreadResult> {
  const predicates = [
    eq(slackBoundThread.organizationId, input.organizationId),
    eq(slackBoundThread.taskId, input.taskId),
  ];
  if (input.teamId !== undefined) predicates.push(eq(slackBoundThread.teamId, input.teamId));
  if (input.channelId !== undefined) {
    predicates.push(eq(slackBoundThread.channelId, input.channelId));
  }
  if (input.threadTs !== undefined) predicates.push(eq(slackBoundThread.threadTs, input.threadTs));
  const deleted = await database
    .delete(slackBoundThread)
    .where(and(...predicates))
    .returning({ id: slackBoundThread.id });
  return { disabled: deleted.length > 0, removedCount: deleted.length };
}

/** Return the active bound thread for a Task, or `null` when bound threads are disabled. */
export async function getBoundThreadForTask(
  orgId: string,
  taskId: string,
  database: Database = db,
): Promise<SlackBoundThreadRow | null> {
  const [row] = await database
    .select()
    .from(slackBoundThread)
    .where(and(eq(slackBoundThread.organizationId, orgId), eq(slackBoundThread.taskId, taskId)))
    .orderBy(desc(slackBoundThread.createdAt), desc(slackBoundThread.id))
    .limit(1);
  return row ?? null;
}

function formatTaskPrefix(update: BoundThreadOutboundUpdate): string {
  const key = update.taskKey?.trim();
  const title = update.taskTitle?.trim();
  if (key && title) return `*${sanitizeSlackMrkdwn(key)} · ${sanitizeSlackMrkdwn(title)}*`;
  if (key) return `*${sanitizeSlackMrkdwn(key)}*`;
  if (title) return `*${sanitizeSlackMrkdwn(title)}*`;
  return '*Docket task*';
}

function actorSuffix(actorName: string | null | undefined): string {
  const cleaned = actorName?.trim();
  return cleaned ? ` by ${sanitizeSlackMrkdwn(cleaned)}` : '';
}

function formatStatusLine(update: BoundThreadStatusTransitionUpdate): string {
  const to = sanitizeSlackMrkdwn(update.toStatus.trim());
  const from = update.fromStatus?.trim();
  const actor = actorSuffix(update.actorName);
  return from
    ? `Status changed from *${sanitizeSlackMrkdwn(from)}* to *${to}*${actor}.`
    : `Status changed to *${to}*${actor}.`;
}

function formatDeliverableLine(update: BoundThreadDeliverableAttachedUpdate): string {
  const title = sanitizeSlackMrkdwn(update.deliverableTitle.trim());
  const url = safePermalink(update.deliverableUrl);
  return `Deliverable attached: ${url ? `<${url}|${title}>` : `*${title}*`}${actorSuffix(update.actorName)}.`;
}

function formatMilestoneLine(update: BoundThreadMilestoneChangedUpdate): string {
  const actor = actorSuffix(update.actorName);
  const next = update.milestoneName?.trim();
  const prev = update.previousMilestoneName?.trim();
  if (!next) {
    return prev
      ? `Removed from milestone *${sanitizeSlackMrkdwn(prev)}*${actor}.`
      : `Milestone cleared${actor}.`;
  }
  return prev
    ? `Milestone changed from *${sanitizeSlackMrkdwn(prev)}* to *${sanitizeSlackMrkdwn(next)}*${actor}.`
    : `Moved to milestone *${sanitizeSlackMrkdwn(next)}*${actor}.`;
}

function formatCommentLine(update: BoundThreadCommentUpdate): string {
  const author = update.actorName?.trim();
  const header = author ? `${sanitizeSlackMrkdwn(author)} commented:` : 'Shared comment:';
  return `${header}\n${sanitizeSlackMrkdwn(update.body.trim())}`;
}

function formatOutboundDetailLine(update: BoundThreadOutboundUpdate): string {
  switch (update.kind) {
    case 'status_transition':
      return formatStatusLine(update);
    case 'deliverable_attached':
      return formatDeliverableLine(update);
    case 'milestone_changed':
      return formatMilestoneLine(update);
    case 'comment':
      return formatCommentLine(update);
    /* v8 ignore start -- @preserve exhaustive: every BoundThreadOutboundUpdate kind is handled */
    default: {
      const exhaustive: never = update;
      return exhaustive;
    }
    /* v8 ignore stop */
  }
}

function formatOutboundMessage(update: BoundThreadOutboundUpdate): FormattedOutboundMessage {
  const prefix = formatTaskPrefix(update);
  const detail = formatOutboundDetailLine(update);
  const blocks: SlackBlock[] = [
    {
      type: 'section',
      block_id: 'docket_bound_thread_update',
      text: { type: 'mrkdwn', text: `${prefix}\n${detail}` },
    },
  ];
  const openUrl = safePermalink(update.openUrl);
  if (openUrl) {
    blocks.push({
      type: 'actions',
      block_id: 'docket_bound_thread_actions',
      elements: [
        {
          type: 'button',
          action_id: 'docket_bound_thread_open_task',
          text: { type: 'plain_text', text: 'Open in Docket' },
          url: openUrl,
        },
      ],
    });
  }
  return { text: `${prefix.replaceAll('*', '')} — ${detail}`, blocks };
}

/** Publish an eligible Task update to its bound Slack thread; blocks internal comments and Slack Connect. */
export async function publishTaskUpdateToBoundThread(
  update: BoundThreadOutboundUpdate,
  deps: PublishBoundThreadUpdateDeps,
): Promise<PublishBoundThreadUpdateResult> {
  if (update.kind === 'comment' && update.shareToSlack !== true) {
    return { published: false, reason: 'internal_comment' };
  }
  const database = deps.database ?? db;
  const binding = await getBoundThreadForTask(update.organizationId, update.taskId, database);
  if (!binding) return { published: false, reason: 'not_bound' };

  await assertSlackFeatureAllowed(binding.organizationId, 'bound_threads', database);
  const message = formatOutboundMessage(update);
  if (binding.isSlackConnect) {
    await assertSlackFeatureAllowed(binding.organizationId, 'slack_connect_reply', database);
    await assertApprovedSlackConnectOutbound({
      organizationId: binding.organizationId,
      channelId: binding.channelId,
      threadTs: binding.threadTs,
      text: message.text,
      approvedActivityId: update.approvedActivityId,
      database,
    });
  }
  const posted = await deps.slackClient.chatPostMessage({
    channel: binding.channelId,
    threadTs: binding.threadTs,
    text: message.text,
    blocks: message.blocks,
    unfurlLinks: false,
    unfurlMedia: false,
  });
  return {
    published: true,
    bindingId: binding.id,
    channelId: binding.channelId,
    threadTs: binding.threadTs,
    messageTs: posted.ts,
    text: message.text,
  };
}
