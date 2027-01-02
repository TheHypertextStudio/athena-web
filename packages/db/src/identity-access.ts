/**
 * `@docket/db/identity-access` — persistence facts for explicit authorization.
 *
 * @remarks
 * This adapter owns Athena's actor, containment, and grant queries. It deliberately returns
 * normalized facts instead of deciding access: callers pass those facts to the pure
 * `@docket/identity-access` evaluator along with the capability and time for their request.
 */
import type { Database } from './client';
import { actor, grant, project, role, task } from './schema';
import type {
  ExplicitGrant,
  GrantPrincipal,
  GrantResourceChain,
  GrantResourceKind,
} from '@docket/identity-access/grants';
import { and, eq, inArray } from 'drizzle-orm';

/** Compatibility name for Identity & Access's explicit-grant resource vocabulary. */
export type ResourceKind = GrantResourceKind;

/** A reference to a containment node (kind + id + owning organization). */
export interface ResourceRef {
  /** The node kind. */
  readonly kind: ResourceKind;
  /** The node id. */
  readonly id: string;
  /** The owning organization id. */
  readonly orgId: string;
}

/** The persistence facts required by the pure explicit-allow evaluator. */
export interface ExplicitAuthorizationFacts {
  /** The actor and authoritative role selected for the authorization decision. */
  readonly principal: GrantPrincipal;
  /** The target-first containment facts for the resource. */
  readonly resourceChain: GrantResourceChain;
  /** The candidate explicit grants for the actor, role, and containment chain. */
  readonly grants: readonly ExplicitGrant[];
}

/** A reason this adapter could not load authorization facts for an actor. */
export type ExplicitAuthorizationFactsDenial =
  'actor_not_found' | 'cross_org' | 'actor_suspended' | 'actor_archived';

/** The result of loading explicit authorization facts from Athena's database. */
export type LoadExplicitAuthorizationFactsResult =
  | { readonly kind: 'ready'; readonly facts: ExplicitAuthorizationFacts }
  | { readonly kind: ExplicitAuthorizationFactsDenial };

interface TaskAuthRow {
  readonly id: string;
  readonly teamId: string;
  readonly projectId: string | null;
  readonly programId: string | null;
  readonly projectProgramId: string | null;
}

interface ProjectAuthRow {
  readonly id: string;
  readonly teamId: string | null;
  readonly programId: string | null;
}

interface ActorWithRoleRow {
  readonly actor: typeof actor.$inferSelect;
  readonly role: typeof role.$inferSelect | null;
}

/**
 * Builds the containment chain for `target`: the target itself, its FK ancestors, and the
 * organization root.
 *
 * @param target - The resource whose explicit grants are being considered.
 * @param db - The database client.
 * @returns the chain from most-specific to the organization root.
 */
export async function ancestorChain(target: ResourceRef, db: Database): Promise<ResourceRef[]> {
  if (target.kind === 'organization') {
    return [{ kind: 'organization', id: target.orgId, orgId: target.orgId }];
  }
  const taskRow = target.kind === 'task' ? (await loadTaskAuthRows(db, [target.id]))[0] : undefined;
  const projectRow =
    target.kind === 'project' ? (await loadProjectAuthRows(db, [target.id]))[0] : undefined;
  return buildResourceChain(target, taskRow, projectRow);
}

/**
 * Loads the actor, containment, and explicit-grant facts needed for a pure authorization decision.
 *
 * @remarks
 * The same-organization role join makes a malformed cross-organization `actor.roleId` inert. This
 * accepts every active actor kind; callers decide separately whether an action permits a human,
 * agent, or team principal. It does not apply grant policy, visibility, or archive policy to the
 * target resource.
 *
 * @param actorId - The acting Actor id.
 * @param target - The resource being acted on.
 * @param db - The database client.
 * @returns denial state or the normalized facts for `evaluateExplicitAllow`.
 */
export async function loadExplicitAuthorizationFacts(
  actorId: string,
  target: ResourceRef,
  db: Database,
): Promise<LoadExplicitAuthorizationFactsResult> {
  const actorRow = await loadActorWithRole(db, actorId);
  const denial = actorDenial(actorRow);
  if (denial) return { kind: denial };
  if (actorRow?.actor.organizationId !== target.orgId) return { kind: 'cross_org' };

  const chain = await ancestorChain(target, db);
  const roleId = actorRow.role?.id ?? null;
  const grantRows = await loadGrantsForResources(
    db,
    target.orgId,
    subjectIdsFor(actorId, roleId),
    chain.map((resource) => resource.id),
  );
  return { kind: 'ready', facts: buildFacts(actorId, roleId, target.orgId, chain, grantRows) };
}

/**
 * Load explicit authorization facts for many targets with one principal and grant hydration.
 *
 * @param actorId - The acting Actor id shared by every decision.
 * @param targets - Resources to resolve in result order.
 * @param db - The database client.
 * @returns one denial or normalized fact set for each target.
 */
export async function loadExplicitAuthorizationFactsBatch(
  actorId: string,
  targets: readonly ResourceRef[],
  db: Database,
): Promise<LoadExplicitAuthorizationFactsResult[]> {
  if (targets.length === 0) return [];
  const actorRow = await loadActorWithRole(db, actorId);
  const denial = actorDenial(actorRow);
  if (denial || !actorRow) {
    const kind = denial ?? 'actor_not_found';
    return targets.map(() => ({ kind }));
  }

  const orgId = actorRow.actor.organizationId;
  const chains = await loadBatchResourceChains(db, targets, orgId);
  const roleId = actorRow.role?.id ?? null;
  const resourceIds = [
    ...new Set(
      chains
        .filter((_, index) => targets[index]?.orgId === orgId)
        .flatMap((chain) => chain.map((resource) => resource.id)),
    ),
  ];
  const grantRows = await loadGrantsForResources(
    db,
    orgId,
    subjectIdsFor(actorId, roleId),
    resourceIds,
  );

  return targets.map((target, index) => {
    if (target.orgId !== orgId) return { kind: 'cross_org' as const };
    const chain = chains[index] ?? [];
    const chainIds = new Set(chain.map((resource) => resource.id));
    const matchingGrants = grantRows.filter((row) => chainIds.has(row.resourceId));
    return {
      kind: 'ready' as const,
      facts: buildFacts(actorId, roleId, orgId, chain, matchingGrants),
    };
  });
}

function explicitGrantFromRow(row: typeof grant.$inferSelect): ExplicitGrant {
  return {
    organizationId: row.organizationId,
    subjectKind: row.subjectKind,
    subjectId: row.subjectId,
    resourceKind: row.resourceKind,
    resourceId: row.resourceId,
    capabilities: row.capabilities,
    effect: row.effect,
    cascades: row.cascades,
    expiresAt: row.expiresAt,
  };
}

function actorDenial(
  actorRow: ActorWithRoleRow | undefined,
): ExplicitAuthorizationFactsDenial | null {
  if (!actorRow) return 'actor_not_found';
  if (actorRow.actor.status !== 'active') return 'actor_suspended';
  if (actorRow.actor.archivedAt !== null) return 'actor_archived';
  return null;
}

function subjectIdsFor(actorId: string, roleId: string | null): string[] {
  return roleId === null ? [actorId] : [actorId, roleId];
}

function buildResourceChain(
  target: ResourceRef,
  taskRow: TaskAuthRow | undefined,
  projectRow: ProjectAuthRow | undefined,
): ResourceRef[] {
  const organizationRoot: ResourceRef = {
    kind: 'organization',
    id: target.orgId,
    orgId: target.orgId,
  };
  if (target.kind === 'organization') return [organizationRoot];

  const chain: ResourceRef[] = [target];
  if (target.kind === 'task' && taskRow) {
    chain.push({ kind: 'team', id: taskRow.teamId, orgId: target.orgId });
    if (taskRow.projectId) {
      chain.push({ kind: 'project', id: taskRow.projectId, orgId: target.orgId });
    }
    const effectiveProgramId = taskRow.programId ?? taskRow.projectProgramId;
    if (effectiveProgramId) {
      chain.push({ kind: 'program', id: effectiveProgramId, orgId: target.orgId });
    }
  } else if (target.kind === 'project' && projectRow) {
    if (projectRow.teamId) {
      chain.push({ kind: 'team', id: projectRow.teamId, orgId: target.orgId });
    }
    if (projectRow.programId) {
      chain.push({ kind: 'program', id: projectRow.programId, orgId: target.orgId });
    }
  }
  chain.push(organizationRoot);
  return chain;
}

function buildFacts(
  actorId: string,
  roleId: string | null,
  organizationId: string,
  chain: readonly ResourceRef[],
  grantRows: readonly (typeof grant.$inferSelect)[],
): ExplicitAuthorizationFacts {
  return {
    principal: { organizationId, actorId, roleId },
    resourceChain: {
      organizationId,
      resources: chain.map(({ kind, id }) => ({ kind, id })),
    },
    grants: grantRows.map(explicitGrantFromRow),
  };
}

async function loadActorWithRole(
  db: Database,
  actorId: string,
): Promise<ActorWithRoleRow | undefined> {
  const rows = await db
    .select({ actor, role })
    .from(actor)
    .leftJoin(role, and(eq(actor.roleId, role.id), eq(actor.organizationId, role.organizationId)))
    .where(eq(actor.id, actorId))
    .limit(1);
  return rows[0];
}

function loadTaskAuthRows(db: Database, taskIds: readonly string[]): Promise<TaskAuthRow[]> {
  if (taskIds.length === 0) return Promise.resolve([]);
  return db
    .select({
      id: task.id,
      teamId: task.teamId,
      projectId: task.projectId,
      programId: task.programId,
      projectProgramId: project.programId,
    })
    .from(task)
    .leftJoin(
      project,
      and(eq(project.id, task.projectId), eq(project.organizationId, task.organizationId)),
    )
    .where(inArray(task.id, [...taskIds]));
}

function loadProjectAuthRows(
  db: Database,
  projectIds: readonly string[],
): Promise<ProjectAuthRow[]> {
  if (projectIds.length === 0) return Promise.resolve([]);
  return db
    .select({ id: project.id, teamId: project.teamId, programId: project.programId })
    .from(project)
    .where(inArray(project.id, [...projectIds]));
}

async function loadBatchResourceChains(
  db: Database,
  targets: readonly ResourceRef[],
  orgId: string,
): Promise<ResourceRef[][]> {
  const localTargets = targets.filter((target) => target.orgId === orgId);
  const taskIds = localTargets
    .filter((target) => target.kind === 'task')
    .map((target) => target.id);
  const projectIds = localTargets
    .filter((target) => target.kind === 'project')
    .map((target) => target.id);
  const [taskRows, projectRows] = await Promise.all([
    loadTaskAuthRows(db, taskIds),
    loadProjectAuthRows(db, projectIds),
  ]);
  const tasksById = new Map(taskRows.map((row) => [row.id, row]));
  const projectsById = new Map(projectRows.map((row) => [row.id, row]));
  return targets.map((target) =>
    buildResourceChain(target, tasksById.get(target.id), projectsById.get(target.id)),
  );
}

function loadGrantsForResources(
  db: Database,
  organizationId: string,
  subjectIds: readonly string[],
  resourceIds: readonly string[],
): Promise<(typeof grant.$inferSelect)[]> {
  if (resourceIds.length === 0) return Promise.resolve([]);
  return db
    .select()
    .from(grant)
    .where(
      and(
        eq(grant.organizationId, organizationId),
        inArray(grant.subjectId, [...subjectIds]),
        inArray(grant.resourceId, [...resourceIds]),
      ),
    );
}
