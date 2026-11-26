/** Resolve the Athena approval mode and standing instructions that govern one session's principal. */
import { actor, db, hub } from '@docket/db';
import { HubPreferences } from '@docket/planning/hub-preferences-contract';
import type { AthenaApprovalMode } from '@docket/planning/hub-preferences-contract';
import { eq } from 'drizzle-orm';

import type { SessionRow } from '../routes/agent-session-helpers';
import { isMailSession } from '../services/athena-mail/session-auth';
import { requireAthenaOwner } from './session-executor';

/**
 * Resolve caller-owned Athena preferences from the persisted session executor.
 *
 * @param session - The session whose owner (Athena) or initiator (registered agent) decides.
 * @returns The approval mode and trimmed standing instructions, or `null` when there are none.
 */
export async function principalAthenaPreferences(session: SessionRow): Promise<{
  readonly approvalMode: AthenaApprovalMode;
  readonly instructions: string | null;
}> {
  const rows =
    session.executorKind === 'athena'
      ? await db
          .select({ preferences: hub.preferences })
          .from(hub)
          .where(eq(hub.userId, requireAthenaOwner(session)))
          .limit(1)
      : session.initiatorId
        ? await db
            .select({ preferences: hub.preferences })
            .from(actor)
            .innerJoin(hub, eq(actor.userId, hub.userId))
            .where(eq(actor.id, session.initiatorId))
            .limit(1)
        : [];
  const preferences = HubPreferences.parse(rows[0]?.preferences ?? {});
  const instructions = preferences.athena?.instructions?.trim();
  return {
    approvalMode: isMailSession(session)
      ? 'ask_before_acting'
      : (preferences.athena?.approvalMode ?? 'ask_before_acting'),
    instructions: instructions && instructions.length > 0 ? instructions : null,
  };
}
