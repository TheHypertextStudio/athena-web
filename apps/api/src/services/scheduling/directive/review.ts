/**
 * `@docket/api` — end-of-day review materialization, reconciliation, reflection, and tomorrow handoff.
 *
 * Manages the three-step evening flow (`reconcile`, `reflect`, `prepare_tomorrow`) against
 * `day_review` and stamps `day_directive.reviewCompletedAt` once confirmed. Depends only on
 * `./context`.
 */
import type { Database } from '@docket/db';
import { dayDirective, dayReview } from '@docket/db';
import type {
  DayReviewOut,
  ReconcileDisposition,
  ReviewPromptKey,
  ReviewStepKey,
} from '@docket/planning/scheduling-directive-contract';
import { REVIEW_PROMPT_KEYS } from '@docket/planning/scheduling-directive-contract';
import { addDays, instantAt } from '@docket/planning/zoned-time';
import { and, eq } from 'drizzle-orm';
import type { z } from 'zod';

import { dayEndGate } from '../day-loop';
import { loadDayReview } from '../repository';
import type { DayContext } from './context';

/** The fixed questions the end-of-day review asks, in order. */
const REVIEW_PROMPTS: Readonly<Record<ReviewPromptKey, string>> = Object.freeze({
  what_moved: 'What actually moved today?',
  what_blocked: 'What got in the way?',
  what_changes_tomorrow: 'What should be different tomorrow?',
});

/** Titles for the three steps of the evening flow. */
const REVIEW_STEP_TITLES: Readonly<Record<ReviewStepKey, string>> = Object.freeze({
  reconcile: 'Decide on unfinished work',
  reflect: 'Review the day',
  prepare_tomorrow: "Confirm tomorrow's agenda",
});

/** Summary of the three evening review step states. */
export interface ReviewSummary {
  readonly reconciled: boolean;
  readonly reflected: boolean;
  readonly tomorrowConfirmed: boolean;
  readonly outstandingItems: number;
}

/** Input payload for {@link disposeReviewItem}. */
export interface DisposeReviewItemInput {
  readonly hubId: string;
  readonly date: string;
  readonly key: string;
  readonly disposition: ReconcileDisposition;
  readonly rescheduledTo: string | null;
  readonly reason: string | null;
}

/** Input payload for {@link answerReviewPrompt}. */
export interface AnswerReviewPromptInput {
  readonly hubId: string;
  readonly date: string;
  readonly key: ReviewPromptKey;
  readonly answer: string;
}

/** The outcome of confirming tomorrow. */
export type ConfirmTomorrowResult =
  | { readonly status: 'confirmed'; readonly completed: boolean }
  | { readonly status: 'blocked'; readonly outstanding: ReviewStepKey[] };

/** Input payload for {@link confirmTomorrow}. */
export interface ConfirmTomorrowInput {
  readonly acceptedKeys: readonly string[];
  readonly now: Date;
}

/**
 * Compute the three step states of an evening review, whether or not one has been started.
 *
 * @param review - Existing `day_review` row or null if never opened.
 * @param context - The day context.
 * @returns step completion flags and remaining item count.
 */
export function summarizeReview(
  review: typeof dayReview.$inferSelect | null,
  context: DayContext,
): ReviewSummary {
  const unfinished = context.blocks.filter((b) => !b.done).length;
  if (review === null) {
    return {
      reconciled: unfinished === 0,
      reflected: false,
      tomorrowConfirmed: false,
      outstandingItems: unfinished,
    };
  }
  const outstandingItems = review.items.filter((i) => i.disposition === null).length;
  const answered = REVIEW_PROMPT_KEYS.every((key) => (review.answers[key] ?? '').trim().length > 0);
  return {
    reconciled: outstandingItems === 0,
    reflected: answered,
    tomorrowConfirmed: review.tomorrowConfirmedAt !== null,
    outstandingItems,
  };
}

/** Load an existing `day_review` row or materialize it once from unfinished blocks. */
async function ensureDayReviewRow(
  db: Database,
  context: DayContext,
): Promise<typeof dayReview.$inferSelect> {
  const existing = await loadDayReview(db, context.hubId, context.date);
  if (existing !== null) return existing;

  const items = context.blocks
    .filter((b) => !b.done)
    .map((b) => ({
      key: b.calendarItemId,
      calendarItemId: b.calendarItemId,
      taskId: b.taskId,
      organizationId: b.organizationId,
      title: b.title,
      shape: b.shape,
      startsAt: new Date(b.start).toISOString(),
      endsAt: new Date(b.end).toISOString(),
      disposition: null,
      rescheduledTo: null,
      reason: null,
    }));
  const inserted = await db
    .insert(dayReview)
    .values({
      hubId: context.hubId,
      date: context.date,
      timezone: context.timezone,
      items,
      answers: {},
      tomorrowProposals: [],
    })
    .onConflictDoNothing()
    .returning();
  const review = inserted[0] ?? (await loadDayReview(db, context.hubId, context.date));
  /* v8 ignore next -- @preserve defensive: the insert-or-read above always yields a row */
  if (review === null) throw new Error('day review upsert returned no row');
  return review;
}

/** Build the ordered progress steps for an evening review response. */
function buildReviewSteps(
  review: typeof dayReview.$inferSelect,
  state: ReviewSummary,
): z.input<typeof DayReviewOut>['steps'] {
  return [
    {
      key: 'reconcile',
      title: REVIEW_STEP_TITLES.reconcile,
      complete: state.reconciled,
      outstanding: state.outstandingItems,
    },
    {
      key: 'reflect',
      title: REVIEW_STEP_TITLES.reflect,
      complete: state.reflected,
      outstanding: REVIEW_PROMPT_KEYS.filter((k) => (review.answers[k] ?? '').trim().length === 0)
        .length,
    },
    {
      key: 'prepare_tomorrow',
      title: REVIEW_STEP_TITLES.prepare_tomorrow,
      complete: state.tomorrowConfirmed,
      outstanding: state.tomorrowConfirmed ? 0 : 1,
    },
  ];
}

/** Propose tomorrow from what today rescheduled forward, preserving each block's own length. */
function proposeTomorrow(
  items: readonly (typeof dayReview.$inferSelect)['items'][number][],
  tomorrowDate: string,
  timezone: string,
): (typeof dayReview.$inferSelect)['tomorrowProposals'] {
  const carried = items.filter(
    (i) => i.disposition === 'rescheduled' && i.rescheduledTo === tomorrowDate,
  );
  let cursorMinutes = 9 * 60;
  return carried.map((item) => {
    const shape = item.shape;
    const minutes =
      item.startsAt !== null && item.endsAt !== null
        ? Math.max(
            15,
            Math.round(
              (new Date(item.endsAt).getTime() - new Date(item.startsAt).getTime()) / 60_000,
            ),
          )
        : 60;
    const start = instantAt(tomorrowDate, cursorMinutes, timezone).toISOString();
    cursorMinutes += minutes;
    const end = instantAt(tomorrowDate, cursorMinutes, timezone).toISOString();
    return {
      key: `tomorrow:${item.key}`,
      title: item.title,
      shape,
      startsAt: start,
      endsAt: end,
      organizationId: item.organizationId,
      carriedFromKey: item.key,
    };
  });
}

/**
 * Read (creating on first open) the end-of-day review.
 *
 * @remarks
 * The item list is materialized on first open from whatever is actually unfinished, so a person
 * cannot dodge an item by opening the review before finishing the day — and once materialized it
 * is stable, so a decision already made does not reappear.
 *
 * @param db - The database client.
 * @param context - The day.
 * @returns the review, its steps, and its gate.
 */
export async function readDayReview(
  db: Database,
  context: DayContext,
): Promise<z.input<typeof DayReviewOut>> {
  const review = await ensureDayReviewRow(db, context);
  const tomorrowDate = addDays(context.date, 1);
  const state = summarizeReview(review, context);
  const steps = buildReviewSteps(review, state);
  const proposals =
    review.tomorrowProposals.length > 0
      ? review.tomorrowProposals
      : proposeTomorrow(review.items, tomorrowDate, context.timezone);

  return {
    date: context.date,
    timezone: context.timezone,
    steps,
    items: review.items.map((i) => ({
      ...i,
      shape: i.shape as z.input<typeof DayReviewOut>['items'][number]['shape'],
      disposition: i.disposition as ReconcileDisposition | null,
    })),
    answers: REVIEW_PROMPT_KEYS.map((key) => ({
      key,
      prompt: REVIEW_PROMPTS[key],
      answer: review.answers[key] ?? null,
      required: true,
    })),
    tomorrowDate,
    tomorrowProposals: proposals.map((p) => ({
      ...p,
      shape: p.shape as z.input<typeof DayReviewOut>['tomorrowProposals'][number]['shape'],
    })),
    tomorrowConfirmedAt: review.tomorrowConfirmedAt?.toISOString() ?? null,
    complete: state.reconciled && state.reflected && state.tomorrowConfirmed,
    completedAt: review.completedAt?.toISOString() ?? null,
    gate: dayEndGate({
      reconciled: state.reconciled,
      reflected: state.reflected,
      tomorrowConfirmed: state.tomorrowConfirmed,
      completedAt: review.completedAt,
    }),
  };
}

/**
 * Record one disposition and, when everything is decided, keep the review moving.
 *
 * @param db - The database client.
 * @param input - Disposition update targeting one review item.
 * @returns true when the item existed and was updated, false when not found.
 */
export async function disposeReviewItem(
  db: Database,
  input: DisposeReviewItemInput,
): Promise<boolean> {
  const review = await loadDayReview(db, input.hubId, input.date);
  if (review === null) return false;
  // Membership is checked before the map rather than tracked through it: a key that is not in
  // this review is a 404, never a silent no-op write.
  if (!review.items.some((item) => item.key === input.key)) return false;
  const items = review.items.map((item) =>
    item.key === input.key
      ? {
          ...item,
          disposition: input.disposition,
          rescheduledTo: input.rescheduledTo,
          reason: input.reason,
        }
      : item,
  );
  await db.update(dayReview).set({ items }).where(eq(dayReview.id, review.id));
  return true;
}

/**
 * Record one structured reflection answer on the day review.
 *
 * @param db - The database client.
 * @param input - Hub, date, prompt key, and answer text.
 * @returns true when the review existed and was updated, false otherwise.
 */
export async function answerReviewPrompt(
  db: Database,
  input: AnswerReviewPromptInput,
): Promise<boolean> {
  const review = await loadDayReview(db, input.hubId, input.date);
  if (review === null) return false;
  await db
    .update(dayReview)
    .set({ answers: { ...review.answers, [input.key]: input.answer } })
    .where(eq(dayReview.id, review.id));
  return true;
}

/**
 * Confirm tomorrow's agenda — the last step, and never implicit.
 *
 * @remarks
 * Refused while reconciliation or reflection is outstanding, so the three steps cannot be
 * completed out of order and a client cannot skip to the end to release the gate.
 *
 * @param db - The database client.
 * @param context - Today.
 * @param input - Accepted proposal keys and confirmation instant.
 * @returns whether tomorrow was confirmed, or which steps still block it.
 */
export async function confirmTomorrow(
  db: Database,
  context: DayContext,
  input: ConfirmTomorrowInput,
): Promise<ConfirmTomorrowResult> {
  const review = await loadDayReview(db, context.hubId, context.date);
  if (review === null) return { status: 'blocked', outstanding: ['reconcile'] };
  const state = summarizeReview(review, context);
  const outstanding: ReviewStepKey[] = [];
  if (!state.reconciled) outstanding.push('reconcile');
  if (!state.reflected) outstanding.push('reflect');
  if (outstanding.length > 0) return { status: 'blocked', outstanding };

  const tomorrowDate = addDays(context.date, 1);
  const proposals =
    review.tomorrowProposals.length > 0
      ? review.tomorrowProposals
      : proposeTomorrow(review.items, tomorrowDate, context.timezone);
  const accepted = proposals.filter((p) => input.acceptedKeys.includes(p.key));

  await db
    .update(dayReview)
    .set({
      tomorrowProposals: accepted,
      tomorrowConfirmedAt: input.now,
      completedAt: input.now,
    })
    .where(eq(dayReview.id, review.id));
  await db
    .update(dayDirective)
    .set({ reviewCompletedAt: input.now })
    .where(and(eq(dayDirective.hubId, context.hubId), eq(dayDirective.date, context.date)));
  return { status: 'confirmed', completed: true };
}
