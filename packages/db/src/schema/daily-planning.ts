/** Durable daily planning drafts and accepted commitments. */
import type { AcceptedDailyPlan, DailyPlanSnapshot } from '@docket/planning/daily-plan-flow';
import {
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

import { genId } from '../id';
import { hub } from './identity';
import { dailyPlanItem } from './crosscutting';

/** One person's editable draft and immutable accepted history for a calendar day. */
export const dailyPlanDay = pgTable(
  'daily_plan_day',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    hubId: text('hub_id')
      .notNull()
      .references(() => hub.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    draft: jsonb('draft').$type<DailyPlanSnapshot>(),
    accepted: jsonb('accepted').$type<AcceptedDailyPlan>(),
    revision: integer('revision').notNull().default(0),
    resumeStep: text('resume_step').notNull().default('review_yesterday'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [uniqueIndex('daily_plan_day_hub_date_uq').on(table.hubId, table.date)],
);

/** One durable choice about an older unfinished daily-plan item. */
export const dailyPlanReview = pgTable(
  'daily_plan_review',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    hubId: text('hub_id')
      .notNull()
      .references(() => hub.id, { onDelete: 'cascade' }),
    sourceItemId: text('source_item_id')
      .notNull()
      .references(() => dailyPlanItem.id, { onDelete: 'cascade' }),
    decision: text('decision').notNull(),
    targetDate: date('target_date'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('daily_plan_review_source_uq').on(table.sourceItemId)],
);

/** What happened to planned work on a day; the closed set of `planning_event.kind` values. */
export const PLANNING_EVENT_KINDS = [
  'deferred',
  'removed',
  'carried_over',
  'completed',
  'added',
  'reopened',
  'timeboxed',
] as const;
/** One {@link PLANNING_EVENT_KINDS} value. */
export type PlanningEventKind = (typeof PLANNING_EVENT_KINDS)[number];

/**
 * One person's decision about one planned task on one day: deferred, removed, carried over,
 * completed, added, reopened, or timeboxed.
 *
 * @remarks
 * Private to the person whose Hub owns it. Planning reads these rows to see deferral patterns
 * (`GET /v1/me/planning/stats`); no workspace surface reads them.
 */
export const planningEvent = pgTable(
  'planning_event',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    hubId: text('hub_id')
      .notNull()
      .references(() => hub.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    date: date('date').notNull(),
    taskId: text('task_id').notNull(),
    organizationId: text('organization_id').notNull(),
    kind: text('kind').$type<PlanningEventKind>().notNull(),
    destinationDate: date('destination_date'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('planning_event_hub_date_idx').on(table.hubId, table.date),
    index('planning_event_hub_task_idx').on(table.hubId, table.taskId),
  ],
);
