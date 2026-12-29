/**
 * `@docket/api` — native Slack Workflow Builder custom steps backed by Docket services.
 *
 * @remarks
 * Implements the three paid-gated Workflow Builder steps specified in the Slack integration
 * design brief (§4.5, §8):
 * - `create_work_item` ({@link executeCreateWorkItemStep})
 * - `start_process` ({@link executeStartProcessStep})
 * - `request_needs_you_decision` ({@link executeRequestDecisionStep})
 *
 * Every step gates on `assertSlackFeatureAllowed(orgId, 'workflow_steps', database)`, validates
 * input with Zod, verifies active organization actor membership, and returns application-owned
 * copy safe to display directly in Slack.
 */
import { AgentSessionId } from '@docket/athena/ids';
import {
  actor,
  db,
  genId,
  needsYouHold,
  notification,
  project,
  task,
  team,
  type Database,
} from '@docket/db';
import { ActorId } from '@docket/identity-access/ids';
import { Priority } from '@docket/work/task-contract';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import type { HubNeedsYouDelegateIn } from '../../contracts/hub-decisions';
import { CapabilityError, ConflictError, NotFoundError, ValidationError } from '../../error';
import { clientProvenance, runWithProvenance } from '../../lib/provenance/context';
import { recordCreatedRow } from '../../lib/provenance/record-created';
import { materializeOccurrence } from '../../lib/recurrence/materialize';
import { loadRecurrenceSeries, seriesRevisionAt } from '../../lib/recurrence/series';
import { assertSlackFeatureAllowed } from '../../lib/slack-entitlements';
import { wrapUntrustedSlackContent } from '../../lib/slack-untrusted';
import { resolveLandingTarget } from '../../lib/task-landing';
import { landingStatus, resolveTaskStatus } from '../../lib/work-status';
import { emitEvent } from '../../routes/event-emit';
import { enqueueSearchUpsert } from '../../search/write-through';
import { delegateNeedsYouItem } from '../needs-you/actions';

const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_WAIT_HOURS = 24;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Optional dependencies injected into Workflow Builder step executors. */
export interface WorkflowStepDeps {
  readonly database?: Database;
  readonly now?: Date;
}

/** Validated Slack Workflow Builder step input for `create_work_item`. */
export const CreateWorkItemStepInput = z.object({
  organizationId: z.string().min(1),
  actorId: z.string().min(1),
  title: z.string().trim().min(1, 'Enter a title for the work item.').max(500),
  description: z.string().max(10_000).optional(),
  teamId: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
  assigneeId: z.string().min(1).optional(),
  priority: Priority.optional(),
  dueDate: z.string().regex(ISO_DATE, 'Use a YYYY-MM-DD due date.').optional(),
  state: z.string().min(1).optional(),
  sourceTeamId: z.string().min(1).optional(),
  sourceChannelId: z.string().min(1).optional(),
  sourceThreadTs: z.string().min(1).optional(),
});
/** Input value for `create_work_item`. */
export type CreateWorkItemStepInput = z.infer<typeof CreateWorkItemStepInput>;

/** Output returned by {@link executeCreateWorkItemStep}. */
export interface CreateWorkItemStepOutput {
  readonly ok: true;
  readonly step: 'create_work_item';
  readonly taskId: string;
  readonly title: string;
  readonly message: string;
  readonly url: string;
}

/** Validated Slack Workflow Builder step input for `start_process`. */
export const StartProcessStepInput = z.object({
  organizationId: z.string().min(1),
  actorId: z.string().min(1),
  seriesId: z.string().min(1),
  scheduledFor: z.string().regex(ISO_DATE, 'Use a YYYY-MM-DD date.').optional(),
  occurrenceKey: z.string().trim().min(1).max(300).optional(),
});
/** Input value for `start_process`. */
export type StartProcessStepInput = z.infer<typeof StartProcessStepInput>;

/** Output returned by {@link executeStartProcessStep}. */
export interface StartProcessStepOutput {
  readonly ok: true;
  readonly step: 'start_process';
  readonly seriesId: string;
  readonly occurrenceId: string;
  readonly instanceId: string;
  readonly message: string;
  readonly url: string;
}

/** Optional live Needs you reference when delegating an existing decision item. */
export const DecisionItemRefInput = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('decision'),
    sessionId: z.string().min(1),
    proposalGroupId: z.string().min(1),
  }),
  z.object({
    kind: z.literal('question'),
    elicitationId: z.string().min(1),
  }),
  z.object({
    kind: z.literal('review'),
    claimId: z.string().min(1),
  }),
  z.object({
    kind: z.literal('blocked'),
    claimId: z.string().min(1),
  }),
]);

/** Validated Slack Workflow Builder step input for `request_needs_you_decision`. */
export const RequestDecisionStepInput = z.object({
  organizationId: z.string().min(1),
  actorId: z.string().min(1),
  askedActorId: z.string().min(1),
  title: z.string().trim().min(1, 'Enter a short summary of what needs a decision.').max(500),
  note: z.string().trim().min(1, 'Explain what you need from your teammate.').max(2000),
  taskId: z.string().min(1).optional(),
  waitHours: z.number().int().min(1).max(168).optional(),
  itemRef: DecisionItemRefInput.optional(),
});
/** Input value for `request_needs_you_decision`. */
export type RequestDecisionStepInput = z.infer<typeof RequestDecisionStepInput>;

/** Output returned by {@link executeRequestDecisionStep}. */
export interface RequestDecisionStepOutput {
  readonly ok: true;
  readonly step: 'request_needs_you_decision';
  readonly requestId: string;
  readonly askedActorId: string;
  readonly message: string;
  readonly url: string;
}

interface ActiveActorRow {
  readonly id: string;
  readonly organizationId: string;
  readonly userId: string | null;
}

interface ResolvedTeamStatus {
  readonly teamId: string;
  readonly statusId: string;
  readonly state: string;
}

function parseStepInput<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({
        message: issue.message,
        path: issue.path.map(String),
      })),
    );
  }
  return parsed.data;
}

async function requireActiveOrgActor(
  database: Database,
  organizationId: string,
  actorId: string,
  message = 'You do not have permission to run this Slack workflow step in this workspace.',
): Promise<ActiveActorRow> {
  const [row] = await database
    .select({
      id: actor.id,
      organizationId: actor.organizationId,
      userId: actor.userId,
    })
    .from(actor)
    .where(
      and(
        eq(actor.id, actorId),
        eq(actor.organizationId, organizationId),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    )
    .limit(1);
  if (!row) throw new CapabilityError(message);
  return row;
}

async function resolveTeamAndStatus(
  database: Database,
  organizationId: string,
  actorId: string,
  requestedTeamId: string | undefined,
  requestedState: string | undefined,
): Promise<ResolvedTeamStatus> {
  let teamId = requestedTeamId;
  if (teamId) {
    const [teamRow] = await database
      .select({ id: team.id })
      .from(team)
      .where(and(eq(team.id, teamId), eq(team.organizationId, organizationId)))
      .limit(1);
    if (!teamRow) throw new NotFoundError('The selected team was not found in this workspace.');
    teamId = teamRow.id;
  } else {
    const landing = await resolveLandingTarget(organizationId, actorId);
    if (!landing) throw new NotFoundError('No active team is available in this workspace.');
    teamId = landing.teamId;
  }
  if (requestedState) {
    const resolved = await resolveTaskStatus(organizationId, teamId, requestedState);
    return { teamId, statusId: resolved.statusId, state: resolved.state };
  }
  const initial = await landingStatus(organizationId, 'task', teamId, database);
  return { teamId, statusId: initial.id, state: initial.key };
}

async function validateOptionalProject(
  database: Database,
  organizationId: string,
  projectId: string | undefined,
): Promise<string | null> {
  if (!projectId) return null;
  const [row] = await database
    .select({ id: project.id })
    .from(project)
    .where(
      and(
        eq(project.id, projectId),
        eq(project.organizationId, organizationId),
        isNull(project.archivedAt),
      ),
    )
    .limit(1);
  if (!row) throw new NotFoundError('The selected project was not found in this workspace.');
  return row.id;
}

async function validateOptionalAssignee(
  database: Database,
  organizationId: string,
  assigneeId: string | undefined,
): Promise<string | null> {
  if (!assigneeId) return null;
  const [row] = await database
    .select({ id: actor.id })
    .from(actor)
    .where(
      and(
        eq(actor.id, assigneeId),
        eq(actor.organizationId, organizationId),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    )
    .limit(1);
  if (!row) throw new NotFoundError('The selected assignee is not active in this workspace.');
  return row.id;
}

/**
 * Execute the `create_work_item` Slack Workflow Builder step.
 *
 * @param rawInput - Unvalidated workflow step inputs from Slack.
 * @param deps - Optional database and clock overrides.
 * @returns Clean application-owned confirmation payload pointing to the created Task.
 */
export async function executeCreateWorkItemStep(
  rawInput: unknown,
  deps: WorkflowStepDeps = {},
): Promise<CreateWorkItemStepOutput> {
  const input = parseStepInput(CreateWorkItemStepInput, rawInput);
  const database = deps.database ?? db;
  await assertSlackFeatureAllowed(input.organizationId, 'workflow_steps', database);
  const caller = await requireActiveOrgActor(database, input.organizationId, input.actorId);

  const resolvedTeam = await resolveTeamAndStatus(
    database,
    input.organizationId,
    caller.id,
    input.teamId,
    input.state,
  );
  const projectId = await validateOptionalProject(database, input.organizationId, input.projectId);
  const assigneeId = await validateOptionalAssignee(
    database,
    input.organizationId,
    input.assigneeId,
  );
  const description = input.description
    ? input.sourceTeamId && input.sourceChannelId
      ? wrapUntrustedSlackContent(input.description, {
          teamId: input.sourceTeamId,
          channelId: input.sourceChannelId,
          ...(input.sourceThreadTs ? { threadTs: input.sourceThreadTs } : {}),
        })
      : input.description
    : null;

  const createdTask = await runWithProvenance(
    clientProvenance('api', { name: 'Slack Workflow Builder' }),
    () =>
      database.transaction(async (tx) => {
        const [row] = await tx
          .insert(task)
          .values({
            organizationId: input.organizationId,
            teamId: resolvedTeam.teamId,
            projectId,
            title: input.title,
            description,
            statusId: resolvedTeam.statusId,
            state: resolvedTeam.state,
            priority: input.priority ?? 'none',
            assigneeId,
            dueDate: input.dueDate ? new Date(`${input.dueDate}T00:00:00.000Z`) : undefined,
            source: 'native',
            createdBy: caller.id,
          })
          .returning();
        /* v8 ignore next -- @preserve defensive: insert always returns a row */
        if (!row) throw new Error('workflow step task insert returned no row');
        await recordCreatedRow('task', row, 'native_capture', { executor: tx });
        return row;
      }),
  );

  if (database === db) {
    await emitEvent({
      organizationId: input.organizationId,
      kind: 'created',
      actorId: caller.id,
      title: createdTask.title,
      subject: { type: 'task', id: createdTask.id, title: createdTask.title },
    });
    await enqueueSearchUpsert(input.organizationId, 'task', createdTask.id);
  }

  return {
    ok: true,
    step: 'create_work_item',
    taskId: createdTask.id,
    title: createdTask.title,
    message: `Created "${createdTask.title}" in Docket.`,
    url: `/orgs/${input.organizationId}/tasks/${createdTask.id}`,
  };
}

/**
 * Execute the `start_process` Slack Workflow Builder step.
 * Materializes the active revision of a manual or event-triggered process series.
 *
 * @param rawInput - Unvalidated workflow step inputs from Slack.
 * @param deps - Optional database and clock overrides.
 * @returns Clean application-owned confirmation payload with occurrence and instance ids.
 */
export async function executeStartProcessStep(
  rawInput: unknown,
  deps: WorkflowStepDeps = {},
): Promise<StartProcessStepOutput> {
  const input = parseStepInput(StartProcessStepInput, rawInput);
  const database = deps.database ?? db;
  await assertSlackFeatureAllowed(input.organizationId, 'workflow_steps', database);
  const caller = await requireActiveOrgActor(database, input.organizationId, input.actorId);

  const series = await loadRecurrenceSeries(database, input.organizationId, input.seriesId);
  if (
    series.status !== 'active' ||
    (series.trigger.kind !== 'manual' && series.trigger.kind !== 'event')
  ) {
    throw new ConflictError('Only an active manual or event process can be started from Slack.');
  }

  const now = deps.now ?? new Date();
  const scheduledFor = input.scheduledFor ?? now.toISOString().slice(0, 10);
  const revision = await seriesRevisionAt(database, input.organizationId, series.id, scheduledFor);
  const materialized = await runWithProvenance(
    clientProvenance('api', { name: 'Slack Workflow Builder' }),
    () =>
      materializeOccurrence(database, {
        organizationId: input.organizationId,
        actorId: caller.id,
        seriesId: series.id,
        seriesRevisionId: revision.id,
        scheduledFor,
        externalOccurrenceKey:
          input.occurrenceKey ?? `slack_workflow:${series.id}:${scheduledFor}:${genId()}`,
      }),
  );

  return {
    ok: true,
    step: 'start_process',
    seriesId: series.id,
    occurrenceId: materialized.occurrenceId,
    instanceId: materialized.instanceId,
    message: 'Started the process in Docket.',
    url: `/orgs/${input.organizationId}/templates`,
  };
}

interface AskedMemberRow {
  readonly id: string;
  readonly userId: string;
}

function decisionRefKey(itemRef: NonNullable<RequestDecisionStepInput['itemRef']>): string {
  switch (itemRef.kind) {
    case 'decision':
      return `decision:${itemRef.sessionId}:${itemRef.proposalGroupId}`;
    case 'question':
      return `question:${itemRef.elicitationId}`;
    case 'review':
    case 'blocked':
      return `${itemRef.kind}:${itemRef.claimId}`;
  }
}

async function requireAskedMember(
  database: Database,
  organizationId: string,
  askedActorId: string,
  requesterUserId: string,
): Promise<AskedMemberRow> {
  const [askedMember] = await database
    .select({ id: actor.id, userId: actor.userId })
    .from(actor)
    .where(
      and(
        eq(actor.id, askedActorId),
        eq(actor.organizationId, organizationId),
        eq(actor.kind, 'human'),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    )
    .limit(1);
  if (!askedMember?.userId || askedMember.userId === requesterUserId) {
    throw new ValidationError([
      { message: 'Pick another active member in this workspace.', path: ['askedActorId'] },
    ]);
  }
  return { id: askedMember.id, userId: askedMember.userId };
}

async function validateOptionalTask(
  database: Database,
  organizationId: string,
  taskId: string | undefined,
): Promise<void> {
  if (!taskId) return;
  const [taskRow] = await database
    .select({ id: task.id })
    .from(task)
    .where(
      and(eq(task.id, taskId), eq(task.organizationId, organizationId), isNull(task.archivedAt)),
    )
    .limit(1);
  if (!taskRow) throw new NotFoundError('The referenced task was not found in this workspace.');
}

async function createContextRequestHold(
  database: Database,
  input: RequestDecisionStepInput,
  requesterUserId: string,
  askedMember: AskedMemberRow,
  now: Date,
): Promise<string> {
  const waitHours = input.waitHours ?? DEFAULT_WAIT_HOURS;
  const waitUntil = new Date(now.getTime() + waitHours * HOUR_MS);
  const notificationUrl = input.taskId
    ? `/orgs/${input.organizationId}/tasks/${input.taskId}`
    : '/today';
  const hold = await database.transaction(async (tx) => {
    const [created] = await tx
      .insert(needsYouHold)
      .values({
        ownerUserId: requesterUserId,
        itemKey: `context:slack_workflow:${genId()}`,
        contextTarget: 'member',
        askedActorId: askedMember.id,
        note: `${input.title}\n\n${input.note}`,
        waitUntil,
        updatedAt: now,
      })
      .returning({ id: needsYouHold.id });
    /* v8 ignore next -- @preserve defensive: insert always returns a row */
    if (!created) throw new Error('needs_you_hold insert returned no row');
    await tx.insert(notification).values({
      userId: askedMember.userId,
      organizationId: input.organizationId,
      type: 'mention',
      body: {
        title: 'You were asked for a decision',
        summary: input.title,
        url: notificationUrl,
      },
    });
    return created;
  });
  return hold.id;
}

function toDelegateItemRef(
  itemRef: NonNullable<RequestDecisionStepInput['itemRef']>,
): HubNeedsYouDelegateIn['item'] {
  if (itemRef.kind === 'decision') {
    return {
      kind: 'decision',
      sessionId: AgentSessionId.parse(itemRef.sessionId),
      proposalGroupId: itemRef.proposalGroupId,
    };
  }
  return itemRef;
}

/**
 * Execute the `request_needs_you_decision` Slack Workflow Builder step.
 * Creates a `context_request` hold (or delegates an existing Needs you item) for an active
 * workspace member without granting decision authority over the requester's queue.
 *
 * @param rawInput - Unvalidated workflow step inputs from Slack.
 * @param deps - Optional database and clock overrides.
 * @returns Clean application-owned confirmation payload pointing to Needs you.
 */
export async function executeRequestDecisionStep(
  rawInput: unknown,
  deps: WorkflowStepDeps = {},
): Promise<RequestDecisionStepOutput> {
  const input = parseStepInput(RequestDecisionStepInput, rawInput);
  const database = deps.database ?? db;
  await assertSlackFeatureAllowed(input.organizationId, 'workflow_steps', database);
  const requester = await requireActiveOrgActor(database, input.organizationId, input.actorId);
  if (!requester.userId) {
    throw new CapabilityError('Only a workspace member account can request a decision from Slack.');
  }
  const askedMember = await requireAskedMember(
    database,
    input.organizationId,
    input.askedActorId,
    requester.userId,
  );
  await validateOptionalTask(database, input.organizationId, input.taskId);

  let requestId: string;
  if (input.itemRef) {
    await delegateNeedsYouItem(requester.userId, {
      item: toDelegateItemRef(input.itemRef),
      to: { kind: 'member', actorId: ActorId.parse(askedMember.id) },
      note: input.note,
    });
    requestId = decisionRefKey(input.itemRef);
  } else {
    requestId = await createContextRequestHold(
      database,
      input,
      requester.userId,
      askedMember,
      deps.now ?? new Date(),
    );
  }

  return {
    ok: true,
    step: 'request_needs_you_decision',
    requestId,
    askedActorId: askedMember.id,
    message: 'Sent the request to Needs you.',
    url: '/today',
  };
}
