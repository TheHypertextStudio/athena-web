/**
 * Full Initiative aggregate document route (`GET /:id/aggregate`).
 */
import {
  attachment,
  db,
  initiative,
  initiativeHierarchyLink,
  initiativeLabel,
  initiativeProgram,
  initiativeProject,
  label,
  program,
  project,
  update,
} from '@docket/db';
import { InitiativeAggregateDetail } from '@docket/work/initiative-contract';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import type { z } from 'zod';

import type { AppEnv, AuthSession } from '../../context';
import { NotFoundError } from '../../error';
import { ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { aggregateConnectedWork } from '../initiative-aggregate-connected-work';
import { buildInitiativeDetail } from '../initiative-helpers';
import {
  accessibleInitiativeHierarchyProjection,
  accessibleInitiativeNodeIds,
} from '../initiative-hierarchy';
import {
  accessibleConnectedWorkKeys,
  loadOrganizationNamesById,
  toReference,
  type InitiativeHierarchyLinkRow,
  type InitiativeRow,
} from './shared';

type AggregateDetailOut = z.input<typeof InitiativeAggregateDetail>;

interface AggregateHierarchyContext {
  readonly target: InitiativeRow;
  readonly rowsById: ReadonlyMap<string, InitiativeRow>;
  readonly parentLink: InitiativeHierarchyLinkRow | null;
  readonly childLinks: readonly InitiativeHierarchyLinkRow[];
  readonly rollupIds: readonly string[];
  readonly inheritedThrough: ReadonlyMap<string, string>;
  readonly visibleOrganizationIds: readonly string[];
}

interface AggregateCollections {
  readonly programLinks: readonly {
    readonly initiativeId: string;
    readonly row: typeof program.$inferSelect;
  }[];
  readonly projectLinks: readonly {
    readonly initiativeId: string;
    readonly row: typeof project.$inferSelect;
  }[];
  readonly labelLinks: readonly { readonly row: typeof label.$inferSelect }[];
  readonly resourceRows: readonly (typeof attachment.$inferSelect)[];
  readonly updateRows: readonly (typeof update.$inferSelect)[];
  readonly orgNameById: ReadonlyMap<string, string>;
}

function collectAggregateDescendants(
  childLinks: readonly InitiativeHierarchyLinkRow[],
  visibleLinks: readonly InitiativeHierarchyLinkRow[],
): {
  readonly descendantIds: string[];
  readonly inheritedThrough: Map<string, string>;
} {
  const childrenByParent = new Map<string, string[]>();
  for (const row of visibleLinks) {
    const children = childrenByParent.get(row.parentInitiativeId) ?? [];
    children.push(row.childInitiativeId);
    childrenByParent.set(row.parentInitiativeId, children);
  }
  const descendantIds: string[] = [];
  const inheritedThrough = new Map<string, string>();
  const visit = (parentId: string, firstHop: string): void => {
    for (const childId of childrenByParent.get(parentId) ?? []) {
      // `childrenByParent` is built from `visibleLinks` within ONE context, where the
      // `initiative_hierarchy_context_child_uq` unique index guarantees a child has at most
      // one parent edge — combined with the cycle guard on link creation, the reachable
      // graph below `id` is a proper forest, so no descendant is ever visited twice.
      /* v8 ignore next -- @preserve defensive: see the invariant note above */
      if (descendantIds.includes(childId)) continue;
      descendantIds.push(childId);
      inheritedThrough.set(childId, firstHop);
      visit(childId, firstHop);
    }
  };
  for (const child of childLinks) {
    descendantIds.push(child.childInitiativeId);
    inheritedThrough.set(child.childInitiativeId, child.childInitiativeId);
    visit(child.childInitiativeId, child.childInitiativeId);
  }
  return { descendantIds, inheritedThrough };
}

async function loadAggregateHierarchy(
  orgId: string,
  id: string,
  session: AuthSession,
): Promise<AggregateHierarchyContext> {
  const links = await db
    .select()
    .from(initiativeHierarchyLink)
    .where(eq(initiativeHierarchyLink.contextOrganizationId, orgId));
  const linkedIds = [
    ...new Set(links.flatMap((row) => [row.parentInitiativeId, row.childInitiativeId])),
  ];
  const candidateIds = [...new Set([id, ...linkedIds])];
  const candidateRows = await db
    .select()
    .from(initiative)
    .where(inArray(initiative.id, candidateIds));
  const accessibleNodeIds = await accessibleInitiativeNodeIds(session, candidateRows);
  const projection = accessibleInitiativeHierarchyProjection(
    orgId,
    candidateRows.filter((row) => accessibleNodeIds.has(row.id)),
    links,
  );
  const rowsById = new Map(
    candidateRows.filter((row) => projection.nodeIds.has(row.id)).map((row) => [row.id, row]),
  );
  const target = rowsById.get(id);
  if (!target) throw new NotFoundError('Initiative not found');

  const visibleLinks = projection.links;
  const parentLink = visibleLinks.find((row) => row.childInitiativeId === id) ?? null;
  const childLinks = visibleLinks.filter((row) => row.parentInitiativeId === id);
  const { descendantIds, inheritedThrough } = collectAggregateDescendants(childLinks, visibleLinks);

  return {
    target,
    rowsById,
    parentLink,
    childLinks,
    rollupIds: [id, ...descendantIds],
    inheritedThrough,
    visibleOrganizationIds: [...new Set([...rowsById.values()].map((row) => row.organizationId))],
  };
}

function loadAggregateCollections(
  target: InitiativeRow,
  id: string,
  rollupIds: readonly string[],
  visibleOrganizationIds: readonly string[],
): Promise<AggregateCollections> {
  return Promise.all([
    db
      .select({ initiativeId: initiativeProgram.initiativeId, row: program })
      .from(initiativeProgram)
      .innerJoin(program, eq(program.id, initiativeProgram.programId))
      .where(inArray(initiativeProgram.initiativeId, rollupIds)),
    db
      .select({ initiativeId: initiativeProject.initiativeId, row: project })
      .from(initiativeProject)
      .innerJoin(project, eq(project.id, initiativeProject.projectId))
      .where(and(inArray(initiativeProject.initiativeId, rollupIds), isNull(project.archivedAt))),
    db
      .select({ row: label })
      .from(initiativeLabel)
      .innerJoin(label, eq(label.id, initiativeLabel.labelId))
      .where(eq(initiativeLabel.initiativeId, id)),
    db
      .select()
      .from(attachment)
      .where(
        and(
          eq(attachment.organizationId, target.organizationId),
          eq(attachment.subjectType, 'initiative'),
          eq(attachment.subjectId, id),
          eq(attachment.kind, 'url'),
        ),
      ),
    db
      .select()
      .from(update)
      .where(
        and(
          eq(update.organizationId, target.organizationId),
          eq(update.subjectType, 'initiative'),
          eq(update.subjectId, id),
        ),
      )
      .orderBy(desc(update.createdAt), desc(update.id)),
    loadOrganizationNamesById(visibleOrganizationIds),
  ]).then(([programLinks, projectLinks, labelLinks, resourceRows, updateRows, orgNameById]) => ({
    programLinks,
    projectLinks,
    labelLinks,
    resourceRows,
    updateRows,
    orgNameById,
  }));
}

function formatAggregateLabels(
  labelLinks: AggregateCollections['labelLinks'],
): AggregateDetailOut['labels'] {
  return labelLinks.map(({ row }) => ({
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    color: row.color,
    groupId: row.groupId,
    teamId: row.teamId,
    external: row.externalId != null,
    createdAt: row.createdAt.toISOString(),
  }));
}

function formatAggregateResources(
  resourceRows: AggregateCollections['resourceRows'],
): AggregateDetailOut['resources'] {
  return resourceRows.map((row) => ({
    id: row.id,
    organizationId: row.organizationId,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    kind: row.kind,
    title: row.title,
    url: row.url,
    sourceIntegrationId: row.sourceIntegrationId,
    externalId: row.externalId,
    metadata: row.metadata as Record<string, unknown> | null,
    fileName: row.fileName,
    mimeType: row.mimeType,
    byteSize: row.byteSize,
    createdAt: row.createdAt.toISOString(),
  }));
}

function buildAggregateParentAndChildren(
  orgId: string,
  id: string,
  hierarchy: AggregateHierarchyContext,
  orgNameById: ReadonlyMap<string, string>,
): {
  readonly parent: AggregateDetailOut['parent'];
  readonly children: AggregateDetailOut['children'];
} {
  const parentRow = hierarchy.parentLink
    ? hierarchy.rowsById.get(hierarchy.parentLink.parentInitiativeId)
    : null;
  // Every parent and child comes from the route-rooted projection, and `orgRows` covers every
  // organization represented in that projection. The lookups below therefore stay total.
  let parent: AggregateDetailOut['parent'] = null;
  if (parentRow) {
    /* v8 ignore next -- @preserve defensive: see the invariant note above */
    parent = toReference(parentRow, orgId, orgNameById.get(parentRow.organizationId) ?? '');
  }
  /* v8 ignore next 4 -- @preserve defensive: see the invariant note above */
  const children = hierarchy.childLinks.flatMap((link) => {
    const child = hierarchy.rowsById.get(link.childInitiativeId);
    return child
      ? [
          {
            ...toReference(child, orgId, orgNameById.get(child.organizationId) ?? ''),
            parentInitiativeId: id,
            parentLinkId: link.id,
          },
        ]
      : [];
  });
  return { parent, children };
}

function buildAggregateDetailPayload(
  orgId: string,
  id: string,
  hierarchy: AggregateHierarchyContext,
  collections: AggregateCollections,
  accessibleWorkKeys: ReadonlySet<string>,
): AggregateDetailOut {
  /**
   * The first hop below `id` an indirect (non-direct) connected-work link inherited through,
   * or `null` for a direct link.
   *
   * @remarks
   * `programLinks`/`projectLinks` are queried for exactly `rollupIds = [id, ...descendantIds]`,
   * so an `initiativeId` that is not `id` itself is always one of `descendantIds` — and
   * `inheritedThrough` is populated for every one of those during the traversal above. The
   * `?? null` exists only to satisfy Map's `| undefined` return type.
   */
  function inheritedThroughInitiativeId(initiativeId: string): string | null {
    if (initiativeId === id) return null;
    /* v8 ignore next -- @preserve defensive: see the function's own remarks */
    return hierarchy.inheritedThrough.get(initiativeId) ?? null;
  }

  const connectedWork = aggregateConnectedWork({
    id,
    accessibleWorkKeys,
    inheritedThroughInitiativeId,
    programLinks: collections.programLinks,
    projectLinks: collections.projectLinks,
  });
  const programs = connectedWork
    .filter((row) => row.kind === 'program')
    .map((row) => ({ health: row.health }));
  const projects = connectedWork
    .filter((row) => row.kind === 'project')
    .map((row) => ({ health: row.health }));
  const baseDetail = buildInitiativeDetail(hierarchy.target, projects, programs);
  const latest = collections.updateRows[0] ?? null;
  const { parent, children } = buildAggregateParentAndChildren(
    orgId,
    id,
    hierarchy,
    collections.orgNameById,
  );

  return {
    ...baseDetail,
    contextOrganizationId: orgId,
    parentLinkId: hierarchy.parentLink?.id ?? null,
    parent,
    children,
    connectedWork,
    truncated: false,
    labels: formatAggregateLabels(collections.labelLinks),
    resources: formatAggregateResources(collections.resourceRows),
    latestUpdate: latest
      ? {
          id: latest.id,
          organizationId: latest.organizationId,
          authorId: latest.authorId,
          subjectType: latest.subjectType,
          subjectId: latest.subjectId,
          health: latest.health,
          body: latest.body,
          createdAt: latest.createdAt.toISOString(),
        }
      : null,
    updateCount: collections.updateRows.length,
  };
}

/** Sub-router handling `GET /:id/aggregate`. */
export const aggregateRoutes = new Hono<AppEnv>().get(
  '/:id/aggregate',
  apiDoc({
    tag: 'Initiatives',
    summary: 'Get the aggregate Initiative document detail',
    description:
      'Returns the Initiative document and properties plus its visible hierarchy context, connected work rollups, labels, resources, and latest narrative update for this viewer.',
    response: InitiativeAggregateDetail,
  }),
  async (c) => {
    const { orgId } = c.get('actorCtx');
    const id = c.req.param('id');
    const session = c.get('session');
    const hierarchy = await loadAggregateHierarchy(orgId, id, session);
    const collections = await loadAggregateCollections(
      hierarchy.target,
      id,
      hierarchy.rollupIds,
      hierarchy.visibleOrganizationIds,
    );
    const accessibleWorkKeys = await accessibleConnectedWorkKeys(
      session,
      collections.programLinks,
      collections.projectLinks,
    );
    return ok(
      c,
      InitiativeAggregateDetail,
      buildAggregateDetailPayload(orgId, id, hierarchy, collections, accessibleWorkKeys),
    );
  },
);
