/** Move planned work between days, record the deferral, and post the reason on the task. */
import { canActor } from '@docket/authz';
import { actor, comment, dailyPlanDay, dailyPlanItem, db, planningEvent } from '@docket/db';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { NotFoundError } from '../error';
import { authoredContent } from '../lib/provenance/authored-content';
import { projectCommentWrite } from '../routes/comments';
import { recordPlanningEvents } from './planning-events';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Why work is moving again. */
export const DeferralReason = z.discriminatedUnion('kind', [
  z.object({
    kind: z.enum(['blocked', 'not_important', 'needs_info']),
    note: z.string().trim().max(1000).optional(),
  }),
  z.object({ kind: z.literal('other'), note: z.string().trim().min(1).max(1000) }),
]);
/** Why work is moving again. */
export type DeferralReason = z.infer<typeof DeferralReason>;

const REASON_TEXT: Readonly<Record<Exclude<DeferralReason['kind'], 'other'>, string>> = {
  blocked: 'Blocked',
  not_important: 'Not important right now',
  needs_info: 'Needs more information',
};

/** One task leaving one day of a person's plan. */
export interface TaskDeferral {
  readonly userId: string;
  readonly hubId: string;
  readonly date: string;
  readonly taskId: string;
  readonly organizationId: string;
}

/** Where the work goes, and how the day it leaves is treated. */
export interface TaskDeferralMove extends TaskDeferral {
  readonly targetDate: string;
  /** Take the item off the day it leaves. False for a client that removes it itself. */
  readonly clearSource: boolean;
  readonly reason: DeferralReason | null;
}

/** Whether the person has confirmed the day, after which only a revision may change it. */
async function isAccepted(tx: Transaction, hubId: string, date: string): Promise<boolean> {
  const [day] = await tx
    .select({ accepted: dailyPlanDay.accepted })
    .from(dailyPlanDay)
    .where(and(eq(dailyPlanDay.hubId, hubId), eq(dailyPlanDay.date, date)))
    .limit(1);
  return Boolean(day?.accepted);
}

/** The person's plan item for the task on one day. */
function itemOn(input: TaskDeferral, date: string) {
  return and(
    eq(dailyPlanItem.hubId, input.hubId),
    eq(dailyPlanItem.date, date),
    eq(dailyPlanItem.refTaskId, input.taskId),
  );
}

/** Put the task on the target day once, moving the existing item when the day allows it. */
async function placeOnTarget(tx: Transaction, input: TaskDeferralMove): Promise<string> {
  const [existing] = await tx
    .select({ id: dailyPlanItem.id })
    .from(dailyPlanItem)
    .where(itemOn(input, input.targetDate))
    .limit(1);
  const clear = input.clearSource && !(await isAccepted(tx, input.hubId, input.date));
  if (existing) {
    if (clear) await tx.delete(dailyPlanItem).where(itemOn(input, input.date));
    return existing.id;
  }
  if (clear) {
    const [moved] = await tx
      .update(dailyPlanItem)
      .set({ date: input.targetDate, timeboxStartsAt: null, timeboxEndsAt: null })
      .where(itemOn(input, input.date))
      .returning({ id: dailyPlanItem.id });
    if (moved) return moved.id;
  }
  const [created] = await tx
    .insert(dailyPlanItem)
    .values({
      hubId: input.hubId,
      date: input.targetDate,
      refOrganizationId: input.organizationId,
      refTaskId: input.taskId,
    })
    .returning({ id: dailyPlanItem.id });
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!created) throw new Error('daily plan item insert returned no row');
  return created.id;
}

/** The caller's actor when they may contribute to the task, which posting on it requires. */
async function contributingActor(input: TaskDeferral): Promise<string | null> {
  const [member] = await db
    .select({ id: actor.id })
    .from(actor)
    .where(
      and(
        eq(actor.userId, input.userId),
        eq(actor.organizationId, input.organizationId),
        eq(actor.kind, 'human'),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    )
    .limit(1);
  if (!member) return null;
  const grant = await canActor(
    member.id,
    'contribute',
    { kind: 'task', id: input.taskId, orgId: input.organizationId },
    db,
  );
  return grant.allow ? member.id : null;
}

/** The comment that tells everyone on the task when it moved to and why. */
function reasonBody(targetDate: string, reason: DeferralReason): string {
  const day = new Date(`${targetDate}T00:00:00.000Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
  if (reason.kind === 'other') return `Deferred to ${day}. ${reason.note}`;
  const text = `Deferred to ${day}. ${REASON_TEXT[reason.kind]}.`;
  return reason.note ? `${text} ${reason.note}` : text;
}

/**
 * Move a task to a later day and record that it was deferred.
 *
 * @param input - The task, both days, and the reason when the person gave one.
 * @returns the plan item on the target day.
 */
export async function deferTask(input: TaskDeferralMove): Promise<string> {
  const { reason } = input;
  const authorId = reason ? await contributingActor(input) : null;
  const { planItemId, post } = await db.transaction(async (tx) => {
    const id = await placeOnTarget(tx, input);
    await recordPlanningEvents(tx, [
      {
        hubId: input.hubId,
        userId: input.userId,
        date: input.date,
        taskId: input.taskId,
        organizationId: input.organizationId,
        kind: 'deferred',
        destinationDate: input.targetDate,
      },
    ]);
    if (!reason || !authorId) return { planItemId: id, post: null };
    const [row] = await tx
      .insert(comment)
      .values({
        organizationId: input.organizationId,
        ...authoredContent(authorId, 'comment'),
        subjectType: 'task',
        subjectId: input.taskId,
        body: reasonBody(input.targetDate, reason),
        createdBy: authorId,
      })
      .returning();
    return { planItemId: id, post: row ?? null };
  });
  if (post) await projectCommentWrite(input.organizationId, post);
  return planItemId;
}

/**
 * Bring deferred work back to the day it left, as Undo does.
 *
 * @param input - The task and the day it was deferred from.
 * @throws NotFoundError when the task was not deferred from that day.
 */
export async function undoTaskDeferral(input: Omit<TaskDeferral, 'organizationId'>): Promise<void> {
  await db.transaction(async (tx) => {
    const deferral = and(
      eq(planningEvent.hubId, input.hubId),
      eq(planningEvent.date, input.date),
      eq(planningEvent.taskId, input.taskId),
      eq(planningEvent.kind, 'deferred'),
    );
    const [event] = await tx
      .select({
        destinationDate: planningEvent.destinationDate,
        organizationId: planningEvent.organizationId,
      })
      .from(planningEvent)
      .where(deferral)
      .orderBy(desc(planningEvent.at))
      .limit(1);
    if (!event?.destinationDate) throw new NotFoundError('Deferral not found');
    const moved = { ...input, organizationId: event.organizationId };
    await tx.delete(planningEvent).where(deferral);
    const [onSource] = await tx
      .select({ id: dailyPlanItem.id })
      .from(dailyPlanItem)
      .where(itemOn(moved, input.date))
      .limit(1);
    const target = itemOn(moved, event.destinationDate);
    if (onSource || (await isAccepted(tx, input.hubId, input.date))) {
      await tx.delete(dailyPlanItem).where(target);
    } else {
      await tx.update(dailyPlanItem).set({ date: input.date }).where(target);
    }
  });
}
