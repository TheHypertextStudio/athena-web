/** The workspaces an MCP caller belongs to, for tools that can work without an `orgId`. */
import { OPERATING_LIFECYCLE_STATES } from '@docket/billing/application/lifecycle';
import { actor, db, organization } from '@docket/db';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import type { McpContext } from './auth';

/**
 * Read every workspace the caller can act in, with who they are in each.
 *
 * @param ctx - The authenticated caller. An agent belongs to one workspace.
 */
export async function callerMemberships(ctx: McpContext) {
  return ctx.principal.kind === 'agent'
    ? await db
        .select({ org: organization, actorId: actor.id })
        .from(actor)
        .innerJoin(organization, eq(actor.organizationId, organization.id))
        .where(eq(actor.id, ctx.principal.agentActorId))
    : await db
        .select({ org: organization, actorId: actor.id })
        .from(actor)
        .innerJoin(organization, eq(actor.organizationId, organization.id))
        .where(
          and(
            eq(actor.userId, ctx.principal.userId),
            eq(actor.kind, 'human'),
            eq(actor.status, 'active'),
            isNull(actor.archivedAt),
            // Not `= 'active'`. Every org is born `trialing` (the column default), so that
            // equality returned nothing to every customer who had not yet paid — which,
            // because this is the only tool that needs no orgId, silently disabled the
            // entire MCP surface for them. Whether the plan is paid for is a question for
            // the entitlement gate at the point of action, not for the membership list.
            inArray(organization.lifecycleState, [...OPERATING_LIFECYCLE_STATES]),
          ),
        )
        .orderBy(asc(organization.name));
}
