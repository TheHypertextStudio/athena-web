/**
 * `@docket/api` — signed control verification and live permission checks for Anchor Card actions.
 */
import { actor, dailyPlanItem, db, slackAnchorCard, task, type Database } from '@docket/db';
import { localDateString } from '@docket/planning/zoned-time';
import { and, eq, isNull } from 'drizzle-orm';

import { diffTaskFields, recordTaskChanges, resolveTaskChangeLabels } from '../../lib/task-audit';
import { setTaskState } from '../../lib/task-state';
import { enqueueSearchUpsert } from '../../search/write-through';
import { assertTaskCapability, buildTaskViewFilter } from '../../routes/task-helpers';
import { createTimeRecord } from '../../time/commands';
import { resolveHubId } from '../daily-plan/service';
import {
  isCompactAnchorCardControlToken,
  verifyAnchorCardControl,
  verifyCompactAnchorCardControl,
  type AnchorCardActionKind,
  type AnchorCardControl,
} from './anchor-card-blocks';

/** Input for scheduling a debounced Anchor Card update after a task mutation. */
export interface ScheduleAnchorCardUpdateInput {
  readonly organizationId: string;
  readonly taskId: string;
  readonly nowMs?: number;
  readonly debounceMs?: number;
}

/** Input for {@link handleAnchorCardAction}. */
export interface HandleAnchorCardActionInput {
  /** Raw signed token submitted from Slack's overflow menu. */
  readonly token: string;
  /** Authenticated Docket Better Auth user ID resolved from the acting Slack user. */
  readonly actingUserId: string;
  /** Slack workspace/team ID delivered by Slack's signed interaction payload. */
  readonly slackTeamId: string;
  /** Optional Slack channel ID delivered by Slack's signed interaction payload. */
  readonly slackChannelId?: string;
  /** Slack `message.ts` of the Anchor Card itself (required for compact overflow tokens). */
  readonly anchorMessageTs?: string;
  /** Optional state key selected from a follow-up status picker modal. */
  readonly selectedState?: string;
  /** Optional calendar date override (`YYYY-MM-DD`) for `add_to_today`. */
  readonly todayDate?: string;
  /** Optional current epoch milliseconds for deterministic tests. */
  readonly nowMs?: number;
}

/** Input passed to an injected timer-start dependency in {@link HandleAnchorCardActionDeps}. */
export interface StartAnchorCardTimerInput {
  readonly userId: string;
  readonly organizationId: string;
  readonly taskId: string;
  readonly title: string;
}

/** Optional overrides for {@link handleAnchorCardAction}. */
export interface HandleAnchorCardActionDeps {
  readonly database?: Database;
  readonly startTimer?: (input: StartAnchorCardTimerInput) => Promise<void>;
  readonly scheduleCardUpdate?: (input: ScheduleAnchorCardUpdateInput) => Promise<number>;
}

/** Failure codes returned by {@link handleAnchorCardAction}. */
export type AnchorCardActionFailureReason =
  | 'invalid_token'
  | 'workspace_mismatch'
  | 'forbidden'
  | 'not_found'
  | 'needs_status_selection'
  | 'invalid_state';

/** Success result returned by {@link handleAnchorCardAction}. */
export interface AnchorCardActionSuccess {
  readonly ok: true;
  readonly action: AnchorCardActionKind;
  readonly taskId: string;
  readonly organizationId: string;
  readonly message: string;
}

/** Failure result returned by {@link handleAnchorCardAction}. */
export interface AnchorCardActionFailure {
  readonly ok: false;
  readonly reason: AnchorCardActionFailureReason;
  readonly message: string;
  readonly taskId?: string;
  readonly organizationId?: string;
}

/** Result union returned by {@link handleAnchorCardAction}. */
export type HandleAnchorCardActionResult = AnchorCardActionSuccess | AnchorCardActionFailure;

type TaskRow = typeof task.$inferSelect;
type CardScheduler = (input: ScheduleAnchorCardUpdateInput) => Promise<number>;
type TimerStarter = (input: StartAnchorCardTimerInput) => Promise<void>;

interface AuthorizedActionContext {
  readonly database: Database;
  readonly control: AnchorCardControl;
  readonly actorId: string;
  readonly userId: string;
  readonly target: TaskRow;
  readonly nowMs: number;
  readonly selectedState?: string;
  readonly todayDate: string;
  readonly schedule: CardScheduler;
  readonly startTimer: TimerStarter;
}

async function resolveActiveHumanActorId(
  database: Database,
  userId: string,
  organizationId: string,
): Promise<string | null> {
  const [row] = await database
    .select({ id: actor.id })
    .from(actor)
    .where(
      and(
        eq(actor.userId, userId),
        eq(actor.organizationId, organizationId),
        eq(actor.kind, 'human'),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

async function authorizeAction(
  database: Database,
  control: AnchorCardControl,
  actorId: string,
  target: TaskRow,
): Promise<AnchorCardActionFailure | null> {
  try {
    if (control.kind === 'assign_to_me') {
      await assertTaskCapability(control.organizationId, actorId, target, 'assign', database);
      return null;
    }
    if (control.kind === 'change_status') {
      await assertTaskCapability(control.organizationId, actorId, target, 'contribute', database);
      return null;
    }
    const canView = await buildTaskViewFilter(control.organizationId, actorId, database);
    if (!canView(target)) {
      return { ok: false, reason: 'not_found', message: 'Task not found.' };
    }
    return null;
  } catch (error) {
    if (error instanceof Error && error.name === 'NotFoundError') {
      return { ok: false, reason: 'not_found', message: 'Task not found.' };
    }
    return {
      ok: false,
      reason: 'forbidden',
      message: 'You do not have permission to update this task.',
    };
  }
}

async function applyAssignToMe(
  ctx: AuthorizedActionContext,
): Promise<HandleAnchorCardActionResult> {
  if (ctx.target.assigneeId === ctx.actorId) {
    return {
      ok: true,
      action: 'assign_to_me',
      taskId: ctx.target.id,
      organizationId: ctx.control.organizationId,
      message: 'Task is already assigned to you.',
    };
  }
  const [updated] = await ctx.database
    .update(task)
    .set({ assigneeId: ctx.actorId })
    .where(
      and(
        eq(task.id, ctx.target.id),
        eq(task.organizationId, ctx.control.organizationId),
        isNull(task.archivedAt),
      ),
    )
    .returning();
  if (!updated) {
    return { ok: false, reason: 'not_found', message: 'Task not found.' };
  }
  const changes = await resolveTaskChangeLabels(
    ctx.control.organizationId,
    diffTaskFields(ctx.target, updated),
  );
  await recordTaskChanges({
    organizationId: ctx.control.organizationId,
    taskId: ctx.target.id,
    title: ctx.target.title,
    actorId: ctx.actorId,
    changes,
  });
  await enqueueSearchUpsert(ctx.control.organizationId, 'task', ctx.target.id);
  await ctx.schedule({
    organizationId: ctx.control.organizationId,
    taskId: ctx.target.id,
    nowMs: ctx.nowMs,
  });
  return {
    ok: true,
    action: 'assign_to_me',
    taskId: ctx.target.id,
    organizationId: ctx.control.organizationId,
    message: 'Assigned task to you.',
  };
}

async function applyChangeStatus(
  ctx: AuthorizedActionContext,
): Promise<HandleAnchorCardActionResult> {
  const nextState = ctx.selectedState ?? ctx.control.targetState;
  if (!nextState) {
    return {
      ok: false,
      reason: 'needs_status_selection',
      taskId: ctx.target.id,
      organizationId: ctx.control.organizationId,
      message: 'Choose a workflow status to apply.',
    };
  }
  try {
    const updated = await setTaskState({
      organizationId: ctx.control.organizationId,
      taskId: ctx.target.id,
      state: nextState,
      actorId: ctx.actorId,
    });
    if (!updated) {
      return { ok: false, reason: 'not_found', message: 'Task not found.' };
    }
    await ctx.schedule({
      organizationId: ctx.control.organizationId,
      taskId: ctx.target.id,
      nowMs: ctx.nowMs,
    });
    return {
      ok: true,
      action: 'change_status',
      taskId: ctx.target.id,
      organizationId: ctx.control.organizationId,
      message: `Updated status to ${updated.state}.`,
    };
  } catch {
    return {
      ok: false,
      reason: 'invalid_state',
      taskId: ctx.target.id,
      organizationId: ctx.control.organizationId,
      message: 'That status is not available for this task.',
    };
  }
}

async function applyAddToToday(
  ctx: AuthorizedActionContext,
): Promise<HandleAnchorCardActionResult> {
  const hubId = await resolveHubId(ctx.userId);
  const [existing] = await ctx.database
    .select({ id: dailyPlanItem.id })
    .from(dailyPlanItem)
    .where(
      and(
        eq(dailyPlanItem.hubId, hubId),
        eq(dailyPlanItem.date, ctx.todayDate),
        eq(dailyPlanItem.refOrganizationId, ctx.control.organizationId),
        eq(dailyPlanItem.refTaskId, ctx.target.id),
      ),
    )
    .limit(1);
  if (!existing) {
    await ctx.database.insert(dailyPlanItem).values({
      hubId,
      refOrganizationId: ctx.control.organizationId,
      refTaskId: ctx.target.id,
      date: ctx.todayDate,
      status: 'planned',
    });
  }
  return {
    ok: true,
    action: 'add_to_today',
    taskId: ctx.target.id,
    organizationId: ctx.control.organizationId,
    message: existing ? 'Task is already in Today.' : 'Added task to Today.',
  };
}

async function applyStartTimer(
  ctx: AuthorizedActionContext,
): Promise<HandleAnchorCardActionResult> {
  await ctx.startTimer({
    userId: ctx.userId,
    organizationId: ctx.control.organizationId,
    taskId: ctx.target.id,
    title: ctx.target.title,
  });
  return {
    ok: true,
    action: 'start_timer',
    taskId: ctx.target.id,
    organizationId: ctx.control.organizationId,
    message: 'Started timer for this task.',
  };
}

async function defaultStartTimer(input: StartAnchorCardTimerInput): Promise<void> {
  await createTimeRecord(input.userId, {
    captureSource: 'live',
    startNow: true,
    context: {
      label: input.title,
      organizationId: input.organizationId,
      taskId: input.taskId,
      contextualRefs: [],
    },
  });
}

async function resolveCompactControlContext(
  database: Database,
  input: HandleAnchorCardActionInput,
  nowMs: number,
): Promise<AnchorCardControl | AnchorCardActionFailure> {
  if (!input.slackChannelId || !input.anchorMessageTs) {
    return {
      ok: false,
      reason: 'invalid_token',
      message: 'This Slack action link expired or could not be verified.',
    };
  }
  const [card] = await database
    .select({
      organizationId: slackAnchorCard.organizationId,
      taskId: slackAnchorCard.taskId,
      teamId: slackAnchorCard.teamId,
      channelId: slackAnchorCard.channelId,
      sourceMessageTs: slackAnchorCard.sourceMessageTs,
    })
    .from(slackAnchorCard)
    .where(
      and(
        eq(slackAnchorCard.teamId, input.slackTeamId),
        eq(slackAnchorCard.channelId, input.slackChannelId),
        eq(slackAnchorCard.anchorMessageTs, input.anchorMessageTs),
      ),
    )
    .limit(1);
  if (!card) {
    return {
      ok: false,
      reason: 'invalid_token',
      message: 'This Slack action link expired or could not be verified.',
    };
  }
  const control = verifyCompactAnchorCardControl(input.token, card, nowMs);
  if (!control) {
    return {
      ok: false,
      reason: 'invalid_token',
      message: 'This Slack action link expired or could not be verified.',
    };
  }
  return control;
}

async function validateControlContext(
  database: Database,
  input: HandleAnchorCardActionInput,
  nowMs: number,
): Promise<AnchorCardControl | AnchorCardActionFailure> {
  if (isCompactAnchorCardControlToken(input.token)) {
    return resolveCompactControlContext(database, input, nowMs);
  }
  const control = verifyAnchorCardControl(input.token, nowMs);
  if (!control) {
    return {
      ok: false,
      reason: 'invalid_token',
      message: 'This Slack action link expired or could not be verified.',
    };
  }
  const channelMismatch =
    input.slackChannelId !== undefined && input.slackChannelId !== control.channelId;
  if (input.slackTeamId !== control.teamId || channelMismatch) {
    return {
      ok: false,
      reason: 'workspace_mismatch',
      message: 'This action does not match the current Slack channel.',
    };
  }
  return control;
}

function dispatchAction(ctx: AuthorizedActionContext): Promise<HandleAnchorCardActionResult> {
  switch (ctx.control.kind) {
    case 'assign_to_me':
      return applyAssignToMe(ctx);
    case 'change_status':
      return applyChangeStatus(ctx);
    case 'add_to_today':
      return applyAddToToday(ctx);
    case 'start_timer':
      return applyStartTimer(ctx);
  }
}

interface LoadedAuthorizedTarget {
  readonly actorId: string;
  readonly target: TaskRow;
}

async function loadAuthorizedTarget(
  database: Database,
  control: AnchorCardControl,
  userId: string,
): Promise<LoadedAuthorizedTarget | AnchorCardActionFailure> {
  const actorId = await resolveActiveHumanActorId(database, userId, control.organizationId);
  if (!actorId) {
    return {
      ok: false,
      reason: 'forbidden',
      message: 'You do not have access to this Docket workspace.',
    };
  }
  const [target] = await database
    .select()
    .from(task)
    .where(
      and(
        eq(task.id, control.taskId),
        eq(task.organizationId, control.organizationId),
        isNull(task.archivedAt),
      ),
    )
    .limit(1);
  if (!target) {
    return { ok: false, reason: 'not_found', message: 'Task not found.' };
  }
  const authFailure = await authorizeAction(database, control, actorId, target);
  if (authFailure) return authFailure;
  return { actorId, target };
}

/**
 * Verify a signed Anchor Card control token and live workspace permissions, then run the action.
 *
 * @param input - Signed token, acting Docket user, Slack context, and optional status/date input.
 * @param deps - Optional database, timer, and scheduler overrides for tests.
 * @param fallbackSchedule - Default debounced card updater supplied by `anchor-cards.ts`.
 * @returns Typed success or application-owned failure result.
 */
export async function handleAnchorCardAction(
  input: HandleAnchorCardActionInput,
  deps: HandleAnchorCardActionDeps = {},
  fallbackSchedule?: CardScheduler,
): Promise<HandleAnchorCardActionResult> {
  const nowMs = input.nowMs ?? Date.now();
  const database = deps.database ?? db;
  const validated = await validateControlContext(database, input, nowMs);
  if ('ok' in validated) return validated;

  const loaded = await loadAuthorizedTarget(database, validated, input.actingUserId);
  if ('ok' in loaded) return loaded;

  const schedule: CardScheduler = deps.scheduleCardUpdate ?? fallbackSchedule ?? (async () => 0);

  return dispatchAction({
    database,
    control: validated,
    actorId: loaded.actorId,
    userId: input.actingUserId,
    target: loaded.target,
    nowMs,
    ...(input.selectedState !== undefined ? { selectedState: input.selectedState } : {}),
    todayDate: input.todayDate ?? localDateString(new Date(nowMs), 'UTC'),
    schedule,
    startTimer: deps.startTimer ?? defaultStartTimer,
  });
}
