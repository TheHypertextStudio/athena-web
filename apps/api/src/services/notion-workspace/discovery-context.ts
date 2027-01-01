/** Tenant and permission checks plus existing provenance used by read-only adoption discovery. */
import { canActor } from '@docket/authz';
import { db, integration, notionMirrorDatabase, notionMirrorRow, project, task } from '@docket/db';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type {
  NotionWorkspaceBinding,
  NotionWorkspaceEntity,
} from '@docket/connections/notion/workspace/contract';

import { CapabilityError, ConflictError, NotFoundError } from '../../error';

/** Explicit tenant scope is required before any provider or provenance read. */
export interface NotionDiscoveryInput {
  readonly organizationId: string;
  readonly integrationId: string;
  readonly actorId: string;
}

/** Known Notion source identifier paired with its mapped entity type. */
export interface KnownNotionSource {
  sourceId: string;
  entityType: NotionWorkspaceEntity;
}

/** Server-owned source facts and identity selection; no token is stored in the snapshot. */
export interface NotionDiscoveryContext {
  readonly organizationId: string;
  readonly integrationId: string;
  readonly expectedWorkspaceId: string | null;
  readonly bindings: readonly NotionWorkspaceBinding[];
  readonly bindingDiscovery?: 'complete' | 'partial';
  readonly knownSources?: readonly KnownNotionSource[];
  readonly credentialOwnerId?: string | null;
  readonly externalAccountId?: string | null;
}

/** Read tenant-scoped provenance rows without a provider call or ownership change. */
async function provenanceRows(organizationId: string, integrationId: string) {
  return Promise.all([
    db
      .select()
      .from(notionMirrorDatabase)
      .where(
        and(
          eq(notionMirrorDatabase.organizationId, organizationId),
          eq(notionMirrorDatabase.integrationId, integrationId),
          isNull(notionMirrorDatabase.archivedAt),
        ),
      )
      .limit(1001),
    db
      .select()
      .from(notionMirrorRow)
      .where(
        and(
          eq(notionMirrorRow.organizationId, organizationId),
          eq(notionMirrorRow.integrationId, integrationId),
          isNull(notionMirrorRow.deletedAt),
        ),
      )
      .limit(100001),
    db
      .select({ entityId: task.id, pageId: task.externalId, sourceId: task.externalListId })
      .from(task)
      .where(
        and(
          eq(task.organizationId, organizationId),
          eq(task.sourceIntegrationId, integrationId),
          isNull(task.archivedAt),
          isNotNull(task.externalId),
        ),
      )
      .limit(100001),
    db
      .select({ id: project.id })
      .from(project)
      .where(
        and(
          eq(project.organizationId, organizationId),
          eq(project.sourceIntegrationId, integrationId),
          isNull(project.archivedAt),
          isNotNull(project.externalId),
        ),
      )
      .limit(1),
  ]);
}

/** Load only this integration's existing identities, without modifying legacy source ownership. */
async function provenance(
  organizationId: string,
  integrationId: string,
): Promise<Pick<NotionDiscoveryContext, 'bindings' | 'knownSources' | 'bindingDiscovery'>> {
  const [designs, mirrored, linked, unresolvedProjects] = await provenanceRows(
    organizationId,
    integrationId,
  );
  const sourceByKind = new Map(
    designs.flatMap((design) =>
      design.externalDataSourceId
        ? [[design.entityType, design.externalDataSourceId] as const]
        : [],
    ),
  );
  const bindings: NotionWorkspaceBinding[] = [
    ...mirrored.flatMap((row) => {
      const sourceId = sourceByKind.get(row.entityType);
      return sourceId && row.externalPageId
        ? [
            {
              entityType: row.entityType,
              entityId: row.entityId,
              sourceId,
              pageId: row.externalPageId,
              origin: 'mirror' as const,
            },
          ]
        : [];
    }),
    ...linked.flatMap((row) =>
      row.sourceId && row.pageId
        ? [
            {
              entityType: 'task' as const,
              entityId: row.entityId,
              sourceId: row.sourceId,
              pageId: row.pageId,
              origin: 'linked' as const,
            },
          ]
        : [],
    ),
  ];
  const incomplete =
    designs.length > 1000 ||
    mirrored.length > 100000 ||
    linked.length > 100000 ||
    unresolvedProjects.length > 0 ||
    linked.some((row) => !row.sourceId) ||
    mirrored.some((row) => row.externalPageId && !sourceByKind.has(row.entityType));
  return {
    bindings: bindings.slice(0, 100000),
    knownSources: [...sourceByKind].map(([entityType, sourceId]) => ({ entityType, sourceId })),
    bindingDiscovery: incomplete || bindings.length > 100000 ? 'partial' : 'complete',
  };
}

/** Authorize a manager and resolve the selected Notion integration without leaking other tenants. */
export async function loadNotionDiscoveryContext(
  input: NotionDiscoveryInput,
): Promise<NotionDiscoveryContext> {
  const { organizationId, integrationId, actorId } = input;
  const [row] = await db
    .select()
    .from(integration)
    .where(
      and(
        eq(integration.id, integrationId),
        eq(integration.organizationId, organizationId),
        isNull(integration.archivedAt),
      ),
    )
    .limit(1);
  if (row?.provider !== 'notion') throw new NotFoundError('Integration not found');
  const permission = await canActor(
    actorId,
    'manage',
    { kind: 'organization', id: organizationId, orgId: organizationId },
    db,
  );
  if (!permission.allow) throw new CapabilityError();
  if (row.status === 'disconnected')
    throw new ConflictError(
      'Reconnect Notion before reviewing adoption',
      'credential_reauth_required',
    );
  return {
    organizationId,
    integrationId,
    expectedWorkspaceId: row.connection.externalWorkspaceId ?? null,
    credentialOwnerId: row.createdBy,
    externalAccountId: row.externalAccountId,
    ...(await provenance(organizationId, integrationId)),
  };
}
