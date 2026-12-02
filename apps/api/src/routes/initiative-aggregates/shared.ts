/**
 * Shared types and authorization/lookup helpers for Initiative aggregate routes.
 */
import { db, type initiative, type initiativeHierarchyLink, organization } from '@docket/db';
import { inArray } from 'drizzle-orm';

import type { AuthSession } from '../../context';
import { viewableResourceKeys, type ResourceAccessRef } from '../../permissions/resource-access';

/** Row type for an Initiative record. */
export type InitiativeRow = typeof initiative.$inferSelect;

/** Row type for an Initiative hierarchy link record. */
export type InitiativeHierarchyLinkRow = typeof initiativeHierarchyLink.$inferSelect;

/** Compact Initiative reference returned by aggregate and relationship endpoints. */
export interface InitiativeReference {
  readonly id: string;
  readonly organizationId: string;
  readonly organizationName: string;
  readonly name: string;
  readonly status: InitiativeRow['status'];
  readonly health: InitiativeRow['health'];
  readonly crossWorkspace: boolean;
}

/** Minimal Program or Project row shape needed for resource-access authorization checks. */
export interface ConnectedWorkAccessRow {
  readonly id: string;
  readonly organizationId: string;
}

/** Wrapper carrying a Program or Project row for connected-work authorization checks. */
export interface ConnectedWorkAccessItem {
  readonly row: ConnectedWorkAccessRow;
}

/** Convert a hierarchy node to the compact reference returned by aggregate detail. */
export function toReference(
  row: InitiativeRow,
  contextOrganizationId: string,
  organizationName: string,
): InitiativeReference {
  return {
    id: row.id,
    organizationId: row.organizationId,
    organizationName,
    name: row.name,
    status: row.status,
    health: row.health,
    crossWorkspace: row.organizationId !== contextOrganizationId,
  };
}

/** Return a value proven by the relationship filter, or fail loudly if stored data breaks it. */
export function requiredRelationshipValue<T>(value: T | undefined, message: string): T {
  /* v8 ignore next -- @preserve authorized hierarchy rows establish these lookups before use. */
  if (value === undefined) throw new Error(message);
  return value;
}

/** Resolve the set of canonical resource access keys viewable by the current session. */
export async function accessibleConnectedWorkKeys(
  session: AuthSession,
  programs: readonly ConnectedWorkAccessItem[],
  projects: readonly ConnectedWorkAccessItem[],
): Promise<Set<string>> {
  if (!session?.user) return new Set();
  const refs: ResourceAccessRef[] = [
    ...programs.map(({ row }) => ({
      organizationId: row.organizationId,
      kind: 'program',
      id: row.id,
    })),
    ...projects.map(({ row }) => ({
      organizationId: row.organizationId,
      kind: 'project',
      id: row.id,
    })),
  ];
  return new Set(await viewableResourceKeys(session.user.id, refs));
}

/** Load organization display names keyed by organization id for the given candidate ids. */
export async function loadOrganizationNamesById(
  organizationIds: readonly string[],
): Promise<Map<string, string>> {
  const uniqueIds = [...new Set(organizationIds)];
  if (uniqueIds.length === 0) return new Map();
  const orgRows = await db
    .select({ id: organization.id, name: organization.name })
    .from(organization)
    .where(inArray(organization.id, uniqueIds));
  return new Map(orgRows.map((row) => [row.id, row.name]));
}
