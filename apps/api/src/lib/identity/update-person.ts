import { actor, db } from '@docket/db';
import { and, eq } from 'drizzle-orm';

import { enqueueSearchUpsert } from '../../search/write-through';
import { blankToNull, replacePersonContacts, type PersonContactIn } from './person-contacts';

/** The workspace-owned person fields an edit can change; omitted fields stay as they are. */
export interface WorkspacePersonPatch {
  readonly displayName?: string | undefined;
  readonly avatar?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly affiliation?: string | null | undefined;
  /** The complete new set of contact details; `[]` clears them. */
  readonly contacts?: readonly PersonContactIn[] | undefined;
}

/**
 * Apply a person edit in one transaction and refresh the search index.
 *
 * @remarks
 * Shared by `PATCH /members/:id/profile` and the MCP `people` tool so both surfaces store blank
 * details the same way and replace contact details atomically with the rest of the edit. Callers
 * authorize and confirm the target is a human in `orgId` first. An empty patch writes nothing.
 *
 * @param orgId - The person's workspace.
 * @param actorId - The person, already resolved through any alias.
 * @param patch - The fields to change.
 * @throws {ValidationError} When a contact detail is not a valid email address or phone number.
 */
export async function updateWorkspacePerson(
  orgId: string,
  actorId: string,
  patch: WorkspacePersonPatch,
): Promise<void> {
  const values = {
    ...(patch.displayName !== undefined ? { displayName: patch.displayName.trim() } : {}),
    ...(patch.avatar !== undefined ? { avatar: patch.avatar } : {}),
    ...(patch.title !== undefined ? { title: blankToNull(patch.title) } : {}),
    ...(patch.affiliation !== undefined ? { affiliation: blankToNull(patch.affiliation) } : {}),
  };
  const { contacts } = patch;
  if (Object.keys(values).length === 0 && contacts === undefined) return;
  await db.transaction(async (tx) => {
    if (Object.keys(values).length > 0) {
      await tx
        .update(actor)
        .set(values)
        .where(and(eq(actor.id, actorId), eq(actor.organizationId, orgId)));
    }
    if (contacts !== undefined) await replacePersonContacts(tx, orgId, actorId, contacts);
  });
  await enqueueSearchUpsert(orgId, 'actor', actorId);
}
