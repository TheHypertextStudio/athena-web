/**
 * `@docket/api` — directive posture computation and client acknowledgments.
 *
 * Computes the generic directive payload (`computeDirective`) and persists client acknowledgments
 * (`recordAcknowledgment`, `listDirectiveAcknowledgments`) against `day_directive` and
 * `directive_acknowledgment`. Imports `./context` and `./review`.
 */
import type { Database } from '@docket/db';
import { dayDirective, directiveAcknowledgment, genId } from '@docket/db';
import type {
  AcknowledgeDirectiveInput,
  DirectiveOut,
} from '@docket/planning/scheduling-directive-contract';
import { and, desc, eq } from 'drizzle-orm';
import type { z } from 'zod';

import { dailyAcknowledgedAt } from '../daily-plan-compatibility';
import { computeDirectivePosture, dayEndGate, dayStartGate } from '../day-loop';
import { toPlanItem } from '../directive-plan-item';
import { ensureDayDirective, loadCheckIns, loadDayReview } from '../repository';
import type { DayContext, DirectiveReadOptions } from './context';
import { summarizeReview } from './review';

/** Input payload for {@link recordAcknowledgment}. */
export interface RecordAcknowledgmentInput {
  readonly hubId: string;
  readonly clientId: string | null;
  readonly body: AcknowledgeDirectiveInput;
  readonly userId: string | null;
  readonly now: Date;
}

/** Acknowledgment receipt returned by {@link recordAcknowledgment}. */
export interface DirectiveAcknowledgmentReceipt {
  readonly acknowledged: true;
  readonly acknowledgedAt: string;
}

/** Upsert `day_directive` and regenerate `directiveId` only when posture or reason changes. */
async function syncDirectivePosture(
  db: Database,
  context: DayContext,
  posture: ReturnType<typeof computeDirectivePosture>,
  now: Date,
): Promise<{ readonly directiveId: string; readonly agendaAcknowledgedAt: Date | null }> {
  const existing = await ensureDayDirective(db, {
    hubId: context.hubId,
    date: context.date,
    timezone: context.timezone,
    directiveId: genId(),
  });
  let directiveId = existing.directiveId;
  if (existing.posture !== posture.posture || existing.reason !== posture.reason) {
    directiveId = genId();
    await db
      .update(dayDirective)
      .set({
        posture: posture.posture,
        reason: posture.reason,
        directiveId,
        recommendedCalendarItemId: posture.recommended?.calendarItemId ?? null,
        recommendedTaskId: posture.recommended?.taskId ?? null,
        computedAt: now,
      })
      .where(eq(dayDirective.id, existing.id));
  }
  return { directiveId, agendaAcknowledgedAt: existing.agendaAcknowledgedAt };
}

/**
 * Compute and persist the day's directive.
 *
 * @remarks
 * The posture row is upserted, and its `directiveId` is regenerated **only when the posture
 * actually changes** — so a consumer that acknowledges an id is acknowledging the state it saw,
 * and a healthy day produces no directive churn at all.
 *
 * @param db - The database client.
 * @param context - The day, as read by `loadDayContext`.
 * @param options - Optional evaluation instant and base URL for deep links.
 * @returns the directive, ready to serialize.
 */
export async function computeDirective(
  db: Database,
  context: DayContext,
  options: DirectiveReadOptions = {},
): Promise<z.input<typeof DirectiveOut>> {
  const now = options.now ?? new Date();
  const posture = computeDirectivePosture({
    blocks: context.blocks,
    now,
    timezone: context.timezone,
  });
  const persisted = await syncDirectivePosture(db, context, posture, now);

  const review = await loadDayReview(db, context.hubId, context.date);
  const reviewState = summarizeReview(review, context);
  const checkIns = await loadCheckIns(db, context.hubId, context.date);
  const checkInsDue = checkIns.filter(
    (c) => c.respondedAt === null && c.scheduledAt.getTime() <= now.getTime(),
  ).length;

  return {
    schemaVersion: 'directive/1',
    directiveId: persisted.directiveId,
    date: context.date,
    timezone: context.timezone,
    generatedAt: now.toISOString(),
    agendaReadiness: context.readiness,
    plan: context.blocks.map((b) => toPlanItem(b, options.appUrl ?? null)),
    attention: {
      blocked: context.blocks.filter((b) => !b.done && b.end < now.getTime()).length,
      dueToday: context.blocks.filter((b) => !b.done).length,
      approvalsPending: 0,
    },
    posture: posture.posture,
    reason: posture.reason,
    recommendedAction:
      posture.recommended === null
        ? null
        : {
            kind: 'narrow_focus',
            taskId: posture.recommended.taskId,
            calendarItemId: posture.recommended.calendarItemId,
            title: posture.recommended.title,
          },
    gates: [
      dayStartGate({
        agendaReady: context.readiness === 'ready',
        acknowledgedAt: dailyAcknowledgedAt(context, persisted.agendaAcknowledgedAt),
      }),
      dayEndGate({
        reconciled: reviewState.reconciled,
        reflected: reviewState.reflected,
        tomorrowConfirmed: reviewState.tomorrowConfirmed,
        completedAt: review?.completedAt ?? null,
      }),
    ],
    checkInsDue,
  };
}

/**
 * Record a consuming client's acknowledgement of a directive.
 *
 * @remarks
 * Idempotent by upsert on `(hubId, directiveId)`: a retry after a dropped connection overwrites
 * the same row rather than appending a duplicate.
 *
 * Only an id this Hub was actually issued is accepted: the write is preceded by a lookup
 * against `day_directive`, so a caller cannot ack another Hub's directive and an unattended
 * client cannot pile up audit rows keyed by ids that never existed. The check is against the
 * *current* snapshot ids because those are the only ones stored — `directiveId` is overwritten
 * in place when the posture moves — so an ack racing a posture change is refused, and the
 * client re-reads and acks the state that actually stands, which is the honest reading of
 * "acknowledging the state it saw".
 *
 * @param db - The database client.
 * @param input - Hub, client, acknowledgment body, acting user, and timestamp.
 * @returns the acknowledgement receipt, or null when the directiveId was never this Hub's.
 */
export async function recordAcknowledgment(
  db: Database,
  input: RecordAcknowledgmentInput,
): Promise<DirectiveAcknowledgmentReceipt | null> {
  const issued = await db
    .select({ id: dayDirective.id })
    .from(dayDirective)
    .where(
      and(
        eq(dayDirective.hubId, input.hubId),
        eq(dayDirective.directiveId, input.body.directiveId),
      ),
    )
    .limit(1);
  if (issued.length === 0) return null;

  const values = {
    hubId: input.hubId,
    directiveId: input.body.directiveId,
    clientId: input.clientId,
    appliedPosture: input.body.appliedPosture,
    enforced: input.body.enforced,
    note: input.body.note ?? null,
    acknowledgedByUserId: input.userId,
  };
  await db
    .insert(directiveAcknowledgment)
    .values(values)
    .onConflictDoUpdate({
      target: [directiveAcknowledgment.hubId, directiveAcknowledgment.directiveId],
      set: { ...values, updatedAt: input.now },
    });
  return { acknowledged: true, acknowledgedAt: input.now.toISOString() };
}

/**
 * List recorded directive acknowledgments for a Hub, newest updated first.
 *
 * @param db - The database client.
 * @param hubId - The Hub whose acknowledgments to list.
 * @param limit - Maximum rows to return.
 * @returns the acknowledgment rows ordered newest first.
 */
export async function listDirectiveAcknowledgments(
  db: Database,
  hubId: string,
  limit = 20,
): Promise<(typeof directiveAcknowledgment.$inferSelect)[]> {
  return await db
    .select()
    .from(directiveAcknowledgment)
    .where(eq(directiveAcknowledgment.hubId, hubId))
    .orderBy(desc(directiveAcknowledgment.updatedAt))
    .limit(limit);
}
