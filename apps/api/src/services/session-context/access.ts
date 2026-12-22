/**
 * `@docket/api` — who may read, add to and save the context of a piece of agent work.
 *
 * @remarks
 * Context follows the work it is on. Athena's sessions belong to one person, so only that person
 * and her run see theirs. A registered agent's session and a claimed task are shared work: anyone
 * who can see the task reads its context, and anyone who can contribute to it adds more. Work the
 * caller cannot see is reported as not found.
 */
import { actor, agent, agentSession, db, workClaim } from '@docket/db';
import { canActor } from '@docket/authz';
import type { SessionContextTarget } from '@docket/athena/session-context-contract';
import { and, eq, isNull } from 'drizzle-orm';

import { NotFoundError } from '../../error';
import { buildTaskViewFilter, loadTask } from '../../routes/task-helpers';
import { CLAIM_IDLE_MS } from '../work-queue';

/** Who is asking: a signed-in person, or a registered agent acting as itself. */
export type ContextCaller =
  | { readonly kind: 'user'; readonly userId: string }
  | { readonly kind: 'agent'; readonly actorId: string; readonly orgId: string };

/** A piece of work, before asking whether anyone may see it. */
interface ContextWork {
  readonly target: SessionContextTarget;
  readonly organizationId: string | null;
  readonly taskId: string | null;
  /** The person Athena is working for; null for shared work. */
  readonly ownerUserId: string | null;
  /** The agent actor doing shared work. */
  readonly workerActorId: string | null;
  readonly live: boolean;
}

/** A piece of work the caller can see, and what they may do with its context. */
export interface ContextAccess extends ContextWork {
  /** The caller's actor in the work's workspace, when it is in one. */
  readonly actorId: string | null;
  readonly canAdd: boolean;
  readonly canSave: boolean;
}

/** Session states after which nothing more will read the context. */
export const SETTLED_SESSION_STATUSES = ['completed', 'failed', 'canceled'] as const;

async function sessionWork(target: SessionContextTarget): Promise<ContextWork | null> {
  const [row] = await db
    .select({
      kind: agentSession.kind,
      status: agentSession.status,
      executorKind: agentSession.executorKind,
      ownerUserId: agentSession.ownerUserId,
      organizationId: agentSession.organizationId,
      contextOrganizationId: agentSession.contextOrganizationId,
      taskId: agentSession.taskId,
      workerActorId: agent.actorId,
    })
    .from(agentSession)
    .leftJoin(agent, eq(agent.id, agentSession.agentId))
    .where(eq(agentSession.id, target.id))
    .limit(1);
  // The ongoing conversation with Athena never ends, so context on it would never be deleted.
  if (!row || row.kind === 'chat') return null;
  return {
    target,
    organizationId: row.organizationId ?? row.contextOrganizationId,
    taskId: row.taskId,
    ownerUserId: row.executorKind === 'athena' ? row.ownerUserId : null,
    workerActorId: row.workerActorId,
    live: !SETTLED_SESSION_STATUSES.some((status) => status === row.status),
  };
}

async function claimWork(target: SessionContextTarget, now: Date): Promise<ContextWork | null> {
  const [row] = await db.select().from(workClaim).where(eq(workClaim.id, target.id)).limit(1);
  if (!row) return null;
  return {
    target,
    organizationId: row.organizationId,
    taskId: row.taskId,
    ownerUserId: null,
    workerActorId: row.claimantActorId,
    live: row.releasedAt === null && row.lastActivityAt.getTime() >= now.getTime() - CLAIM_IDLE_MS,
  };
}

/** The caller's actor in one workspace, or null when they are not a member. */
async function callerActorId(caller: ContextCaller, orgId: string): Promise<string | null> {
  if (caller.kind === 'agent') return caller.orgId === orgId ? caller.actorId : null;
  const [row] = await db
    .select({ id: actor.id })
    .from(actor)
    .where(
      and(
        eq(actor.organizationId, orgId),
        eq(actor.userId, caller.userId),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

/** Whether an actor can see the work's task, or its workspace when it has no task. */
async function canSeeWork(work: ContextWork, orgId: string, actorId: string): Promise<boolean> {
  if (work.taskId !== null) {
    const canView = await buildTaskViewFilter(orgId, actorId);
    return canView(await loadTask(orgId, work.taskId));
  }
  const view = await canActor(actorId, 'view', { kind: 'organization', id: orgId, orgId }, db);
  return view.allow;
}

/** Whether an actor can change the work's task, or contribute to its workspace. */
async function canContribute(work: ContextWork, orgId: string, actorId: string): Promise<boolean> {
  const ref =
    work.taskId === null
      ? { kind: 'organization' as const, id: orgId, orgId }
      : { kind: 'task' as const, id: work.taskId, orgId };
  return (await canActor(actorId, 'contribute', ref, db)).allow;
}

/** Athena's work, which only the person she works for can see. */
async function privateAccess(caller: ContextCaller, work: ContextWork): Promise<ContextAccess> {
  if (caller.kind !== 'user' || caller.userId !== work.ownerUserId) {
    throw new NotFoundError('Work not found');
  }
  const orgId = work.organizationId;
  const actorId = orgId === null ? null : await callerActorId(caller, orgId);
  const canSave =
    orgId !== null &&
    actorId !== null &&
    work.taskId !== null &&
    (await canContribute(work, orgId, actorId));
  return { ...work, actorId, canAdd: work.live, canSave };
}

/** Work on a shared task, or by a registered agent in a workspace. */
async function sharedAccess(caller: ContextCaller, work: ContextWork): Promise<ContextAccess> {
  const orgId = work.organizationId;
  const actorId = orgId === null ? null : await callerActorId(caller, orgId);
  if (orgId === null || actorId === null || !(await canSeeWork(work, orgId, actorId))) {
    throw new NotFoundError('Work not found');
  }
  const contributes = await canContribute(work, orgId, actorId);
  return {
    ...work,
    actorId,
    canAdd: work.live && (contributes || actorId === work.workerActorId),
    canSave: contributes && work.taskId !== null,
  };
}

/**
 * Load a piece of work and what the caller may do with its context.
 *
 * @param caller - The person or registered agent asking.
 * @param target - The agent session or work claim.
 * @param now - The current instant, which decides whether an idle claim has lapsed.
 * @throws {NotFoundError} When the work does not exist, never ends, or is hidden from the caller.
 */
export async function contextAccess(
  caller: ContextCaller,
  target: SessionContextTarget,
  now: Date = new Date(),
): Promise<ContextAccess> {
  const work = target.kind === 'session' ? await sessionWork(target) : await claimWork(target, now);
  if (!work) throw new NotFoundError('Work not found');
  return work.ownerUserId === null ? sharedAccess(caller, work) : privateAccess(caller, work);
}
