/** Needs you items a person set aside: deferred to a time, or waiting on someone for context. */
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

import { genId } from '../id';
import { agentSession } from './agents';
import { user } from './auth';
import { actor } from './identity';

/** Who was asked for context: the owner's Athena, or a person in the item's workspace. */
export const NEEDS_YOU_CONTEXT_TARGETS = ['athena', 'member'] as const;
/** One {@link NEEDS_YOU_CONTEXT_TARGETS} value. */
export type NeedsYouContextTarget = (typeof NEEDS_YOU_CONTEXT_TARGETS)[number];

/**
 * One person's hold on one Needs you item.
 *
 * @remarks
 * Needs you is derived from proposals, questions and work claims, so an item has no row of its own
 * to hide. This row records only what the person did with it. `itemKey` names the item within the
 * owner's queue (`decision:<session>:<group>`, `question:<id>`, `review:<claim>`,
 * `context:<hold>`). A hold whose item was settled elsewhere has no effect and is swept.
 *
 * Losing the Athena session or the person asked deletes the hold, which puts the item back in the
 * owner's queue rather than leaving it hidden with nobody working on it.
 */
export const needsYouHold = pgTable(
  'needs_you_hold',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    itemKey: text('item_key').notNull(),
    /** The item stays out of the queue until this instant. */
    deferredUntil: timestamp('deferred_until', { withTimezone: true }),
    /** How many times the owner has deferred this item; kept when it returns. */
    deferCount: integer('defer_count').notNull().default(0),
    /** When the owner last deferred this item, for rolling daily pushback counts. */
    lastDeferredAt: timestamp('last_deferred_at', { withTimezone: true }),
    /** The formatted reason from the most recent deferral that supplied one. */
    lastDeferReason: text('last_defer_reason'),
    /** Who was asked for context, or null when nobody was. */
    contextTarget: text('context_target').$type<NeedsYouContextTarget>(),
    /** The Athena session gathering context, when Athena was asked. */
    sessionId: text('session_id').references(() => agentSession.id, { onDelete: 'cascade' }),
    /** The workspace member asked, when a person was. */
    askedActorId: text('asked_actor_id').references(() => actor.id, { onDelete: 'cascade' }),
    /** What the owner said they need. */
    note: text('note'),
    /** The item returns by this instant even when no context arrived. */
    waitUntil: timestamp('wait_until', { withTimezone: true }),
    /** The context a person sent back. Athena's is read from its session. */
    answer: text('answer'),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('needs_you_hold_owner_item_uq').on(t.ownerUserId, t.itemKey),
    index('needs_you_hold_asked_idx').on(t.askedActorId, t.answeredAt),
    index('needs_you_hold_owner_deferred_idx').on(t.ownerUserId, t.lastDeferredAt),
    index('needs_you_hold_updated_idx').on(t.updatedAt),
    check('needs_you_hold_defer_count_check', sql`${t.deferCount} >= 0`),
    check(
      'needs_you_hold_target_check',
      sql`(${t.contextTarget} IS NULL AND ${t.sessionId} IS NULL AND ${t.askedActorId} IS NULL)
        OR (${t.contextTarget} = 'athena' AND ${t.sessionId} IS NOT NULL AND ${t.askedActorId} IS NULL)
        OR (${t.contextTarget} = 'member' AND ${t.askedActorId} IS NOT NULL AND ${t.sessionId} IS NULL)`,
    ),
    check('needs_you_hold_answer_check', sql`(${t.answer} IS NULL) = (${t.answeredAt} IS NULL)`),
  ],
);
