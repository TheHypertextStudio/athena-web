/**
 * `@docket/api` — shared daily planning service backing REST and MCP.
 */
import { actor, dailyPlanDay, db, hub, task } from '@docket/db';
import {
  AcceptedDailyPlan,
  acceptDailyDraft,
  reviseDailyPlan,
  type DailyPlanSnapshot,
} from '@docket/planning/daily-plan-flow';
import { localDateString } from '@docket/planning/zoned-time';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import { ConflictError, NotFoundError, ValidationError } from '../../error';
import { resolveResourceAccess, resourceAccessKey } from '../../permissions/resource-access';
import { projectAcceptedDailyPlan } from '../../routes/daily-plan-confirm-write';
import { saveDailyDraft } from '../../routes/daily-plan-draft-write';
import { buildTaskViewFilter } from '../../routes/task-helpers';
import { findDeferralDay } from '../deferral-day';
import { loadDeferralFriction } from '../deferral-history';
import { draftRemovalEvents, planBeforeSave, recordPlanningEvents } from '../planning-events';
import { loadSchedulingPreferences } from '../scheduling/repository';
import { type DeferralReason, deferTask, undoTaskDeferral } from '../task-deferral';

/** One daily planning resume step. */
export type DailyPlanResumeStep = 'review_yesterday' | 'plan_today' | 'review_plan';

/** A task named by a draft or plan item, in the organization the caller says owns it. */
export interface PlannedTaskRef {
  readonly organizationId: string;
  readonly taskId: string;
}

/** Resolve (or 404) the caller's Hub id from the user id. */
export async function resolveHubId(userId: string): Promise<string> {
  const [row] = await db.select({ id: hub.id }).from(hub).where(eq(hub.userId, userId)).limit(1);
  if (!row) throw new NotFoundError('Hub not found');
  return row.id;
}

/**
 * Assert that the user is an active human viewer of every referenced task.
 *
 * @throws {NotFoundError} When any task is missing, archived, or not visible to the caller.
 */
export async function requireViewableTasks(
  userId: string,
  refs: readonly PlannedTaskRef[],
): Promise<void> {
  if (refs.length === 0) return;
  const organizationIds = [...new Set(refs.map((ref) => ref.organizationId))];
  const [callers, tasks] = await Promise.all([
    db
      .select({ id: actor.id, organizationId: actor.organizationId })
      .from(actor)
      .where(
        and(
          eq(actor.userId, userId),
          inArray(actor.organizationId, organizationIds),
          eq(actor.kind, 'human'),
          eq(actor.status, 'active'),
          isNull(actor.archivedAt),
        ),
      ),
    db
      .select({
        id: task.id,
        organizationId: task.organizationId,
        teamId: task.teamId,
        projectId: task.projectId,
        programId: task.programId,
        visibility: task.visibility,
      })
      .from(task)
      .where(
        and(
          inArray(task.id, [...new Set(refs.map((ref) => ref.taskId))]),
          inArray(task.organizationId, organizationIds),
          isNull(task.archivedAt),
        ),
      ),
  ]);
  const canView = new Map(
    await Promise.all(
      callers.map(
        async (caller) =>
          [
            caller.organizationId,
            await buildTaskViewFilter(caller.organizationId, caller.id),
          ] as const,
      ),
    ),
  );
  const found = new Map(tasks.map((row) => [row.id, row]));
  for (const ref of refs) {
    const row = found.get(ref.taskId);
    if (row?.organizationId !== ref.organizationId || !canView.get(ref.organizationId)?.(row)) {
      throw new NotFoundError('Task not found');
    }
  }
}

/** Input for {@link saveDailyDayDraft}. */
export interface SaveDailyDayDraftInput {
  readonly hubId: string;
  readonly userId: string;
  readonly date: string;
  readonly draft: DailyPlanSnapshot;
  readonly resumeStep: DailyPlanResumeStep;
  readonly expectedRevision?: number | undefined;
}

/** Save a resumable daily planning draft and record removal events. */
export async function saveDailyDayDraft(
  input: SaveDailyDayDraftInput,
): Promise<typeof dailyPlanDay.$inferSelect> {
  if (input.draft.date !== input.date) {
    throw new ValidationError([
      { path: ['draft', 'date'], message: 'Draft date must match the requested day' },
    ]);
  }
  await requireViewableTasks(input.userId, input.draft.tasks);
  const [before] = await db
    .select()
    .from(dailyPlanDay)
    .where(and(eq(dailyPlanDay.hubId, input.hubId), eq(dailyPlanDay.date, input.date)))
    .limit(1);
  const row = await saveDailyDraft({
    hubId: input.hubId,
    date: input.date,
    draft: input.draft,
    resumeStep: input.resumeStep,
    ...(input.expectedRevision !== undefined ? { expectedRevision: input.expectedRevision } : {}),
  });
  await recordPlanningEvents(
    db,
    await draftRemovalEvents({
      hubId: input.hubId,
      userId: input.userId,
      date: input.date,
      previous: planBeforeSave(before),
      next: input.draft,
    }),
  );
  return row;
}

/** Input for {@link confirmDailyPlanDraft}. */
export interface ConfirmDailyPlanDraftInput {
  readonly hubId: string;
  readonly userId: string;
  readonly date: string;
  readonly expectedRevision?: number | undefined;
}

/** Confirm the current draft into accepted daily-plan history and project its blocks. */
export async function confirmDailyPlanDraft(
  input: ConfirmDailyPlanDraftInput,
): Promise<typeof dailyPlanDay.$inferSelect> {
  const [existing] = await db
    .select()
    .from(dailyPlanDay)
    .where(and(eq(dailyPlanDay.hubId, input.hubId), eq(dailyPlanDay.date, input.date)))
    .limit(1);
  if (!existing?.draft)
    throw new ConflictError('No draft is ready to confirm', 'changed_elsewhere');
  if (input.expectedRevision !== undefined && input.expectedRevision !== existing.revision) {
    throw new ConflictError('The planning draft changed before confirmation', 'changed_elsewhere');
  }
  const confirmedDraft = existing.draft;
  await requireViewableTasks(input.userId, confirmedDraft.tasks);
  const acceptedAt = new Date().toISOString();
  const preferences = await loadSchedulingPreferences(db, input.hubId);
  const accepted = existing.accepted
    ? reviseDailyPlan(AcceptedDailyPlan.parse(existing.accepted), confirmedDraft, acceptedAt)
    : acceptDailyDraft(confirmedDraft, acceptedAt);
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(dailyPlanDay)
      .set({
        draft: null,
        accepted,
        resumeStep: 'plan_today',
        revision: sql`${dailyPlanDay.revision} + 1`,
      })
      .where(
        and(
          eq(dailyPlanDay.hubId, input.hubId),
          eq(dailyPlanDay.date, input.date),
          eq(dailyPlanDay.draft, confirmedDraft),
          eq(dailyPlanDay.revision, existing.revision),
        ),
      )
      .returning();
    if (!updated)
      throw new ConflictError(
        'The planning draft changed before confirmation',
        'changed_elsewhere',
      );
    await projectAcceptedDailyPlan(tx, {
      hubId: input.hubId,
      date: input.date,
      snapshot: confirmedDraft,
      acceptedAt: accepted.original.acceptedAt,
      timezone: preferences.timezone,
    });
    return updated;
  });
}

/** Input for {@link deferDayTask}. */
export interface DeferDayTaskInput {
  readonly userId: string;
  readonly hubId: string;
  readonly date: string;
  readonly taskId: string;
  readonly organizationId: string;
  readonly targetDate?: string | undefined;
  readonly reason?: DeferralReason | undefined;
}

/** Move a task to a later day, enforcing deferral friction rules. */
export async function deferDayTask(input: DeferDayTaskInput) {
  if (input.targetDate !== undefined && input.targetDate <= input.date) {
    throw new ValidationError([{ path: ['targetDate'], message: 'Choose a later date' }]);
  }
  const ref = { id: input.taskId, organizationId: input.organizationId, kind: 'task' as const };
  const access = await resolveResourceAccess(input.userId, [ref]);
  if (!access.get(resourceAccessKey(ref))?.canView) throw new NotFoundError('Task not found');

  const friction = await loadDeferralFriction({
    hubId: input.hubId,
    date: input.date,
    taskId: input.taskId,
  });
  const chosenHere = input.targetDate === undefined;
  if (chosenHere && friction.level === 'reason_required' && !input.reason) {
    throw new ConflictError('This deferral needs a reason', 'defer_reason_required');
  }
  const { timezone } = await loadSchedulingPreferences(db, input.hubId);
  const targetDate =
    input.targetDate ??
    (await findDeferralDay({
      userId: input.userId,
      hubId: input.hubId,
      timezone,
      date: input.date,
      today: localDateString(new Date(), timezone),
      taskId: input.taskId,
    }));
  const planItemId = await deferTask({
    userId: input.userId,
    hubId: input.hubId,
    date: input.date,
    taskId: input.taskId,
    organizationId: input.organizationId,
    targetDate,
    clearSource: chosenHere,
    reason: input.reason ?? null,
  });
  return { taskId: input.taskId, date: input.date, targetDate, planItemId, friction };
}

/** Input for {@link undoDayDeferral}. */
export interface UndoDayDeferralInput {
  readonly userId: string;
  readonly hubId: string;
  readonly date: string;
  readonly taskId: string;
}

/** Undo a task deferral from a day. */
export async function undoDayDeferral(input: UndoDayDeferralInput): Promise<void> {
  await undoTaskDeferral(input);
}
