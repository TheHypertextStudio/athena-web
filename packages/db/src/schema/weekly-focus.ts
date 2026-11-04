/** Person-owned weekly focus drafts, accepted versions, and check-ins. */
import type {
  AcceptedWeeklyFocus,
  WeeklyFocusDraft,
  WeeklyObjectiveCheckIn,
} from '@docket/planning/weekly-focus-contract';
import { date, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

import { genId } from '../id';
import { hub } from './identity';

/** One Hub's focus for one local Monday, with immutable accepted versions in order. */
export const weeklyFocusWeek = pgTable(
  'weekly_focus_week',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    hubId: text('hub_id')
      .notNull()
      .references(() => hub.id, { onDelete: 'cascade' }),
    weekStartDate: date('week_start_date').notNull(),
    revision: integer('revision').notNull().default(0),
    draft: jsonb('draft').$type<WeeklyFocusDraft>(),
    accepted: jsonb('accepted').$type<AcceptedWeeklyFocus[]>().notNull().default([]),
    checkIns: jsonb('check_ins').$type<WeeklyObjectiveCheckIn[]>().notNull().default([]),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [uniqueIndex('weekly_focus_week_hub_date_uq').on(table.hubId, table.weekStartDate)],
);
