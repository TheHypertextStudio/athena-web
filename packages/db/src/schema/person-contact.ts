/**
 * Workspace-owned contact details for people, with or without a Docket account.
 *
 * @remarks
 * These are address-book entries, not delivery destinations. Notification delivery uses the
 * user-owned, verified `contact_point` table; nothing here is verified and nothing here is ever
 * sent to. Keeping the two apart is deliberate: a workspace member typing a volunteer's phone
 * number must not create a channel Docket messages, and an unverified address must never prove
 * that a signed-in account is the same person (see `docs/engineering/specs/people.md`).
 *
 * `normalized_value` is the comparison key. Two people sharing one is a duplicate *suggestion*
 * that a manager reviews through person consolidation; it never merges records on its own.
 */
import { index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { genId } from '../id';
import { actor, organization } from './identity';

/** The kinds of contact detail a person record can hold. */
export const personContactKind = pgEnum('person_contact_kind', ['email', 'phone']);

/** One email address or phone number recorded for a workspace person. */
export const personContact = pgTable(
  'person_contact',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    actorId: text('actor_id')
      .notNull()
      .references(() => actor.id, { onDelete: 'cascade' }),
    kind: personContactKind('kind').notNull(),
    /** The value as entered, shown back unchanged. */
    value: text('value').notNull(),
    /** Lowercased email or digits-only phone, used for de-duplication and matching. */
    normalizedValue: text('normalized_value').notNull(),
    /** An optional free-text label such as "work" or "mobile". */
    label: text('label'),
    /** Display order within the person's details, as the client submitted them. */
    position: integer('position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('person_contact_actor_value_uq').on(t.actorId, t.kind, t.normalizedValue),
    index('person_contact_match_idx').on(t.organizationId, t.kind, t.normalizedValue),
  ],
);
