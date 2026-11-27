/**
 * `@docket/api` — session executor context and preference loaders for the agentic loop.
 */
import { actor, agent, db, hub, organization } from '@docket/db';
import { HubPreferences, type AthenaApprovalMode } from '@docket/planning/hub-preferences-contract';
import { and, eq } from 'drizzle-orm';

import { NotFoundError } from '../error';
import type { SessionRow } from '../routes/agent-session-helpers';

/** Return an Athena owner after checking the persisted executor shape. */
function requireAthenaOwner(session: SessionRow): string {
  /* v8 ignore next 3 -- @preserve defensive: the sole caller only invokes this inside an
     `executorKind === 'athena'` branch, and agent_session_executor_shape_check guarantees such a
     session's ownerUserId is NOT NULL at the database level */
  if (session.executorKind !== 'athena' || !session.ownerUserId) {
    throw new Error('Athena session is missing its owner');
  }
  return session.ownerUserId;
}

/** Return a registered agent id after checking the persisted executor shape. */
export function requireRegisteredAgentId(session: SessionRow): string {
  /* v8 ignore next 3 -- @preserve defensive: every caller only invokes this inside an
     `executorKind === 'registered_agent'` branch, and agent_session_executor_shape_check
     guarantees such a session's agentId is NOT NULL at the database level */
  if (session.executorKind !== 'registered_agent' || !session.agentId) {
    throw new Error('Registered-agent session is missing its agent');
  }
  return session.agentId;
}

/** Resolve caller-owned Athena preferences from the persisted session executor. */
async function principalAthenaPreferences(session: SessionRow): Promise<{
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
    approvalMode: preferences.athena?.approvalMode ?? 'ask_before_acting',
    instructions: instructions && instructions.length > 0 ? instructions : null,
  };
}

/** Load agent identity, workspace context name, and principal Athena preferences for a run. */
export async function loadDriveAgentContext(session: SessionRow, orgId: string) {
  const agentRow =
    session.executorKind === 'registered_agent'
      ? (
          await db
            .select({
              approvalPolicy: agent.approvalPolicy,
              guidance: agent.guidance,
              displayName: actor.displayName,
              actorId: actor.id,
            })
            .from(agent)
            .innerJoin(actor, eq(agent.actorId, actor.id))
            .where(
              and(eq(agent.id, requireRegisteredAgentId(session)), eq(agent.organizationId, orgId)),
            )
            .limit(1)
        )[0]
      : {
          approvalPolicy: 'autonomous' as const,
          guidance: null,
          displayName: 'Athena',
          actorId: null,
        };
  if (!agentRow) throw new NotFoundError('Agent not found');

  const contextOrganizationId =
    session.executorKind === 'athena' ? session.contextOrganizationId : session.organizationId;
  const orgRows = contextOrganizationId
    ? await db
        .select({ name: organization.name })
        .from(organization)
        .where(eq(organization.id, contextOrganizationId))
        .limit(1)
    : [];
  const contextName = orgRows[0]?.name ?? null;
  const principalPreferences = await principalAthenaPreferences(session);
  return { agentRow, contextOrganizationId, contextName, principalPreferences };
}
