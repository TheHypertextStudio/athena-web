/**
 * Bounded Initiative detail aggregate route (`GET /:id/aggregate-detail`).
 */
import { actor, db } from '@docket/db';
import { InitiativeId } from '@docket/work/ids';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import { InitiativeDetailAggregate } from '../../contracts/detail-aggregate';
import type { AppEnv, AuthSession } from '../../context';
import { NotFoundError } from '../../error';
import { detailCapabilities } from '../../lib/detail-capabilities';
import { ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { zParam } from '../../lib/validate';
import { associatedWorkSummary, buildInitiativeDetailFromSummary } from '../initiative-helpers';
import { loadAccessibleInitiativeHierarchyGraph } from '../initiative-hierarchy';
import type { InitiativeRow } from './shared';

interface VisibleDirectParentLink {
  readonly id: string;
  readonly parentInitiativeId: string;
}

interface VisibleDirectParentSummary {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
}

interface VisibleDirectParentResult {
  readonly parent: VisibleDirectParentSummary | null;
  readonly parentLinkId: string | null;
}

async function visibleDirectParent(
  contextOrganizationId: string,
  parentLink: VisibleDirectParentLink | undefined,
  parent: InitiativeRow | undefined,
  session: AuthSession,
): Promise<VisibleDirectParentResult> {
  if (!parentLink || !parent) return { parent: null, parentLinkId: null };
  if (parent.organizationId !== contextOrganizationId) {
    if (!session?.user) return { parent: null, parentLinkId: null };
    const membership = await db
      .select({ id: actor.id })
      .from(actor)
      .where(
        and(
          eq(actor.userId, session.user.id),
          eq(actor.organizationId, parent.organizationId),
          eq(actor.kind, 'human'),
          eq(actor.status, 'active'),
        ),
      )
      .limit(1);
    if (!membership[0]) return { parent: null, parentLinkId: null };
  }
  return {
    parent: { id: parent.id, organizationId: parent.organizationId, name: parent.name },
    parentLinkId: parentLink.id,
  };
}

/** Sub-router handling `GET /:id/aggregate-detail`. */
export const aggregateDetailRoutes = new Hono<AppEnv>().get(
  '/:id/aggregate-detail',
  apiDoc({
    tag: 'Initiatives',
    summary: 'Get the bounded Initiative detail aggregate',
    description:
      'Returns the Initiative snapshot, visible-control capabilities, its named owner, and direct rollup content in one request. Hierarchy, updates, resources, and pickers load only when opened.',
    response: InitiativeDetailAggregate,
  }),
  zParam(z.object({ id: InitiativeId })),
  async (c) => {
    const { orgId, actorId, capabilities } = c.get('actorCtx');
    const { id } = c.req.valid('param');
    const graph = await loadAccessibleInitiativeHierarchyGraph(orgId, [id], c.get('session'));
    const row = graph.nodes.find((node) => node.id === id && node.organizationId === orgId);
    const parentLink = graph.links.find((link) => link.childInitiativeId === id);
    const parentRow = parentLink
      ? graph.nodes.find((node) => node.id === parentLink.parentInitiativeId)
      : undefined;
    const hierarchy = await visibleDirectParent(orgId, parentLink, parentRow, c.get('session'));
    const isLocalRoot = parentLink === undefined && row?.organizationId === orgId;
    if (!row || (!graph.projection.nodeIds.has(id) && hierarchy.parent === null && !isLocalRoot)) {
      throw new NotFoundError('Initiative not found');
    }
    const [summary, ownerRows] = await Promise.all([
      associatedWorkSummary(orgId, id, c.get('session')),
      row.ownerId === null
        ? Promise.resolve([])
        : db
            .select()
            .from(actor)
            .where(and(eq(actor.id, row.ownerId), eq(actor.organizationId, orgId)))
            .limit(1),
    ]);
    const owner = ownerRows[0];

    return ok(c, InitiativeDetailAggregate, {
      target: 'initiative',
      snapshot: {
        target: 'initiative',
        organizationId: row.organizationId,
        id: row.id,
        name: row.name,
        status: row.status,
        priority: row.priority,
        health: row.health,
        updatedAt: row.updatedAt.toISOString(),
      },
      viewer: { actorId },
      capabilities: detailCapabilities(capabilities),
      references: {
        owner: owner
          ? { actorId: owner.id, displayName: owner.displayName, avatar: owner.avatar }
          : null,
        parent: hierarchy.parent,
        parentLinkId: hierarchy.parentLinkId,
      },
      defaultView: { initiative: buildInitiativeDetailFromSummary(row, summary) },
    });
  },
);
