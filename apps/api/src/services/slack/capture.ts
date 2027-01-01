/**
 * `@docket/api` — Slack Quick Capture entrypoint and idempotent task submission commit.
 *
 * @remarks
 * Re-exports types, emoji helpers, modal builder/opener/parser, and `slack_thread` drawer
 * operations so callers import the full Quick Capture surface from one module.
 */
import {
  actor,
  attachment,
  dailyPlanItem,
  db,
  externalActor,
  hub,
  program,
  project,
  sourcePersonReference,
  task,
  team,
  type Database,
} from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';

import { NotFoundError } from '../../error';
import { deriveCaptureTitle } from '../../lib/capture-title';
import { stripSlackControlTokens, wrapUntrustedSlackContent } from '../../lib/slack-untrusted';
import { recordTaskChanges } from '../../lib/task-audit';
import { resolveLandingTarget } from '../../lib/task-landing';
import { landingStatus } from '../../lib/work-status';
import { enqueueSearchUpsert } from '../../search/write-through';
import {
  buildThreadExternalId,
  MAX_SNIPPET_CHARS,
  type QuickCaptureAnchorMetadata,
  type QuickCapturePrivateMetadata,
  type QuickCaptureSubmission,
  type SlackThreadAttachmentMetadata,
  type SubmitQuickCaptureModalInput,
  type SubmitQuickCaptureModalResult,
} from './capture-types';

export * from './capture-types';
export * from './capture-modal';
export * from './capture-thread';

interface ExistingCapture {
  readonly attachmentRow: typeof attachment.$inferSelect;
  readonly taskRow: typeof task.$inferSelect;
}

interface ResolvedTeamStatus {
  readonly teamId: string;
  readonly statusId: string;
  readonly state: string;
}

interface ResolvedParentIds {
  readonly projectId: string | null;
  readonly programId: string | null;
}

function cleanSnippet(text: string): string {
  const collapsed = stripSlackControlTokens(text).replace(/\s+/g, ' ').trim();
  if (collapsed.length <= MAX_SNIPPET_CHARS) return collapsed;
  return `${collapsed.slice(0, MAX_SNIPPET_CHARS - 1).trimEnd()}…`;
}

/** Name the resource after what the message says, or after the channel when it has no text. */
function threadResourceTitle(text: string, channelName: string): string {
  return deriveCaptureTitle(stripSlackControlTokens(text)) || `#${channelName} thread`;
}

function buildCaptureMetadata(
  submission: QuickCaptureSubmission,
  orgId: string,
): QuickCaptureAnchorMetadata {
  const { metadata } = submission;
  return {
    integrationId: metadata.integrationId,
    organizationId: orgId,
    teamId: metadata.teamId,
    channelId: metadata.channelId,
    channelName: metadata.channelName,
    sourceMessageTs: metadata.sourceMessageTs,
    threadTs: metadata.threadTs,
    permalink: metadata.permalink,
    authorSlackUserId: metadata.authorSlackUserId,
    authorDisplayName: metadata.authorDisplayName,
    shouldBroadcast: metadata.broadcastDisabled ? false : submission.broadcastCard,
    broadcastDisabled: metadata.broadcastDisabled,
    broadcastReason: metadata.broadcastReason,
    idempotencyKey: metadata.idempotencyKey,
  };
}

async function findExistingCapture(
  database: Database,
  orgId: string,
  integrationId: string,
  threadExternalId: string,
  idempotencyKey: string,
): Promise<ExistingCapture | null> {
  const candidates = await database
    .select()
    .from(attachment)
    .where(
      and(
        eq(attachment.organizationId, orgId),
        eq(attachment.sourceIntegrationId, integrationId),
        eq(attachment.kind, 'slack_thread'),
        eq(attachment.externalId, threadExternalId),
        isNull(attachment.archivedAt),
      ),
    );
  const matched = candidates.find((row) => {
    const meta = row.metadata as Partial<SlackThreadAttachmentMetadata> | null;
    return meta?.idempotencyKey === idempotencyKey;
  });
  if (matched?.subjectType !== 'task') return null;
  const [taskRow] = await database
    .select()
    .from(task)
    .where(and(eq(task.id, matched.subjectId), eq(task.organizationId, orgId)))
    .limit(1);
  return taskRow ? { attachmentRow: matched, taskRow } : null;
}

async function linkSlackAuthorAsSourcePerson(
  database: Database,
  orgId: string,
  taskId: string,
  metadata: QuickCapturePrivateMetadata,
): Promise<string | null> {
  if (!metadata.authorSlackUserId) return null;
  const displayName =
    metadata.authorDisplayName?.trim() ?? `Slack user ${metadata.authorSlackUserId}`;
  const [existingExt] = await database
    .select()
    .from(externalActor)
    .where(
      and(
        eq(externalActor.organizationId, orgId),
        eq(externalActor.integrationId, metadata.integrationId),
        eq(externalActor.externalId, metadata.authorSlackUserId),
      ),
    )
    .limit(1);
  let extRow = existingExt;
  if (!extRow) {
    const [inserted] = await database
      .insert(externalActor)
      .values({
        organizationId: orgId,
        integrationId: metadata.integrationId,
        externalId: metadata.authorSlackUserId,
        displayName,
      })
      .returning();
    extRow = inserted;
  }
  if (!extRow) return null;
  const [refRow] = await database
    .insert(sourcePersonReference)
    .values({
      organizationId: orgId,
      externalActorId: extRow.id,
      subjectType: 'task',
      subjectId: taskId,
      field: 'reporter',
      actorId: extRow.actorId,
      sourceDisplayName: displayName,
    })
    .onConflictDoUpdate({
      target: [
        sourcePersonReference.subjectType,
        sourcePersonReference.subjectId,
        sourcePersonReference.field,
        sourcePersonReference.externalActorId,
      ],
      set: { sourceDisplayName: displayName, detachedAt: null, updatedAt: new Date() },
    })
    .returning({ id: sourcePersonReference.id });
  return refRow?.id ?? null;
}

async function addTaskToTodayPlan(
  database: Database,
  userId: string,
  orgId: string,
  taskId: string,
  todayDate: string,
): Promise<boolean> {
  const [userHub] = await database
    .select({ id: hub.id })
    .from(hub)
    .where(eq(hub.userId, userId))
    .limit(1);
  if (!userHub) return false;
  const [existing] = await database
    .select({ id: dailyPlanItem.id })
    .from(dailyPlanItem)
    .where(
      and(
        eq(dailyPlanItem.hubId, userHub.id),
        eq(dailyPlanItem.refOrganizationId, orgId),
        eq(dailyPlanItem.refTaskId, taskId),
        eq(dailyPlanItem.date, todayDate),
      ),
    )
    .limit(1);
  if (existing) return false;
  await database.insert(dailyPlanItem).values({
    hubId: userHub.id,
    refOrganizationId: orgId,
    refTaskId: taskId,
    date: todayDate,
    status: 'planned',
  });
  return true;
}

async function resolveTaskTeamAndStatus(
  database: Database,
  orgId: string,
  actorId: string,
  requestedTeamId: string | null | undefined,
): Promise<ResolvedTeamStatus> {
  if (requestedTeamId) {
    const [teamRow] = await database
      .select({ id: team.id })
      .from(team)
      .where(and(eq(team.id, requestedTeamId), eq(team.organizationId, orgId)))
      .limit(1);
    if (!teamRow) throw new NotFoundError('Selected team not found');
    const status = await landingStatus(orgId, 'task', teamRow.id, database);
    return { teamId: teamRow.id, statusId: status.id, state: status.key };
  }
  const landing = await resolveLandingTarget(orgId, actorId);
  if (!landing) throw new NotFoundError('No team to capture into');
  return { teamId: landing.teamId, statusId: landing.statusId, state: landing.state };
}

async function validateParentIds(
  database: Database,
  orgId: string,
  submission: QuickCaptureSubmission,
): Promise<ResolvedParentIds> {
  if (submission.parentKind === 'project' && submission.parentId) {
    const [proj] = await database
      .select({ id: project.id })
      .from(project)
      .where(
        and(
          eq(project.id, submission.parentId),
          eq(project.organizationId, orgId),
          isNull(project.archivedAt),
        ),
      )
      .limit(1);
    if (!proj) throw new NotFoundError('Selected project not found');
    return { projectId: proj.id, programId: null };
  }
  if (submission.parentKind === 'program' && submission.parentId) {
    const [prog] = await database
      .select({ id: program.id })
      .from(program)
      .where(
        and(
          eq(program.id, submission.parentId),
          eq(program.organizationId, orgId),
          isNull(program.archivedAt),
        ),
      )
      .limit(1);
    if (!prog) throw new NotFoundError('Selected program not found');
    return { projectId: null, programId: prog.id };
  }
  return { projectId: null, programId: null };
}

async function validateAssigneeId(
  database: Database,
  orgId: string,
  assigneeId: string | null | undefined,
): Promise<string | null> {
  if (!assigneeId) return null;
  const [row] = await database
    .select({ id: actor.id })
    .from(actor)
    .where(and(eq(actor.id, assigneeId), eq(actor.organizationId, orgId)))
    .limit(1);
  if (!row) throw new NotFoundError('Selected assignee not found');
  return row.id;
}

async function createCapturedTaskAndAttachment(
  database: Database,
  input: SubmitQuickCaptureModalInput,
  orgId: string,
  threadExternalId: string,
): Promise<{
  readonly createdTask: typeof task.$inferSelect;
  readonly createdAttachment: typeof attachment.$inferSelect;
}> {
  const { submission } = input;
  const { metadata } = submission;
  const resolvedTeam = await resolveTaskTeamAndStatus(
    database,
    orgId,
    input.actorId,
    submission.teamId,
  );
  const parentIds = await validateParentIds(database, orgId, submission);
  const assigneeId = await validateAssigneeId(database, orgId, submission.assigneeId);
  const wrappedDescription = wrapUntrustedSlackContent(metadata.sourceMessageText, {
    teamId: metadata.teamId,
    channelId: metadata.channelId,
    channelName: metadata.channelName,
    messageTs: metadata.sourceMessageTs,
    threadTs: metadata.threadTs,
    ...(metadata.authorSlackUserId ? { authorId: metadata.authorSlackUserId } : {}),
  });
  const dueDate = submission.dueDate ? new Date(`${submission.dueDate}T00:00:00.000Z`) : null;
  const [createdTask] = await database
    .insert(task)
    .values({
      organizationId: orgId,
      createdBy: input.actorId,
      title: submission.title,
      description: wrappedDescription,
      teamId: resolvedTeam.teamId,
      statusId: resolvedTeam.statusId,
      state: resolvedTeam.state,
      priority: submission.priority,
      assigneeId,
      projectId: parentIds.projectId,
      programId: parentIds.programId,
      dueDate: dueDate && !Number.isNaN(dueDate.getTime()) ? dueDate : null,
      source: 'native',
    })
    .returning();
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!createdTask) throw new Error('Quick capture task insert returned no row');
  const attachmentMeta: SlackThreadAttachmentMetadata = {
    teamId: metadata.teamId,
    channelId: metadata.channelId,
    channelName: metadata.channelName,
    threadTs: metadata.threadTs,
    sourceMessageTs: metadata.sourceMessageTs,
    permalink: metadata.permalink,
    authorSlackUserId: metadata.authorSlackUserId,
    authorDisplayName: metadata.authorDisplayName,
    replyCount: metadata.replyCount,
    snippet: cleanSnippet(metadata.sourceMessageText),
    isSlackConnect: metadata.isSlackConnect,
    linkedAt: new Date().toISOString(),
    idempotencyKey: metadata.idempotencyKey,
  };
  const [createdAttachment] = await database
    .insert(attachment)
    .values({
      organizationId: orgId,
      createdBy: input.actorId,
      subjectType: 'task',
      subjectId: createdTask.id,
      kind: 'slack_thread',
      title: threadResourceTitle(metadata.sourceMessageText, metadata.channelName),
      url: metadata.permalink,
      sourceIntegrationId: metadata.integrationId,
      externalId: threadExternalId,
      metadata: attachmentMeta,
    })
    .returning();
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!createdAttachment) throw new Error('Quick capture attachment insert returned no row');
  return { createdTask, createdAttachment };
}

/**
 * Commit a Quick Capture submission idempotently.
 *
 * @remarks
 * Creates the canonical Task (with provenance-wrapped Slack context), optional `daily_plan_item`,
 * `slack_thread` attachment, and unlinked `source-person` attribution without sending invitations.
 * Duplicate retries with the same idempotency key return the existing Task and attachment.
 */
export async function submitQuickCaptureModal(
  input: SubmitQuickCaptureModalInput,
): Promise<SubmitQuickCaptureModalResult> {
  const database = input.database ?? db;
  const { submission } = input;
  const { metadata } = submission;
  const orgId = submission.workspaceId || metadata.organizationId;
  const threadExternalId = buildThreadExternalId(
    metadata.teamId,
    metadata.channelId,
    metadata.threadTs,
  );
  const captureMetadata = buildCaptureMetadata(submission, orgId);
  const existing = await findExistingCapture(
    database,
    orgId,
    metadata.integrationId,
    threadExternalId,
    metadata.idempotencyKey,
  );
  if (existing) {
    return {
      deduplicated: true,
      task: existing.taskRow,
      attachment: existing.attachmentRow,
      addedToToday: false,
      sourcePersonId: null,
      captureMetadata,
    };
  }
  const { createdTask, createdAttachment } = await createCapturedTaskAndAttachment(
    database,
    input,
    orgId,
    threadExternalId,
  );
  const sourcePersonId = await linkSlackAuthorAsSourcePerson(
    database,
    orgId,
    createdTask.id,
    metadata,
  );
  const todayDate = input.todayDate ?? new Date().toISOString().slice(0, 10);
  const addedToToday = submission.addToToday
    ? await addTaskToTodayPlan(database, input.userId, orgId, createdTask.id, todayDate)
    : false;
  await recordTaskChanges({
    organizationId: orgId,
    taskId: createdTask.id,
    title: createdTask.title,
    actorId: input.actorId,
    changes: [{ field: 'resource', label: 'Resource', from: null, to: createdAttachment.title }],
  });
  await enqueueSearchUpsert(orgId, 'attachment', createdAttachment.id);
  await enqueueSearchUpsert(orgId, 'task', createdTask.id);
  return {
    deduplicated: false,
    task: createdTask,
    attachment: createdAttachment,
    addedToToday,
    sourcePersonId,
    captureMetadata,
  };
}
