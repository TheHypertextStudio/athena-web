/**
 * Deferred Initiative relationship-sections route (`GET /:id/relationships`) and connected-work scanners.
 */
import { db, initiativeProgram, initiativeProject, program, project } from '@docket/db';
import { InitiativeId } from '@docket/work/ids';
import { InitiativeRelationshipSections } from '@docket/work/initiative-contract';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv, AuthSession } from '../../context';
import { NotFoundError } from '../../error';
import { ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { zParam } from '../../lib/validate';
import { resourceAccessKey } from '../../permissions/resource-access';
import {
  boundedRelationshipCandidates,
  loadBoundedRelationshipHierarchy,
  MAX_CONNECTED_WORK,
  MAX_PROGRAM_ASSOCIATION_PAGE_QUERIES,
  MAX_PROGRAM_ASSOCIATION_SCAN_ROWS,
  MAX_PROJECT_ASSOCIATION_PAGE_QUERIES,
  MAX_PROJECT_ASSOCIATION_SCAN_ROWS,
  relationshipScanBudget,
  relationshipScanPageLimit,
} from './relationship-scan';
import {
  accessibleConnectedWorkKeys,
  loadOrganizationNamesById,
  requiredRelationshipValue,
  toReference,
  type InitiativeRow,
} from './shared';

type RelationshipSectionsOut = z.input<typeof InitiativeRelationshipSections>;
type ConnectedWorkEntry = RelationshipSectionsOut['connectedWork'][number];

interface ConnectedWorkRowBase {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly summary: string | null;
  readonly status: string;
  readonly health: ConnectedWorkEntry['health'];
}

interface ConnectedWorkCandidate<TRow extends ConnectedWorkRowBase> {
  readonly initiativeId: string;
  readonly associationOrganizationId: string;
  readonly row: TRow;
}

interface ScanConnectedWorkInput<TRow extends ConnectedWorkRowBase> {
  readonly kind: 'program' | 'project';
  readonly rootInitiativeId: string;
  readonly session: AuthSession;
  readonly rowsById: ReadonlyMap<string, InitiativeRow>;
  readonly maximumRows: number;
  readonly maximumQueries: number;
  readonly connectedByKey: Map<string, ConnectedWorkEntry>;
  readonly inheritedThroughInitiativeId: (initiativeId: string) => string | null;
  readonly fetchPage: (
    pageLimit: number,
    offset: number,
  ) => Promise<ConnectedWorkCandidate<TRow>[]>;
  readonly toEntry: (
    item: ConnectedWorkCandidate<TRow>,
    direct: boolean,
    inheritedThroughId: string | null,
  ) => ConnectedWorkEntry;
}

function appendAccessibleWorkEntries<TRow extends ConnectedWorkRowBase>(
  input: ScanConnectedWorkInput<TRow>,
  eligible: readonly ConnectedWorkCandidate<TRow>[],
  accessibleWorkKeys: ReadonlySet<string>,
): void {
  for (const item of eligible) {
    const accessKey = resourceAccessKey({
      organizationId: item.row.organizationId,
      kind: input.kind,
      id: item.row.id,
    });
    if (!accessibleWorkKeys.has(accessKey)) continue;
    const key = `${input.kind}:${item.row.id}`;
    if (input.connectedByKey.has(key)) continue;
    const direct = item.initiativeId === input.rootInitiativeId;
    input.connectedByKey.set(
      key,
      input.toEntry(item, direct, input.inheritedThroughInitiativeId(item.initiativeId)),
    );
    if (input.connectedByKey.size > MAX_CONNECTED_WORK) break;
  }
}

async function scanConnectedWorkKind<TRow extends ConnectedWorkRowBase>(
  input: ScanConnectedWorkInput<TRow>,
): Promise<boolean> {
  const budget = relationshipScanBudget(input.maximumRows, input.maximumQueries);
  let offset = 0;
  while (input.connectedByKey.size <= MAX_CONNECTED_WORK && !budget.truncated) {
    const pageLimit = relationshipScanPageLimit(budget);
    if (pageLimit === null) break;
    const page = await input.fetchPage(pageLimit, offset);
    const { candidates, truncated: scanTruncated } = boundedRelationshipCandidates(budget, page);
    if (page.length === 0 || candidates.length === 0) break;
    offset += page.length;
    const eligible = candidates.filter(
      (item) =>
        item.associationOrganizationId === item.row.organizationId &&
        input.rowsById.get(item.initiativeId)?.organizationId === item.row.organizationId,
    );
    const accessibleWorkKeys = await accessibleConnectedWorkKeys(
      input.session,
      input.kind === 'program' ? eligible : [],
      input.kind === 'project' ? eligible : [],
    );
    appendAccessibleWorkEntries(input, eligible, accessibleWorkKeys);
    if (
      scanTruncated ||
      page.length < pageLimit ||
      input.connectedByKey.size > MAX_CONNECTED_WORK
    ) {
      break;
    }
  }
  return budget.truncated;
}

function createInheritanceResolver(
  rootId: string,
  inheritedThrough: ReadonlyMap<string, string>,
): (initiativeId: string) => string | null {
  return (initiativeId: string): string | null => {
    if (initiativeId === rootId) return null;
    // Every non-root rollup id enters inheritedThrough before the connected-work queries run.
    return requiredRelationshipValue(
      inheritedThrough.get(initiativeId),
      'Initiative rollup child is missing its inheritance path',
    );
  };
}

function fetchProgramAssociationPage(
  rootId: string,
  rollupIds: readonly string[],
  pageLimit: number,
  offset: number,
): Promise<ConnectedWorkCandidate<typeof program.$inferSelect>[]> {
  return db
    .select({
      initiativeId: initiativeProgram.initiativeId,
      associationOrganizationId: initiativeProgram.organizationId,
      row: program,
    })
    .from(initiativeProgram)
    .innerJoin(program, eq(program.id, initiativeProgram.programId))
    .where(inArray(initiativeProgram.initiativeId, rollupIds))
    .orderBy(
      asc(sql<number>`case when ${initiativeProgram.initiativeId} = ${rootId} then 0 else 1 end`),
      asc(program.id),
      asc(initiativeProgram.initiativeId),
    )
    .limit(pageLimit)
    .offset(offset);
}

function fetchProjectAssociationPage(
  rootId: string,
  rollupIds: readonly string[],
  pageLimit: number,
  offset: number,
): Promise<ConnectedWorkCandidate<typeof project.$inferSelect>[]> {
  return db
    .select({
      initiativeId: initiativeProject.initiativeId,
      associationOrganizationId: initiativeProject.organizationId,
      row: project,
    })
    .from(initiativeProject)
    .innerJoin(project, eq(project.id, initiativeProject.projectId))
    .where(and(inArray(initiativeProject.initiativeId, rollupIds), isNull(project.archivedAt)))
    .orderBy(
      asc(sql<number>`case when ${initiativeProject.initiativeId} = ${rootId} then 0 else 1 end`),
      asc(project.id),
      asc(initiativeProject.initiativeId),
    )
    .limit(pageLimit)
    .offset(offset);
}

async function scanAllConnectedWork(
  id: string,
  rollupIds: readonly string[],
  session: AuthSession,
  rowsById: ReadonlyMap<string, InitiativeRow>,
  inheritedThrough: ReadonlyMap<string, string>,
): Promise<{
  readonly connectedWork: ConnectedWorkEntry[];
  readonly truncated: boolean;
}> {
  const connectedByKey = new Map<string, ConnectedWorkEntry>();
  const inheritedThroughInitiativeId = createInheritanceResolver(id, inheritedThrough);

  const programsTruncated = await scanConnectedWorkKind({
    kind: 'program',
    rootInitiativeId: id,
    session,
    rowsById,
    maximumRows: MAX_PROGRAM_ASSOCIATION_SCAN_ROWS,
    maximumQueries: MAX_PROGRAM_ASSOCIATION_PAGE_QUERIES,
    connectedByKey,
    inheritedThroughInitiativeId,
    fetchPage: (pageLimit, offset) => fetchProgramAssociationPage(id, rollupIds, pageLimit, offset),
    toEntry: (item, direct, inheritedThroughId) => ({
      kind: 'program',
      id: item.row.id,
      organizationId: item.row.organizationId,
      name: item.row.name,
      summary: item.row.summary,
      status: item.row.status,
      health: item.row.health,
      direct,
      inheritedThroughInitiativeId: inheritedThroughId,
      programId: null,
    }),
  });

  const projectsTruncated = await scanConnectedWorkKind({
    kind: 'project',
    rootInitiativeId: id,
    session,
    rowsById,
    maximumRows: MAX_PROJECT_ASSOCIATION_SCAN_ROWS,
    maximumQueries: MAX_PROJECT_ASSOCIATION_PAGE_QUERIES,
    connectedByKey,
    inheritedThroughInitiativeId,
    fetchPage: (pageLimit, offset) => fetchProjectAssociationPage(id, rollupIds, pageLimit, offset),
    toEntry: (item, direct, inheritedThroughId) => ({
      kind: 'project',
      id: item.row.id,
      organizationId: item.row.organizationId,
      name: item.row.name,
      summary: item.row.summary,
      status: item.row.status,
      health: item.row.health,
      direct,
      inheritedThroughInitiativeId: inheritedThroughId,
      programId: item.row.programId,
    }),
  });

  return {
    connectedWork: [...connectedByKey.values()],
    truncated: programsTruncated || projectsTruncated,
  };
}

/** Build only the hierarchy sections a reader asks for after opening a relationship tab. */
async function loadRelationshipSections(
  contextOrganizationId: string,
  id: string,
  session: AuthSession,
): Promise<RelationshipSectionsOut> {
  const hierarchy = await loadBoundedRelationshipHierarchy(contextOrganizationId, id, session);
  const { rowsById, parentLink, childLinks, descendantIds, inheritedThrough } = hierarchy;
  if (!rowsById.get(id)) throw new NotFoundError('Initiative not found');

  const rollupIds = [id, ...descendantIds];
  const { connectedWork, truncated: workScanTruncated } = await scanAllConnectedWork(
    id,
    rollupIds,
    session,
    rowsById,
    inheritedThrough,
  );

  const parentRow = parentLink ? rowsById.get(parentLink.parentInitiativeId) : null;
  const visibleChildren = childLinks.map((link) => ({
    // The bounded hierarchy loader includes a row for every authorized child link.
    child: requiredRelationshipValue(
      rowsById.get(link.childInitiativeId),
      'Visible Initiative child is missing from the relationship index',
    ),
    link,
  }));
  const truncated =
    hierarchy.truncated || workScanTruncated || connectedWork.length > MAX_CONNECTED_WORK;
  const referenceOrganizationIds = [parentRow, ...visibleChildren.map(({ child }) => child)]
    .filter((row): row is InitiativeRow => row !== null && row !== undefined)
    .map((row) => row.organizationId);
  const orgNameById = await loadOrganizationNamesById(referenceOrganizationIds);

  return {
    contextOrganizationId,
    parentLinkId: parentLink?.id ?? null,
    parent: parentRow
      ? toReference(
          parentRow,
          contextOrganizationId,
          orgNameById.get(parentRow.organizationId) ?? '',
        )
      : null,
    children: visibleChildren.map(({ child, link }) => ({
      ...toReference(child, contextOrganizationId, orgNameById.get(child.organizationId) ?? ''),
      parentInitiativeId: id,
      parentLinkId: link.id,
    })),
    connectedWork: connectedWork.slice(0, MAX_CONNECTED_WORK),
    truncated,
  };
}

/** Sub-router handling `GET /:id/relationships`. */
export const relationshipsRoutes = new Hono<AppEnv>().get(
  '/:id/relationships',
  apiDoc({
    tag: 'Initiatives',
    summary: 'Get deferred Initiative relationship sections',
    description:
      'Returns only the selected Initiative hierarchy context and connected work after a reader opens one of those tabs. It excludes labels, resources, updates, and organization rosters. Each ordered child, Program-association, and Project-association scan authorizes at most 512 raw candidates. The response sets `truncated` when a scan or the 100-item response cap stops the result.',
    response: InitiativeRelationshipSections,
  }),
  zParam(z.object({ id: InitiativeId })),
  async (c) => {
    const { orgId } = c.get('actorCtx');
    const { id } = c.req.valid('param');
    return ok(
      c,
      InitiativeRelationshipSections,
      await loadRelationshipSections(orgId, id, c.get('session')),
    );
  },
);
