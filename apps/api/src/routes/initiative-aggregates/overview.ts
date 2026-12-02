/**
 * Overview hierarchy and attention queue route (`GET /overview`) for Initiatives.
 */
import { actor, db, entityDisplay, initiative, initiativeHierarchyLink, update } from '@docket/db';
import { defaultEntityDisplay } from '@docket/work/entity-display-contract';
import { InitiativeOverviewOut } from '@docket/work/initiative-contract';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import type { z } from 'zod';

import type { AppEnv, AuthSession } from '../../context';
import { storedEntityDisplayOut } from '../../lib/entity-display-output';
import { ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { rankInitiativeAttention } from '../initiative-attention';
import {
  accessibleInitiativeHierarchyProjection,
  accessibleInitiativeNodeIds,
} from '../initiative-hierarchy';
import { toOut } from '../initiative-helpers';
import {
  loadOrganizationNamesById,
  type InitiativeHierarchyLinkRow,
  type InitiativeRow,
} from './shared';

type UpdateRow = typeof update.$inferSelect;
type EntityDisplayRow = typeof entityDisplay.$inferSelect;
type OverviewOutInput = z.input<typeof InitiativeOverviewOut>;

interface OverviewContext {
  readonly contextInitiatives: readonly InitiativeRow[];
  readonly rowsById: ReadonlyMap<string, InitiativeRow>;
  readonly visibleLinks: readonly InitiativeHierarchyLinkRow[];
  readonly visibleRows: readonly InitiativeRow[];
  readonly projectionNodeIds: ReadonlySet<string>;
}

interface OverviewMetadata {
  readonly orgNameById: ReadonlyMap<string, string>;
  readonly ownerNameById: ReadonlyMap<string, string>;
  readonly latestUpdateByInitiative: ReadonlyMap<string, UpdateRow>;
  readonly displayByInitiative: ReadonlyMap<string, EntityDisplayRow>;
}

interface OverviewHierarchyMaps {
  readonly parentByChild: ReadonlyMap<string, string>;
  readonly parentLinkByChild: ReadonlyMap<string, string>;
  readonly childrenByParent: ReadonlyMap<string, readonly string[]>;
}

interface OverviewTreeItem {
  readonly row: InitiativeRow;
  readonly parentInitiativeId: string | null;
  readonly parentLinkId: string | null;
  readonly depth: number;
}

async function loadOverviewContext(orgId: string, session: AuthSession): Promise<OverviewContext> {
  const [contextInitiatives, links] = await Promise.all([
    db.select().from(initiative).where(eq(initiative.organizationId, orgId)),
    db
      .select()
      .from(initiativeHierarchyLink)
      .where(eq(initiativeHierarchyLink.contextOrganizationId, orgId)),
  ]);
  const linkedIds = links.flatMap((link) => [link.parentInitiativeId, link.childInitiativeId]);
  const linkedInitiatives =
    linkedIds.length === 0
      ? []
      : await db.select().from(initiative).where(inArray(initiative.id, linkedIds));
  const candidateRows = [...contextInitiatives, ...linkedInitiatives];
  const accessibleNodeIds = await accessibleInitiativeNodeIds(session, candidateRows);
  const rowsById = new Map(
    candidateRows.filter((row) => accessibleNodeIds.has(row.id)).map((row) => [row.id, row]),
  );
  const projection = accessibleInitiativeHierarchyProjection(orgId, [...rowsById.values()], links);
  const visibleRows = [...rowsById.values()].filter((row) => projection.nodeIds.has(row.id));

  return {
    contextInitiatives,
    rowsById,
    visibleLinks: projection.links,
    visibleRows,
    projectionNodeIds: projection.nodeIds,
  };
}

async function loadOverviewMetadata(
  rowsById: ReadonlyMap<string, InitiativeRow>,
  visibleRows: readonly InitiativeRow[],
): Promise<OverviewMetadata> {
  const visibleIds = visibleRows.map((row) => row.id);
  const organizationIds = [...new Set(visibleRows.map((row) => row.organizationId))];
  const hasScopedRows = visibleIds.length > 0 && organizationIds.length > 0;

  const [orgNameById, ownerRows, updateRows, displayRows] = await Promise.all([
    loadOrganizationNamesById(organizationIds),
    db
      .select({ id: actor.id, displayName: actor.displayName })
      .from(actor)
      .where(
        inArray(
          actor.id,
          visibleRows.flatMap((row) => (row.ownerId ? [row.ownerId] : [])),
        ),
      ),
    hasScopedRows
      ? db
          .select()
          .from(update)
          .where(
            and(
              eq(update.subjectType, 'initiative'),
              inArray(update.subjectId, visibleIds),
              inArray(update.organizationId, organizationIds),
            ),
          )
          .orderBy(desc(update.createdAt), desc(update.id))
      : Promise.resolve([]),
    hasScopedRows
      ? db
          .select()
          .from(entityDisplay)
          .where(
            and(
              eq(entityDisplay.subjectType, 'initiative'),
              inArray(entityDisplay.subjectId, visibleIds),
              inArray(entityDisplay.organizationId, organizationIds),
            ),
          )
      : Promise.resolve([]),
  ]);

  const latestUpdateByInitiative = new Map<string, UpdateRow>();
  for (const row of updateRows) {
    if (rowsById.get(row.subjectId)?.organizationId !== row.organizationId) continue;
    if (!latestUpdateByInitiative.has(row.subjectId)) {
      latestUpdateByInitiative.set(row.subjectId, row);
    }
  }
  const displayByInitiative = new Map(
    displayRows
      .filter((row) => rowsById.get(row.subjectId)?.organizationId === row.organizationId)
      .map((row) => [row.subjectId, row]),
  );

  return {
    orgNameById,
    ownerNameById: new Map(ownerRows.map((row) => [row.id, row.displayName])),
    latestUpdateByInitiative,
    displayByInitiative,
  };
}

function buildOverviewHierarchyMaps(
  visibleLinks: readonly InitiativeHierarchyLinkRow[],
): OverviewHierarchyMaps {
  const parentByChild = new Map(
    visibleLinks.map((link) => [link.childInitiativeId, link.parentInitiativeId]),
  );
  const parentLinkByChild = new Map(visibleLinks.map((link) => [link.childInitiativeId, link.id]));
  const childrenByParent = new Map<string, string[]>();
  for (const link of visibleLinks) {
    const children = childrenByParent.get(link.parentInitiativeId) ?? [];
    children.push(link.childInitiativeId);
    childrenByParent.set(link.parentInitiativeId, children);
  }
  return { parentByChild, parentLinkByChild, childrenByParent };
}

function buildOverviewTree(
  context: OverviewContext,
  maps: OverviewHierarchyMaps,
): OverviewTreeItem[] {
  const overviewItems: OverviewTreeItem[] = [];
  const visit = (id: string, depth: number): void => {
    const row = context.rowsById.get(id);
    /* v8 ignore next -- @preserve defensive: `id` is always either a contextInitiatives row
     * (always in rowsById, filtered from the viewer's own org) or a visibleLinks child
     * (rowsById.has(child) is part of the visibleLinks filter itself), so this never misses. */
    if (!row) return;
    overviewItems.push({
      row,
      parentInitiativeId: maps.parentByChild.get(id) ?? null,
      parentLinkId: maps.parentLinkByChild.get(id) ?? null,
      depth,
    });
    const children = [...(maps.childrenByParent.get(id) ?? [])];
    children
      .sort((a, b) => {
        // Same invariant as above: every id here came from visibleLinks, so both lookups
        // always resolve to a real row with a real name — the `?? ''` never fires.
        /* v8 ignore start -- @preserve defensive: see the invariant note above */
        const left = context.rowsById.get(a)?.name ?? '';
        const right = context.rowsById.get(b)?.name ?? '';
        /* v8 ignore stop */
        return left.localeCompare(right);
      })
      .forEach((childId) => {
        visit(childId, depth + 1);
      });
  };
  context.contextInitiatives
    .filter((row) => context.projectionNodeIds.has(row.id) && !maps.parentByChild.has(row.id))
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((row) => {
      visit(row.id, 1);
    });
  return overviewItems;
}

function buildOverviewAttention(
  overviewItems: readonly OverviewTreeItem[],
  rowsById: ReadonlyMap<string, InitiativeRow>,
  parentByChild: ReadonlyMap<string, string>,
  metadata: OverviewMetadata,
): OverviewOutInput['attention'] {
  return rankInitiativeAttention(
    overviewItems.map(({ row }) => ({
      id: row.id,
      status: row.status,
      health: row.health,
      updateCadence: row.updateCadence,
      createdAt: row.createdAt,
      lastUpdateAt: metadata.latestUpdateByInitiative.get(row.id)?.createdAt ?? null,
    })),
    new Date(),
  ).map(({ candidate, severity, action }) => {
    const row = rowsById.get(candidate.id);
    /* v8 ignore next -- @preserve candidates are constructed from rowsById above */
    if (!row) throw new Error('Initiative attention row disappeared');
    const parentId = parentByChild.get(row.id) ?? null;
    const latest = metadata.latestUpdateByInitiative.get(row.id);
    // `organizationIds` (fed into the orgRows query above) is built from the same rowsById
    // set as `row`, so a row's own org always has a matching entry — the `?? ''` fallback
    // exists only to satisfy Map's `| undefined` return type.
    /* v8 ignore next -- @preserve defensive: see the invariant note above */
    const organizationName = metadata.orgNameById.get(row.organizationId) ?? '';
    // `parentId` (when non-null) always came from `visibleLinks`, whose filter requires
    // both ends to already be in `rowsById` — so a resolved parent always has a real name.
    let parentInitiativeName: string | null = null;
    if (parentId) {
      /* v8 ignore next -- @preserve defensive: see the invariant note above */
      parentInitiativeName = rowsById.get(parentId)?.name ?? null;
    }
    return {
      initiativeId: row.id,
      organizationId: row.organizationId,
      organizationName,
      parentInitiativeId: parentId,
      parentInitiativeName,
      title: row.name,
      excerpt: latest?.body ?? row.summary,
      severity,
      action,
      lastUpdateAt: latest?.createdAt.toISOString() ?? null,
    };
  });
}

function buildOverviewItemsOut(
  overviewItems: readonly OverviewTreeItem[],
  childrenByParent: ReadonlyMap<string, readonly string[]>,
  metadata: OverviewMetadata,
): OverviewOutInput['items'] {
  return overviewItems.map(({ row, parentInitiativeId, parentLinkId, depth }) => {
    const display = metadata.displayByInitiative.get(row.id);
    // `ownerRows` (fed into ownerNameById above) is queried for exactly the ownerIds
    // present on visible rows, and an owner's `onDelete: 'set null'` FK means a set
    // ownerId always still names a real actor — the `?? null` fallback never fires.
    let ownerName: string | null = null;
    if (row.ownerId) {
      /* v8 ignore next -- @preserve defensive: see the invariant note above */
      ownerName = metadata.ownerNameById.get(row.ownerId) ?? null;
    }
    return {
      ...toOut(row),
      display: display
        ? storedEntityDisplayOut('initiative', row.id, display)
        : defaultEntityDisplay('initiative', row.id),
      // Same org-id invariant as the attention list above.
      /* v8 ignore next -- @preserve defensive: see the invariant note above */
      organizationName: metadata.orgNameById.get(row.organizationId) ?? '',
      parentInitiativeId,
      parentLinkId,
      depth,
      childCount: childrenByParent.get(row.id)?.length ?? 0,
      ownerName,
      lastUpdateAt: metadata.latestUpdateByInitiative.get(row.id)?.createdAt.toISOString() ?? null,
    };
  });
}

/** Sub-router handling `GET /overview`. */
export const overviewRoutes = new Hono<AppEnv>().get(
  '/overview',
  apiDoc({
    tag: 'Initiatives',
    summary: 'Get the Initiative hierarchy and attention queue',
    description:
      'Returns the viewer-visible Initiative hierarchy for this workspace context together with up to four deduplicated attention items ranked by health severity and update staleness.',
    response: InitiativeOverviewOut,
  }),
  async (c) => {
    const { orgId } = c.get('actorCtx');
    const context = await loadOverviewContext(orgId, c.get('session'));
    const metadata = await loadOverviewMetadata(context.rowsById, context.visibleRows);
    const maps = buildOverviewHierarchyMaps(context.visibleLinks);
    const overviewItems = buildOverviewTree(context, maps);
    const attention = buildOverviewAttention(
      overviewItems,
      context.rowsById,
      maps.parentByChild,
      metadata,
    );
    const items = buildOverviewItemsOut(overviewItems, maps.childrenByParent, metadata);
    return ok(c, InitiativeOverviewOut, { items, attention });
  },
);
