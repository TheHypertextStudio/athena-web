/**
 * Bounded hierarchy traversal and scan-budget helpers for Initiative relationship queries.
 */
import { db, initiative, initiativeHierarchyLink } from '@docket/db';
import { and, asc, eq, inArray } from 'drizzle-orm';

import type { AuthSession } from '../../context';
import { NotFoundError } from '../../error';
import {
  accessibleInitiativeHierarchyProjection,
  accessibleInitiativeNodeIds,
} from '../initiative-hierarchy';
import type { InitiativeHierarchyLinkRow, InitiativeRow } from './shared';

/** Maximum number of hierarchy nodes returned in one relationship response. */
export const MAX_RELATIONSHIP_NODES = 100;

/** Maximum number of connected Programs/Projects returned in one relationship response. */
export const MAX_CONNECTED_WORK = 100;

const RELATIONSHIP_QUERY_PAGE_SIZE = 64;
const MAX_INITIATIVE_CHILD_SCAN_ROWS = 512;

/** Maximum raw Program association rows scanned per relationship request. */
export const MAX_PROGRAM_ASSOCIATION_SCAN_ROWS = 512;

/** Maximum raw Project association rows scanned per relationship request. */
export const MAX_PROJECT_ASSOCIATION_SCAN_ROWS = 512;

const MAX_INITIATIVE_CHILD_PAGE_QUERIES =
  MAX_RELATIONSHIP_NODES +
  Math.ceil((MAX_INITIATIVE_CHILD_SCAN_ROWS + 1) / RELATIONSHIP_QUERY_PAGE_SIZE);

/** Maximum paginated Program association queries permitted per relationship request. */
export const MAX_PROGRAM_ASSOCIATION_PAGE_QUERIES = Math.ceil(
  (MAX_PROGRAM_ASSOCIATION_SCAN_ROWS + 1) / RELATIONSHIP_QUERY_PAGE_SIZE,
);

/** Maximum paginated Project association queries permitted per relationship request. */
export const MAX_PROJECT_ASSOCIATION_PAGE_QUERIES = Math.ceil(
  (MAX_PROJECT_ASSOCIATION_SCAN_ROWS + 1) / RELATIONSHIP_QUERY_PAGE_SIZE,
);

/** Matches the database check that caps every workspace's Initiative depth at five nodes. */
const MAX_CONTEXT_HIERARCHY_DEPTH = 5;

/** Mutable scan budget enforcing row and query ceilings across paginated relationship scans. */
export interface RelationshipScanBudget {
  readonly maximumRows: number;
  readonly maximumQueries: number;
  rowsRead: number;
  queriesRead: number;
  truncated: boolean;
}

/** Result of consuming one raw database page against a {@link RelationshipScanBudget}. */
export interface BoundedScanPageResult<T> {
  readonly candidates: readonly T[];
  readonly truncated: boolean;
}

/** A visible Initiative child row paired with the hierarchy link connecting it to its parent. */
export interface VisibleInitiativeChild {
  readonly child: InitiativeRow;
  readonly link: InitiativeHierarchyLinkRow;
}

/** Bounded ancestor/descendant hierarchy state returned by {@link loadBoundedRelationshipHierarchy}. */
export interface BoundedRelationshipHierarchy {
  readonly rowsById: Map<string, InitiativeRow>;
  readonly parentLink: InitiativeHierarchyLinkRow | null;
  readonly childLinks: readonly InitiativeHierarchyLinkRow[];
  readonly descendantIds: readonly string[];
  readonly inheritedThrough: ReadonlyMap<string, string>;
  readonly truncated: boolean;
}

interface LoadVisibleChildrenInput {
  readonly contextOrganizationId: string;
  readonly parentInitiativeId: string;
  readonly session: AuthSession;
  readonly maximum: number;
  readonly scanBudget: RelationshipScanBudget;
}

interface PendingDescendant {
  readonly id: string;
  readonly firstHop: string;
}

interface DescendantTraversalState {
  readonly rowsById: Map<string, InitiativeRow>;
  readonly descendants: string[];
  readonly inheritedThrough: Map<string, string>;
  readonly seenDescendants: Set<string>;
  readonly pending: PendingDescendant[];
}

/** Create one raw-candidate budget, including one overflow probe beyond the row ceiling. */
export function relationshipScanBudget(
  maximumRows: number,
  maximumQueries: number,
): RelationshipScanBudget {
  return { maximumRows, maximumQueries, rowsRead: 0, queriesRead: 0, truncated: false };
}

/** Return the next bounded page size, or mark a request partial when its query ceiling is spent. */
export function relationshipScanPageLimit(budget: RelationshipScanBudget): number | null {
  if (budget.queriesRead >= budget.maximumQueries) {
    budget.truncated = true;
    return null;
  }
  return Math.min(RELATIONSHIP_QUERY_PAGE_SIZE, budget.maximumRows + 1 - budget.rowsRead);
}

/** Consume one raw page while reserving its final possible row as an overflow sentinel. */
export function boundedRelationshipCandidates<T>(
  budget: RelationshipScanBudget,
  page: readonly T[],
): BoundedScanPageResult<T> {
  budget.queriesRead += 1;
  const remaining = Math.max(0, budget.maximumRows - budget.rowsRead);
  const candidates = page.slice(0, remaining);
  budget.rowsRead += page.length;
  const truncated = candidates.length < page.length;
  if (truncated) budget.truncated = true;
  return { candidates, truncated };
}

function appendAccessibleChildren(
  visible: VisibleInitiativeChild[],
  candidates: readonly VisibleInitiativeChild[],
  accessibleIds: ReadonlySet<string>,
  maximum: number,
): void {
  for (const item of candidates) {
    if (!accessibleIds.has(item.child.id)) continue;
    visible.push(item);
    if (visible.length === maximum) break;
  }
}

/** Load at most `maximum` canonically visible children in stable id order. */
async function loadVisibleInitiativeChildren(
  input: LoadVisibleChildrenInput,
): Promise<VisibleInitiativeChild[]> {
  const { contextOrganizationId, parentInitiativeId, session, maximum, scanBudget } = input;
  const visible: VisibleInitiativeChild[] = [];
  let offset = 0;
  while (visible.length < maximum && !scanBudget.truncated) {
    const pageLimit = relationshipScanPageLimit(scanBudget);
    if (pageLimit === null) break;
    const page = await db
      .select({ link: initiativeHierarchyLink, child: initiative })
      .from(initiativeHierarchyLink)
      .innerJoin(initiative, eq(initiative.id, initiativeHierarchyLink.childInitiativeId))
      .where(
        and(
          eq(initiativeHierarchyLink.contextOrganizationId, contextOrganizationId),
          eq(initiativeHierarchyLink.parentInitiativeId, parentInitiativeId),
        ),
      )
      .orderBy(asc(initiative.id), asc(initiativeHierarchyLink.id))
      .limit(pageLimit)
      .offset(offset);
    const { candidates, truncated: scanTruncated } = boundedRelationshipCandidates(
      scanBudget,
      page,
    );
    if (page.length === 0 || candidates.length === 0) break;
    offset += page.length;
    const accessibleIds = await accessibleInitiativeNodeIds(
      session,
      candidates.map(({ child }) => child),
    );
    appendAccessibleChildren(visible, candidates, accessibleIds, maximum);
    if (scanTruncated || page.length < pageLimit) break;
  }
  return visible;
}

async function loadAncestorChain(
  contextOrganizationId: string,
  id: string,
): Promise<{
  readonly ancestorLinks: InitiativeHierarchyLinkRow[];
  readonly ancestorIds: string[];
}> {
  const ancestorLinks: InitiativeHierarchyLinkRow[] = [];
  const ancestorIds = [id];
  const seenAncestors = new Set(ancestorIds);
  let cursor = id;
  while (ancestorIds.length <= MAX_CONTEXT_HIERARCHY_DEPTH) {
    const parentRows = await db
      .select()
      .from(initiativeHierarchyLink)
      .where(
        and(
          eq(initiativeHierarchyLink.contextOrganizationId, contextOrganizationId),
          eq(initiativeHierarchyLink.childInitiativeId, cursor),
        ),
      )
      .orderBy(asc(initiativeHierarchyLink.id))
      .limit(1);
    const parentLink = parentRows[0];
    if (!parentLink) break;
    if (
      seenAncestors.has(parentLink.parentInitiativeId) ||
      ancestorIds.length === MAX_CONTEXT_HIERARCHY_DEPTH
    ) {
      throw new NotFoundError('Initiative not found');
    }
    ancestorLinks.push(parentLink);
    ancestorIds.push(parentLink.parentInitiativeId);
    seenAncestors.add(parentLink.parentInitiativeId);
    cursor = parentLink.parentInitiativeId;
  }
  return { ancestorLinks, ancestorIds };
}

async function loadAuthorizedAncestors(
  contextOrganizationId: string,
  id: string,
  session: AuthSession,
): Promise<{
  readonly rowsById: Map<string, InitiativeRow>;
  readonly parentLink: InitiativeHierarchyLinkRow | null;
  readonly ancestorIds: string[];
}> {
  const { ancestorLinks, ancestorIds } = await loadAncestorChain(contextOrganizationId, id);
  const ancestorRows = await db
    .select()
    .from(initiative)
    .where(inArray(initiative.id, ancestorIds));
  const accessibleAncestorIds = await accessibleInitiativeNodeIds(session, ancestorRows);
  const ancestorProjection = accessibleInitiativeHierarchyProjection(
    contextOrganizationId,
    ancestorRows.filter((row) => accessibleAncestorIds.has(row.id)),
    ancestorLinks,
  );
  if (!ancestorProjection.nodeIds.has(id)) throw new NotFoundError('Initiative not found');

  const rowsById = new Map(
    ancestorRows
      .filter((row) => ancestorProjection.nodeIds.has(row.id))
      .map((row) => [row.id, row]),
  );
  return {
    rowsById,
    parentLink: ancestorLinks[0] ?? null,
    ancestorIds,
  };
}

function recordVisitedChildren(
  children: readonly VisibleInitiativeChild[],
  firstHopForItem: string | null,
  state: DescendantTraversalState,
): void {
  for (const item of children) {
    if (state.seenDescendants.has(item.child.id)) throw new NotFoundError('Initiative not found');
    const firstHop = firstHopForItem ?? item.child.id;
    state.seenDescendants.add(item.child.id);
    state.rowsById.set(item.child.id, item.child);
    state.descendants.push(item.child.id);
    state.inheritedThrough.set(item.child.id, firstHop);
    state.pending.push({ id: item.child.id, firstHop });
  }
}

async function expandDescendantQueue(
  contextOrganizationId: string,
  session: AuthSession,
  childScanBudget: RelationshipScanBudget,
  state: DescendantTraversalState,
): Promise<void> {
  let pendingIndex = 0;
  while (
    state.descendants.length <= MAX_RELATIONSHIP_NODES &&
    pendingIndex < state.pending.length &&
    !childScanBudget.truncated
  ) {
    const parent = state.pending[pendingIndex];
    pendingIndex += 1;
    if (!parent) break;
    const children = await loadVisibleInitiativeChildren({
      contextOrganizationId,
      parentInitiativeId: parent.id,
      session,
      maximum: MAX_RELATIONSHIP_NODES + 1 - state.descendants.length,
      scanBudget: childScanBudget,
    });
    recordVisitedChildren(children, parent.firstHop, state);
  }
}

/** Load the authorized ancestor chain and a bounded authorized descendant projection. */
export async function loadBoundedRelationshipHierarchy(
  contextOrganizationId: string,
  id: string,
  session: AuthSession,
): Promise<BoundedRelationshipHierarchy> {
  const { rowsById, parentLink, ancestorIds } = await loadAuthorizedAncestors(
    contextOrganizationId,
    id,
    session,
  );
  const childScanBudget = relationshipScanBudget(
    MAX_INITIATIVE_CHILD_SCAN_ROWS,
    MAX_INITIATIVE_CHILD_PAGE_QUERIES,
  );
  const directChildren = await loadVisibleInitiativeChildren({
    contextOrganizationId,
    parentInitiativeId: id,
    session,
    maximum: MAX_RELATIONSHIP_NODES + 1,
    scanBudget: childScanBudget,
  });
  const state: DescendantTraversalState = {
    rowsById,
    descendants: [],
    inheritedThrough: new Map<string, string>(),
    seenDescendants: new Set(ancestorIds),
    pending: [],
  };
  recordVisitedChildren(directChildren, null, state);
  await expandDescendantQueue(contextOrganizationId, session, childScanBudget, state);
  return {
    rowsById: state.rowsById,
    parentLink,
    childLinks: directChildren.slice(0, MAX_RELATIONSHIP_NODES).map(({ link }) => link),
    descendantIds: state.descendants.slice(0, MAX_RELATIONSHIP_NODES),
    inheritedThrough: state.inheritedThrough,
    truncated: childScanBudget.truncated || state.descendants.length > MAX_RELATIONSHIP_NODES,
  };
}
