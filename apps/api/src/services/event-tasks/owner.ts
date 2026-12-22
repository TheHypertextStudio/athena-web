/** Whose event tasks these are, and the workspace that holds them. */
import { actor, db, organization } from '@docket/db';
import { and, asc, eq, isNull } from 'drizzle-orm';

import type { EventTaskOwner } from './templates';

/**
 * Where event tasks go: the person's own workspace.
 *
 * @returns null when they have none. A shared workspace never gets these tasks, because their
 *   titles would show teammates what is on a private calendar.
 */
export async function eventTaskOwner(userId: string): Promise<EventTaskOwner | null> {
  const [row] = await db
    .select({ organizationId: organization.id, actorId: actor.id })
    .from(actor)
    .innerJoin(organization, eq(organization.id, actor.organizationId))
    .where(
      and(
        eq(actor.userId, userId),
        eq(actor.kind, 'human'),
        eq(actor.status, 'active'),
        eq(organization.isPersonal, true),
        isNull(actor.archivedAt),
        isNull(organization.archivedAt),
      ),
    )
    .orderBy(asc(organization.createdAt))
    .limit(1);
  return row ? { userId, ...row } : null;
}
