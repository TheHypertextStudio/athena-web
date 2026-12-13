/**
 * `@docket/db` — public product waitlist schema island.
 *
 * @remarks
 * Stores pre-launch signups submitted from public landing pages (`athena-site`, `docket-site`) so
 * repeated submissions stay idempotent by `(product, normalized_email)` without requiring a user
 * session.
 */
import { pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

import { genId } from '../id';

/** Allowed product identifiers accepted by public waitlist forms. */
export type WaitlistProduct = 'athena' | 'docket';

/** A pre-launch waitlist signup keyed uniquely per `(product, normalized_email)`. */
export const waitlistEntry = pgTable(
  'waitlist_entry',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    email: text('email').notNull(),
    normalizedEmail: text('normalized_email').notNull(),
    product: text('product').$type<WaitlistProduct>().notNull().default('athena'),
    source: text('source'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('waitlist_entry_product_email_uq').on(t.product, t.normalizedEmail)],
);
