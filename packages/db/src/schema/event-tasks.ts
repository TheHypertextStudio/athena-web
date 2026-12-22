/** Baseline tasks Docket makes from calendar events: each person's choices, and what was made. */
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

import { genId } from '../id';
import { agentSession } from './agents';
import { user } from './auth';
import { calendarItem } from './calendar';
import { organization } from './identity';
import { template } from './work-template';

/** What happens when an event of one category appears. */
export const EVENT_TASK_MODES = ['off', 'tasks', 'tasks_and_suggestions'] as const;
/** One {@link EVENT_TASK_MODES} value. */
export type EventTaskMode = (typeof EVENT_TASK_MODES)[number];

/** A generated task as it was first written, kept to tell whether anyone has changed it since. */
export interface EventTaskBaseline {
  readonly taskId: string;
  readonly title: string;
  readonly description: string | null;
  readonly statusId: string;
  readonly assigneeId: string | null;
}

/** One person's choice for one category of event. A missing row means the shipped default. */
export const eventTaskSetting = pgTable(
  'event_task_setting',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    category: text('category').notNull(),
    /** Null keeps the shipped default. */
    mode: text('mode').$type<EventTaskMode>(),
    /** The work template that defines the tasks, in the person's own workspace. */
    templateId: text('template_id').references(() => template.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.category] }),
    check(
      'event_task_setting_mode_check',
      sql`${t.mode} IS NULL OR ${t.mode} IN ('off', 'tasks', 'tasks_and_suggestions')`,
    ),
  ],
);

/**
 * The tasks made once for one event occurrence.
 *
 * @remarks
 * `eventKey` identifies the occurrence, not the calendar row, so one event on two calendars makes
 * one set of tasks and a second sync makes none.
 */
export const eventTaskGeneration = pgTable(
  'event_task_generation',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    eventKey: text('event_key').notNull(),
    calendarItemId: text('calendar_item_id').references(() => calendarItem.id, {
      onDelete: 'set null',
    }),
    category: text('category').notNull(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    /** The task timed to the event. The others are its subtasks. */
    rootTaskId: text('root_task_id').notNull(),
    /** The day the tasks were last timed to. */
    eventDate: date('event_date').notNull(),
    baselines: jsonb('baselines').$type<EventTaskBaseline[]>().notNull(),
    /** When the event was cancelled or its calendar removed. */
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    /** The tasks archived at that moment, which come back if the event does. */
    archivedTaskIds: text('archived_task_ids')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** The Athena session that may suggest more tasks. */
    sessionId: text('session_id').references(() => agentSession.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('event_task_generation_user_event_uq').on(t.userId, t.eventKey),
    index('event_task_generation_user_date_idx').on(t.userId, t.eventDate),
  ],
);
