import { z } from 'zod';
import { actor, personContact, type db } from '@docket/db';

import { blankToNull, normalizeContacts, type PersonContactIn } from './person-contacts';

/** Name-first person creation shared by the roster, MCP, and source-identity resolution. */
export interface CreateWorkspacePersonInput {
  readonly orgId: string;
  readonly displayName: string;
  readonly avatar?: string | null;
  /** Callers must authorize explicit access-role assignments before invoking this service. */
  readonly roleId?: string | null;
  readonly title?: string | null;
  readonly affiliation?: string | null;
  /** Optional address-book entries; validated before anything is written. */
  readonly contacts?: readonly PersonContactIn[];
}

/**
 * Insert an accountless person using the caller's transaction without creating access grants.
 *
 * @throws {ValidationError} When a contact detail is not a valid email address or phone number.
 */
export async function createWorkspacePerson(
  writer: Pick<typeof db, 'insert'>,
  input: CreateWorkspacePersonInput,
): Promise<typeof actor.$inferSelect> {
  // Validate contact details first so a bad phone number never leaves a half-created person.
  const contacts = normalizeContacts(input.contacts ?? []);
  const [person] = await writer
    .insert(actor)
    .values({
      organizationId: input.orgId,
      kind: 'human',
      userId: null,
      displayName: z.string().trim().min(1).max(120).parse(input.displayName),
      avatar: input.avatar ?? null,
      roleId: input.roleId ?? null,
      title: blankToNull(input.title),
      affiliation: blankToNull(input.affiliation),
    })
    .returning();
  if (!person) throw new Error('Person creation returned no record');
  if (contacts.length > 0) {
    await writer.insert(personContact).values(
      contacts.map((row, position) => ({
        ...row,
        organizationId: input.orgId,
        actorId: person.id,
        position,
      })),
    );
  }
  return person;
}
