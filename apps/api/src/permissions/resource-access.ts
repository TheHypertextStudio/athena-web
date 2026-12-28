import { type Capability, CAPABILITY_RANK } from '@docket/authz';
import type * as DbModule from '@docket/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';

type ResourceAccessDatabase = Pick<typeof DbModule.db, 'select'>;

/** A resource kind whose visibility can be resolved through grants. */
export type GrantableResourceKind =
  'organization' | 'team' | 'initiative' | 'program' | 'project' | 'cycle' | 'task';

/** An organization-scoped resource whose access should be resolved. */
export interface ResourceAccessRef {
  /** The organization the caller says owns the resource. */
  readonly organizationId: string;
  /** The resource kind. Unsupported kinds resolve to no access. */
  readonly kind: string;
  /** The resource identifier. */
  readonly id: string;
}

/** The caller's effective read access to one resource. */
export interface ResourceAccessResult {
  /** Whether the caller can view the resource. */
  readonly canView: boolean;
  /** The strongest applicable explicit or public-baseline capability. */
  readonly effectiveCapability: Capability | null;
}

/** One actor the caller acts as in one organization, with the role its grants inherit. */
export interface CallerOrgAccess {
  readonly organizationId: string;
  readonly actorId: string;
  readonly roleId: string | null;
  readonly isGuest: boolean;
}

interface ResourceChainRef {
  kind: GrantableResourceKind;
  id: string;
}

interface ResourceFacts {
  readonly organizationId: string;
  readonly visibility: 'public' | 'private';
  readonly chain: readonly ResourceChainRef[];
}

interface CallerGrant {
  readonly organizationId: string;
  readonly subjectKind: 'actor' | 'role';
  readonly subjectId: string;
  readonly resourceKind: GrantableResourceKind;
  readonly resourceId: string;
  readonly capabilities: readonly Capability[];
  readonly effect: 'allow' | 'deny';
  readonly cascades: boolean;
  readonly expiresAt: Date | null;
}

/**
 * Build the stable key used by batched resource-access results.
 *
 * @param ref - The organization-scoped resource reference.
 * @returns A stable organization, kind, and resource identifier key.
 */
export function resourceAccessKey(ref: ResourceAccessRef): string {
  return `${ref.organizationId}:${ref.kind}:${ref.id}`;
}

/**
 * Resolve view access and the effective capability for a batch of resources.
 *
 * @remarks
 * Only active, unarchived human memberships participate. Public resources give non-guests a
 * `view` baseline, while actor and same-organization role grants can raise that capability.
 * Private resources and guests require a direct or cascading allow grant.
 *
 * @param userId - The user whose active, unarchived organization memberships should be resolved.
 * @param refs - Resource references to resolve in one batch.
 * @param database - Optional transaction or database that owns the authorization snapshot.
 * @returns A map containing an entry for every input reference, keyed by
 * {@link resourceAccessKey}.
 */
export async function resolveResourceAccess(
  userId: string,
  refs: readonly ResourceAccessRef[],
  database?: ResourceAccessDatabase,
): Promise<Map<string, ResourceAccessResult>> {
  if (refs.length === 0) return new Map();
  const organizationIds = [...new Set(refs.map((ref) => ref.organizationId))];
  const accesses = await loadCallerOrgAccess(userId, organizationIds, database);
  return resolveResourceAccessForActors(accesses, refs, database);
}

/**
 * Resolve view access for a batch of resources on behalf of already-resolved actors.
 *
 * @remarks
 * This is the grant evaluation behind {@link resolveResourceAccess}, for a caller that is not a
 * user, such as a registered agent acting through its own actor. Each access record names one
 * active actor in one organization; resources in any other organization resolve to no access.
 *
 * @param accesses - The caller's actor, role, and guest status per organization.
 * @param refs - Resource references to resolve in one batch.
 * @param database - Optional transaction or database that owns the authorization snapshot.
 * @returns A map containing an entry for every input reference, keyed by
 * {@link resourceAccessKey}.
 */
export async function resolveResourceAccessForActors(
  accesses: readonly CallerOrgAccess[],
  refs: readonly ResourceAccessRef[],
  database?: ResourceAccessDatabase,
): Promise<Map<string, ResourceAccessResult>> {
  const result = new Map<string, ResourceAccessResult>();
  for (const ref of refs) {
    result.set(resourceAccessKey(ref), { canView: false, effectiveCapability: null });
  }
  if (refs.length === 0 || accesses.length === 0) return result;

  const accessByOrg = new Map(accesses.map((access) => [access.organizationId, access]));
  const [facts, grants] = await Promise.all([
    loadResourceFacts(refs, database),
    loadCallerGrants(accesses, database),
  ]);

  for (const ref of refs) {
    const key = resourceAccessKey(ref);
    const access = accessByOrg.get(ref.organizationId);
    const fact = facts.get(key);
    if (!access || !fact) continue;

    const baseline: Capability | null =
      fact.visibility === 'public' && !access.isGuest ? 'view' : null;
    const explicit = strongestGrantCapability(fact, grants, access);
    const effectiveCapability = strongestCapability(baseline, explicit);
    result.set(key, {
      canView: effectiveCapability !== null,
      effectiveCapability,
    });
  }

  return result;
}

/**
 * Resolve a batch and return the stable keys for resources the user can view.
 *
 * @param userId - The user whose resource access should be resolved.
 * @param refs - Resource references that may contain duplicate keys.
 * @param database - Optional transaction or database that owns the authorization snapshot.
 * @returns The unique {@link resourceAccessKey} values whose resolved access includes view.
 */
export async function viewableResourceKeys(
  userId: string,
  refs: readonly ResourceAccessRef[],
  database?: ResourceAccessDatabase,
): Promise<ReadonlySet<string>> {
  const uniqueRefs = [...new Map(refs.map((ref) => [resourceAccessKey(ref), ref])).values()];
  const accessByResource = await resolveResourceAccess(userId, uniqueRefs, database);
  return new Set(
    uniqueRefs
      .filter((ref) => accessByResource.get(resourceAccessKey(ref))?.canView === true)
      .map(resourceAccessKey),
  );
}

async function loadCallerOrgAccess(
  userId: string,
  organizationIds: readonly string[],
  database?: ResourceAccessDatabase,
): Promise<CallerOrgAccess[]> {
  const schema = await import('@docket/db');
  const rows = await (database ?? schema.db)
    .select({
      organizationId: schema.actor.organizationId,
      actorId: schema.actor.id,
      roleId: schema.role.id,
      roleKey: schema.role.key,
      roleDefaultVisibility: schema.role.defaultVisibility,
    })
    .from(schema.actor)
    .leftJoin(
      schema.role,
      and(
        eq(schema.actor.roleId, schema.role.id),
        eq(schema.actor.organizationId, schema.role.organizationId),
      ),
    )
    .where(
      and(
        eq(schema.actor.userId, userId),
        eq(schema.actor.kind, 'human'),
        eq(schema.actor.status, 'active'),
        isNull(schema.actor.archivedAt),
        inArray(schema.actor.organizationId, organizationIds),
      ),
    );
  return rows.map((row) => ({
    organizationId: row.organizationId,
    actorId: row.actorId,
    roleId: row.roleId,
    isGuest: row.roleKey === 'guest' || row.roleDefaultVisibility === 'private',
  }));
}

async function loadTaskResourceFacts(
  schema: typeof DbModule,
  queryDatabase: ResourceAccessDatabase,
  taskRefs: readonly ResourceAccessRef[],
  facts: Map<string, ResourceFacts>,
): Promise<void> {
  if (taskRefs.length === 0) return;
  const rows = await queryDatabase
    .select({
      id: schema.task.id,
      organizationId: schema.task.organizationId,
      visibility: schema.task.visibility,
      teamId: schema.task.teamId,
      projectId: schema.task.projectId,
      programId: schema.task.programId,
      projectProgramId: schema.project.programId,
    })
    .from(schema.task)
    .leftJoin(
      schema.project,
      and(
        eq(schema.project.id, schema.task.projectId),
        eq(schema.project.organizationId, schema.task.organizationId),
      ),
    )
    .where(
      inArray(
        schema.task.id,
        taskRefs.map((ref) => ref.id),
      ),
    );
  const byRow = refsByRow(taskRefs);
  for (const row of rows) {
    const ref = byRow.get(`${row.organizationId}:${row.id}`);
    if (!ref) continue;
    const effectiveProgramId = row.programId ?? row.projectProgramId;
    facts.set(resourceAccessKey(ref), {
      organizationId: row.organizationId,
      visibility: row.visibility,
      chain: [
        { kind: 'task', id: row.id },
        { kind: 'team', id: row.teamId },
        ...(row.projectId ? [{ kind: 'project' as const, id: row.projectId }] : []),
        ...(effectiveProgramId ? [{ kind: 'program' as const, id: effectiveProgramId }] : []),
        { kind: 'organization', id: row.organizationId },
      ],
    });
  }
}

async function loadProjectResourceFacts(
  schema: typeof DbModule,
  queryDatabase: ResourceAccessDatabase,
  projectRefs: readonly ResourceAccessRef[],
  facts: Map<string, ResourceFacts>,
): Promise<void> {
  if (projectRefs.length === 0) return;
  const rows = await queryDatabase
    .select({
      id: schema.project.id,
      organizationId: schema.project.organizationId,
      visibility: schema.project.visibility,
      teamId: schema.project.teamId,
      programId: schema.project.programId,
    })
    .from(schema.project)
    .where(
      inArray(
        schema.project.id,
        projectRefs.map((ref) => ref.id),
      ),
    );
  const byRow = refsByRow(projectRefs);
  for (const row of rows) {
    const ref = byRow.get(`${row.organizationId}:${row.id}`);
    if (!ref) continue;
    facts.set(resourceAccessKey(ref), {
      organizationId: row.organizationId,
      visibility: row.visibility,
      chain: [
        { kind: 'project', id: row.id },
        ...(row.teamId ? [{ kind: 'team' as const, id: row.teamId }] : []),
        ...(row.programId ? [{ kind: 'program' as const, id: row.programId }] : []),
        { kind: 'organization', id: row.organizationId },
      ],
    });
  }
}

async function loadProgramResourceFacts(
  schema: typeof DbModule,
  queryDatabase: ResourceAccessDatabase,
  programRefs: readonly ResourceAccessRef[],
  facts: Map<string, ResourceFacts>,
): Promise<void> {
  if (programRefs.length === 0) return;
  const rows = await queryDatabase
    .select({
      id: schema.program.id,
      organizationId: schema.program.organizationId,
      visibility: schema.program.visibility,
    })
    .from(schema.program)
    .where(
      inArray(
        schema.program.id,
        programRefs.map((ref) => ref.id),
      ),
    );
  const byRow = refsByRow(programRefs);
  for (const row of rows) {
    const ref = byRow.get(`${row.organizationId}:${row.id}`);
    if (!ref) continue;
    facts.set(resourceAccessKey(ref), {
      organizationId: row.organizationId,
      visibility: row.visibility,
      chain: [
        { kind: 'program', id: row.id },
        { kind: 'organization', id: row.organizationId },
      ],
    });
  }
}

async function loadInitiativeResourceFacts(
  schema: typeof DbModule,
  queryDatabase: ResourceAccessDatabase,
  initiativeRefs: readonly ResourceAccessRef[],
  facts: Map<string, ResourceFacts>,
): Promise<void> {
  if (initiativeRefs.length === 0) return;
  const rows = await queryDatabase
    .select({
      id: schema.initiative.id,
      organizationId: schema.initiative.organizationId,
    })
    .from(schema.initiative)
    .where(
      inArray(
        schema.initiative.id,
        initiativeRefs.map((ref) => ref.id),
      ),
    );
  const byRow = refsByRow(initiativeRefs);
  for (const row of rows) {
    const ref = byRow.get(`${row.organizationId}:${row.id}`);
    if (!ref) continue;
    facts.set(resourceAccessKey(ref), {
      organizationId: row.organizationId,
      visibility: 'public',
      chain: [
        { kind: 'initiative', id: row.id },
        { kind: 'organization', id: row.organizationId },
      ],
    });
  }
}

async function loadTeamResourceFacts(
  schema: typeof DbModule,
  queryDatabase: ResourceAccessDatabase,
  teamRefs: readonly ResourceAccessRef[],
  facts: Map<string, ResourceFacts>,
): Promise<void> {
  if (teamRefs.length === 0) return;
  const rows = await queryDatabase
    .select({
      id: schema.team.id,
      organizationId: schema.team.organizationId,
      visibility: schema.team.visibility,
    })
    .from(schema.team)
    .where(
      inArray(
        schema.team.id,
        teamRefs.map((ref) => ref.id),
      ),
    );
  const byRow = refsByRow(teamRefs);
  for (const row of rows) {
    const ref = byRow.get(`${row.organizationId}:${row.id}`);
    if (!ref) continue;
    facts.set(resourceAccessKey(ref), {
      organizationId: row.organizationId,
      visibility: row.visibility,
      chain: [
        { kind: 'team', id: row.id },
        { kind: 'organization', id: row.organizationId },
      ],
    });
  }
}

async function loadCycleResourceFacts(
  schema: typeof DbModule,
  queryDatabase: ResourceAccessDatabase,
  cycleRefs: readonly ResourceAccessRef[],
  facts: Map<string, ResourceFacts>,
): Promise<void> {
  if (cycleRefs.length === 0) return;
  const rows = await queryDatabase
    .select({
      id: schema.cycle.id,
      organizationId: schema.cycle.organizationId,
      teamId: schema.cycle.teamId,
    })
    .from(schema.cycle)
    .where(
      inArray(
        schema.cycle.id,
        cycleRefs.map((ref) => ref.id),
      ),
    );
  const byRow = refsByRow(cycleRefs);
  for (const row of rows) {
    const ref = byRow.get(`${row.organizationId}:${row.id}`);
    if (!ref) continue;
    facts.set(resourceAccessKey(ref), {
      organizationId: row.organizationId,
      visibility: 'public',
      chain: [
        { kind: 'cycle', id: row.id },
        { kind: 'team', id: row.teamId },
        { kind: 'organization', id: row.organizationId },
      ],
    });
  }
}

async function loadOrganizationResourceFacts(
  schema: typeof DbModule,
  queryDatabase: ResourceAccessDatabase,
  orgRefs: readonly ResourceAccessRef[],
  facts: Map<string, ResourceFacts>,
): Promise<void> {
  if (orgRefs.length === 0) return;
  const rows = await queryDatabase
    .select({ id: schema.organization.id })
    .from(schema.organization)
    .where(
      inArray(
        schema.organization.id,
        orgRefs.map((ref) => ref.id),
      ),
    );
  for (const row of rows) {
    const ref = orgRefs.find(
      (candidate) => candidate.id === row.id && candidate.organizationId === row.id,
    );
    if (!ref) continue;
    facts.set(resourceAccessKey(ref), {
      organizationId: row.id,
      visibility: 'public',
      chain: [{ kind: 'organization', id: row.id }],
    });
  }
}

async function loadResourceFacts(
  refs: readonly ResourceAccessRef[],
  database?: ResourceAccessDatabase,
): Promise<Map<string, ResourceFacts>> {
  const schema = await import('@docket/db');
  const queryDatabase = database ?? schema.db;
  const facts = new Map<string, ResourceFacts>();
  const refsByKind = new Map<string, ResourceAccessRef[]>();
  for (const ref of refs) {
    const bucket = refsByKind.get(ref.kind) ?? [];
    bucket.push(ref);
    refsByKind.set(ref.kind, bucket);
  }

  // Each kind reads its own table, so they share one trip to the database instead of taking turns.
  await Promise.all([
    loadTaskResourceFacts(schema, queryDatabase, refsByKind.get('task') ?? [], facts),
    loadProjectResourceFacts(schema, queryDatabase, refsByKind.get('project') ?? [], facts),
    loadProgramResourceFacts(schema, queryDatabase, refsByKind.get('program') ?? [], facts),
    loadInitiativeResourceFacts(schema, queryDatabase, refsByKind.get('initiative') ?? [], facts),
    loadTeamResourceFacts(schema, queryDatabase, refsByKind.get('team') ?? [], facts),
    loadCycleResourceFacts(schema, queryDatabase, refsByKind.get('cycle') ?? [], facts),
    loadOrganizationResourceFacts(
      schema,
      queryDatabase,
      refsByKind.get('organization') ?? [],
      facts,
    ),
  ]);

  return facts;
}

/** References by organization and id, so a batch of thousands is not searched once per row. */
function refsByRow(refs: readonly ResourceAccessRef[]): Map<string, ResourceAccessRef> {
  return new Map(refs.map((ref) => [`${ref.organizationId}:${ref.id}`, ref]));
}

async function loadCallerGrants(
  accesses: readonly CallerOrgAccess[],
  database?: ResourceAccessDatabase,
): Promise<CallerGrant[]> {
  if (accesses.length === 0) return [];
  const schema = await import('@docket/db');
  const organizationIds = [...new Set(accesses.map((access) => access.organizationId))];
  const subjectIds = [
    ...new Set(
      accesses.flatMap((access) =>
        [access.actorId, access.roleId].filter((id): id is string => Boolean(id)),
      ),
    ),
  ];
  if (subjectIds.length === 0) return [];
  return (database ?? schema.db)
    .select({
      organizationId: schema.grant.organizationId,
      subjectKind: schema.grant.subjectKind,
      subjectId: schema.grant.subjectId,
      resourceKind: schema.grant.resourceKind,
      resourceId: schema.grant.resourceId,
      capabilities: schema.grant.capabilities,
      effect: schema.grant.effect,
      cascades: schema.grant.cascades,
      expiresAt: schema.grant.expiresAt,
    })
    .from(schema.grant)
    .where(
      and(
        inArray(schema.grant.organizationId, organizationIds),
        inArray(schema.grant.subjectId, subjectIds),
      ),
    );
}

function strongestGrantCapability(
  fact: ResourceFacts,
  grants: readonly CallerGrant[],
  access: CallerOrgAccess,
): Capability | null {
  const now = Date.now();
  let best: Capability | null = null;

  for (const grant of grants) {
    if (grant.organizationId !== fact.organizationId) continue;
    if (!grantMatchesCaller(grant, access)) continue;
    if (grant.effect !== 'allow') continue;
    if (grant.expiresAt && grant.expiresAt.getTime() < now) continue;

    const resourceIndex = fact.chain.findIndex(
      (resource) => resource.kind === grant.resourceKind && resource.id === grant.resourceId,
    );
    if (resourceIndex < 0 || (resourceIndex > 0 && !grant.cascades)) continue;

    for (const capability of grant.capabilities) {
      best = strongestCapability(best, capability);
    }
  }

  return best;
}

function grantMatchesCaller(grant: CallerGrant, access: CallerOrgAccess): boolean {
  if (grant.subjectKind === 'actor') return grant.subjectId === access.actorId;
  return access.roleId !== null && grant.subjectId === access.roleId;
}

function strongestCapability(left: Capability | null, right: Capability | null): Capability | null {
  if (left === null) return right;
  if (right === null) return left;
  return CAPABILITY_RANK[right] > CAPABILITY_RANK[left] ? right : left;
}
