/**
 * `@docket/api` — workspace contact details for people, and the duplicate suggestions they enable.
 *
 * @remarks
 * A person record can carry email addresses and phone numbers so a workspace can use Docket as the
 * place it keeps track of the people it works with, whether or not they ever sign in. The values are
 * workspace-owned address-book data: unverified, never delivered to, and never treated as proof of
 * identity. A shared value only produces a *suggestion* that a manager confirms through person
 * consolidation (`routes/person-consolidation.ts`).
 *
 * @see {@link file://../../../../../docs/engineering/specs/people.md}
 */
import { actor, db, personContact, user } from '@docket/db';
import { type Capability, satisfies } from '@docket/authz';
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import { ValidationError } from '../../error';

/** The most contact details one person can carry; a roster entry, not a CRM. */
export const MAX_PERSON_CONTACTS = 10;

/** The kinds of contact detail a person can hold. */
export const PersonContactKind = z.enum(['email', 'phone']);
/** A contact kind. */
export type PersonContactKind = z.infer<typeof PersonContactKind>;

/** One contact detail as a client submits it. */
export const PersonContactIn = z
  .object({
    kind: PersonContactKind.describe("'email' or 'phone'."),
    value: z
      .string()
      .trim()
      .min(1)
      .max(254)
      .describe('The address or number as it should be shown, e.g. "+1 (415) 555-0100".'),
    label: z
      .string()
      .trim()
      .max(40)
      .nullable()
      .optional()
      .describe('An optional label such as "work" or "mobile".'),
  })
  .meta({ id: 'PersonContactIn', description: 'An email address or phone number for a person.' });
/** A submitted contact detail. */
export type PersonContactIn = z.infer<typeof PersonContactIn>;

/** The submitted set of contact details, replacing whatever the person had. */
export const PersonContactsIn = z.array(PersonContactIn).max(MAX_PERSON_CONTACTS);

/** One stored contact detail as clients read it. */
export const PersonContactOut = z
  .object({
    id: z.string().describe('The contact detail id.'),
    kind: PersonContactKind,
    value: z.string().describe('The value as entered.'),
    label: z.string().nullable().describe('The optional label, or null.'),
  })
  .meta({ id: 'PersonContactOut', description: 'An email address or phone number for a person.' });
/** A stored contact detail. */
export type PersonContactOut = z.infer<typeof PersonContactOut>;

/** Why two people are suggested as possibly the same person. */
export const PersonContactMatch = z
  .object({
    actorId: z.string().describe('The other person.'),
    displayName: z.string().describe("The other person's name."),
    hasAccount: z.boolean().describe('Whether the other person signs in to Docket.'),
    kind: PersonContactKind.describe('Which kind of detail matched.'),
    value: z.string().describe('The matching value, as the other person has it recorded.'),
  })
  .meta({
    id: 'PersonContactMatch',
    description:
      'A person who shares an email address or phone number. A suggestion only; nothing is merged.',
  });
/** A duplicate suggestion. */
export type PersonContactMatch = z.infer<typeof PersonContactMatch>;

/**
 * Store a blank optional detail as null.
 *
 * @param value - A title, affiliation, label, or similar one-line detail.
 * @returns the trimmed value, or null when it is missing or blank.
 */
export function blankToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

/** The fewest and most digits a phone number can have (E.164 caps at 15). */
const PHONE_DIGITS = { min: 7, max: 15 } as const;

/**
 * Produce the comparison key for a contact value.
 *
 * @param kind - Email or phone.
 * @param value - The value as entered.
 * @returns the lowercased email, or the phone's digits with a leading `+` when one was given.
 * @throws {ValidationError} When the value is not a plausible email address or phone number.
 */
export function normalizeContactValue(kind: PersonContactKind, value: string): string {
  const trimmed = value.trim();
  if (kind === 'email') {
    const parsed = z.email().safeParse(trimmed);
    if (!parsed.success) throw invalidContact(kind, value, 'Enter a valid email address.');
    return trimmed.toLowerCase();
  }
  if (!/^\+?[\d\s().\-/]+$/.test(trimmed)) {
    throw invalidContact(kind, value, 'Enter a phone number using digits.');
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < PHONE_DIGITS.min || digits.length > PHONE_DIGITS.max) {
    throw invalidContact(kind, value, 'A phone number has between 7 and 15 digits.');
  }
  return trimmed.startsWith('+') ? `+${digits}` : digits;
}

/** Build the ordinary field error for one bad contact value. */
function invalidContact(kind: PersonContactKind, value: string, message: string): ValidationError {
  return new ValidationError(
    new z.ZodError([{ code: 'custom', path: ['contacts'], message, input: { kind, value } }]),
  );
}

/** A validated contact row ready to insert, without its owner. */
interface NormalizedContact {
  readonly kind: PersonContactKind;
  readonly value: string;
  readonly normalizedValue: string;
  readonly label: string | null;
}

/**
 * Validate and de-duplicate a submitted set, keeping the first occurrence of each value.
 *
 * @param contacts - The submitted contact details.
 * @returns the rows to store.
 * @throws {ValidationError} When any value is invalid.
 */
export function normalizeContacts(contacts: readonly PersonContactIn[]): NormalizedContact[] {
  const seen = new Set<string>();
  const rows: NormalizedContact[] = [];
  for (const contact of contacts) {
    const normalizedValue = normalizeContactValue(contact.kind, contact.value);
    const key = `${contact.kind}:${normalizedValue}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      kind: contact.kind,
      value: contact.value.trim(),
      normalizedValue,
      label: blankToNull(contact.label),
    });
  }
  return rows;
}

/** The writer surface the helpers below need, satisfied by `db` and by a transaction. */
type Writer = Pick<typeof db, 'insert' | 'delete' | 'select'>;

/**
 * Replace a person's contact details with `contacts`.
 *
 * @param writer - The database or the caller's transaction.
 * @param orgId - The person's workspace.
 * @param actorId - The person.
 * @param contacts - The complete new set; an empty array clears every detail.
 */
export async function replacePersonContacts(
  writer: Writer,
  orgId: string,
  actorId: string,
  contacts: readonly PersonContactIn[],
): Promise<void> {
  const rows = normalizeContacts(contacts);
  await writer
    .delete(personContact)
    .where(and(eq(personContact.organizationId, orgId), eq(personContact.actorId, actorId)));
  if (rows.length === 0) return;
  await writer
    .insert(personContact)
    .values(rows.map((row, position) => ({ ...row, organizationId: orgId, actorId, position })));
}

/**
 * Whether a viewer may read people's contact details.
 *
 * @remarks
 * Contact details are personal data about people who may never have agreed to be in Docket. Members
 * who can contribute to the workspace see them; guests, who are granted individual pieces of work
 * rather than the workspace, do not.
 */
export function canReadPersonContacts(capabilities: readonly string[]): boolean {
  return (capabilities as Capability[]).some((cap) => satisfies(cap, 'contribute'));
}

/**
 * Load the contact details for a set of people, grouped by person.
 *
 * @param orgId - The workspace.
 * @param actorIds - The people to load.
 * @returns each person's details in the order they were recorded.
 */
export async function loadPersonContacts(
  orgId: string,
  actorIds: readonly string[],
): Promise<Map<string, PersonContactOut[]>> {
  const byActor = new Map<string, PersonContactOut[]>();
  if (actorIds.length === 0) return byActor;
  const rows = await db
    .select({
      id: personContact.id,
      actorId: personContact.actorId,
      kind: personContact.kind,
      value: personContact.value,
      label: personContact.label,
    })
    .from(personContact)
    .where(
      and(eq(personContact.organizationId, orgId), inArray(personContact.actorId, [...actorIds])),
    )
    .orderBy(asc(personContact.position), asc(personContact.createdAt), asc(personContact.id));
  for (const row of rows) {
    const list = byActor.get(row.actorId) ?? [];
    list.push({ id: row.id, kind: row.kind, value: row.value, label: row.label });
    byActor.set(row.actorId, list);
  }
  return byActor;
}

/** What to look for when finding people who might be the same person. */
export interface ContactMatchQuery {
  readonly emails?: readonly string[];
  readonly phones?: readonly string[];
  /** Leave this person out, e.g. when looking for someone's own duplicates. */
  readonly excludeActorId?: string;
}

/**
 * Find active people in a workspace who share an email address or phone number.
 *
 * @remarks
 * Matches recorded contact details and, for email, the sign-in address of account-backed people,
 * so an accountless record for "Sam" is suggested as Sam's once Sam joins with that address. Values
 * that fail validation are ignored rather than rejected: this is a lookup, not a write.
 *
 * @param orgId - The workspace.
 * @param query - The values to match.
 * @returns one entry per person and matching value, account-backed people first.
 */
export async function findContactMatches(
  orgId: string,
  query: ContactMatchQuery,
): Promise<PersonContactMatch[]> {
  const emails = normalizeQuietly('email', query.emails ?? []);
  const phones = normalizeQuietly('phone', query.phones ?? []);
  if (emails.length === 0 && phones.length === 0) return [];

  const activePerson = and(
    eq(actor.organizationId, orgId),
    eq(actor.kind, 'human'),
    eq(actor.status, 'active'),
    isNull(actor.archivedAt),
    query.excludeActorId === undefined ? undefined : ne(actor.id, query.excludeActorId),
  );
  const valueMatches = [
    emails.length > 0
      ? and(eq(personContact.kind, 'email'), inArray(personContact.normalizedValue, emails))
      : undefined,
    phones.length > 0
      ? and(eq(personContact.kind, 'phone'), inArray(personContact.normalizedValue, phones))
      : undefined,
  ].filter((clause) => clause !== undefined);

  const [recorded, accounts] = await Promise.all([
    db
      .select({
        actorId: actor.id,
        displayName: actor.displayName,
        userId: actor.userId,
        kind: personContact.kind,
        value: personContact.value,
      })
      .from(personContact)
      .innerJoin(actor, eq(personContact.actorId, actor.id))
      .where(and(eq(personContact.organizationId, orgId), activePerson, or(...valueMatches))),
    emails.length === 0
      ? Promise.resolve([])
      : db
          .select({ actorId: actor.id, displayName: actor.displayName, email: user.email })
          .from(actor)
          .innerJoin(user, eq(actor.userId, user.id))
          .where(and(activePerson, inArray(sql`lower(${user.email})`, emails))),
  ]);

  const matches = new Map<string, PersonContactMatch>();
  for (const row of accounts) {
    const match = {
      actorId: row.actorId,
      displayName: row.displayName,
      hasAccount: true,
      kind: 'email' as const,
      value: row.email,
    };
    matches.set(`${row.actorId}:email:${row.email.toLowerCase()}`, match);
  }
  for (const row of recorded) {
    const key = `${row.actorId}:${row.kind}:${normalizeContactValue(row.kind, row.value)}`;
    if (matches.has(key)) continue;
    matches.set(key, {
      actorId: row.actorId,
      displayName: row.displayName,
      hasAccount: row.userId !== null,
      kind: row.kind,
      value: row.value,
    });
  }
  return [...matches.values()].sort(
    (a, b) =>
      Number(b.hasAccount) - Number(a.hasAccount) ||
      a.displayName.localeCompare(b.displayName) ||
      a.actorId.localeCompare(b.actorId),
  );
}

/** Normalize the values that are valid and drop the rest. */
function normalizeQuietly(kind: PersonContactKind, values: readonly string[]): string[] {
  const out = new Set<string>();
  for (const value of values) {
    try {
      out.add(normalizeContactValue(kind, value));
    } catch {
      // A lookup with a malformed value simply has nothing to match.
    }
  }
  return [...out];
}

/**
 * Find people who might be the same person as `actorId`, by its recorded details and sign-in email.
 *
 * @param orgId - The workspace.
 * @param actorId - The person whose possible duplicates to find.
 * @returns the suggestions, excluding the person themselves.
 */
export async function findPossibleDuplicates(
  orgId: string,
  actorId: string,
): Promise<PersonContactMatch[]> {
  const [contacts, account] = await Promise.all([
    loadPersonContacts(orgId, [actorId]),
    db
      .select({ email: user.email })
      .from(actor)
      .innerJoin(user, eq(actor.userId, user.id))
      .where(and(eq(actor.id, actorId), eq(actor.organizationId, orgId)))
      .limit(1),
  ]);
  const own = contacts.get(actorId) ?? [];
  const emails = own.filter((c) => c.kind === 'email').map((c) => c.value);
  const accountEmail = account[0]?.email;
  if (accountEmail) emails.push(accountEmail);
  const phones = own.filter((c) => c.kind === 'phone').map((c) => c.value);
  return findContactMatches(orgId, { emails, phones, excludeActorId: actorId });
}

/**
 * Carry a consolidated person's address-book details onto the surviving person.
 *
 * @remarks
 * Contact details become the union of both records (see {@link moveContactsToSurvivor}), and the
 * folded-in record's affiliation fills the survivor's only when the survivor has none.
 *
 * @param tx - The consolidation transaction.
 * @param orgId - The workspace.
 * @param source - The person being folded in.
 * @param survivor - The person who remains.
 */
export async function carryPersonDetails(
  tx: Pick<typeof db, 'select' | 'update' | 'delete'>,
  orgId: string,
  source: { readonly id: string; readonly affiliation: string | null },
  survivor: { readonly id: string; readonly affiliation: string | null },
): Promise<void> {
  await moveContactsToSurvivor(tx, orgId, source.id, survivor.id);
  if (survivor.affiliation === null && source.affiliation !== null) {
    await tx
      .update(actor)
      .set({ affiliation: source.affiliation })
      .where(eq(actor.id, survivor.id));
  }
}

/**
 * Move a consolidated person's contact details onto the surviving person.
 *
 * @remarks
 * Values the survivor already holds are dropped rather than duplicated; everything else is
 * re-pointed, so the survivor ends up with the union.
 *
 * @param tx - The consolidation transaction.
 * @param orgId - The workspace.
 * @param sourceId - The person being folded in.
 * @param survivorId - The person who remains.
 */
export async function moveContactsToSurvivor(
  tx: Pick<typeof db, 'select' | 'update' | 'delete'>,
  orgId: string,
  sourceId: string,
  survivorId: string,
): Promise<void> {
  const survivorRows = await tx
    .select({
      kind: personContact.kind,
      normalizedValue: personContact.normalizedValue,
      position: personContact.position,
    })
    .from(personContact)
    .where(and(eq(personContact.organizationId, orgId), eq(personContact.actorId, survivorId)));
  const held = new Set(survivorRows.map((row) => `${row.kind}:${row.normalizedValue}`));
  const sourceRows = await tx
    .select({
      id: personContact.id,
      kind: personContact.kind,
      normalizedValue: personContact.normalizedValue,
    })
    .from(personContact)
    .where(and(eq(personContact.organizationId, orgId), eq(personContact.actorId, sourceId)));
  const duplicate = sourceRows
    .filter((row) => held.has(`${row.kind}:${row.normalizedValue}`))
    .map((row) => row.id);
  if (duplicate.length > 0) {
    await tx.delete(personContact).where(inArray(personContact.id, duplicate));
  }
  // Appended after the survivor's own details, keeping the folded-in record's order.
  const offset = Math.max(-1, ...survivorRows.map((row) => row.position)) + 1;
  await tx
    .update(personContact)
    .set({ actorId: survivorId, position: sql`${personContact.position} + ${offset}` })
    .where(and(eq(personContact.organizationId, orgId), eq(personContact.actorId, sourceId)));
}
