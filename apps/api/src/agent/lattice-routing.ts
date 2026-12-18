/**
 * Automatic routing of work to a person's paired Lattice machine.
 *
 * @remarks
 * A task labeled `lattice` that is assigned to or created by a person with an enabled Lattice
 * connection becomes a personal Athena assignment for that person. Because the connection is
 * enabled, the assignment's run prepares a Lattice delegation and its result comes back as a
 * proposal in Needs you, exactly as a hand-made assignment does. Routing runs on the five-minute
 * Athena trigger tick, so it inherits that floor.
 *
 * Each machine takes at most {@link LATTICE_MACHINE_CONCURRENCY} delegations at once; the rest
 * wait and are reported as queue depth. A task is routed at most once per owner: an existing
 * assignment on it, in any status, means a person already decided what happens to it.
 */
import {
  agentDelegation,
  athenaAssignment,
  actor,
  db,
  label,
  latticeConnection,
  task,
  taskLabel,
  workClaim,
} from '@docket/db';
import { and, asc, eq, exists, inArray, isNotNull, isNull, not, or, sql } from 'drizzle-orm';

import { createAthenaAssignment } from './assignments';
import type { LatticeDelegationDependencies } from './lattice-delegations/types';
import { latticeDelegationDependencies } from './lattice-delegation-runtime';

/** The label that sends a task to its owner's Lattice machine. */
export const LATTICE_LABEL = 'lattice';
/** Delegations one machine runs at once unless configured otherwise. */
export const LATTICE_MACHINE_CONCURRENCY = 1;
/** Delegation states that occupy a machine slot. */
const BUSY_STATUSES = ['prepared', 'submitted'] as const;

/** One machine's routing result. */
export interface LatticeRoutingMachine {
  readonly connectionId: string;
  readonly deviceName: string | null;
  /** Delegations running on the machine after this pass. */
  readonly running: number;
  /** Eligible tasks still waiting for a free slot. */
  readonly queued: number;
}

/** What one routing pass did. */
export interface LatticeRoutingResult {
  readonly routed: number;
  readonly machines: readonly LatticeRoutingMachine[];
}

/** Options for {@link routeLatticeWork}. */
export interface LatticeRoutingOptions {
  readonly concurrency?: number;
  readonly deps?: LatticeDelegationDependencies;
}

type ConnectionRow = typeof latticeConnection.$inferSelect;

/** How many delegations a connection is running now. */
export async function runningDelegations(connectionId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(agentDelegation)
    .where(
      and(
        eq(agentDelegation.connectionId, connectionId),
        inArray(agentDelegation.status, [...BUSY_STATUSES]),
      ),
    );
  return row?.count ?? 0;
}

/**
 * Open tasks labeled `lattice` that belong to the owner and have not been routed or claimed.
 *
 * @param ownerUserId - The connection's owner.
 * @returns the tasks, best first: priority, due date, then age.
 */
export async function eligibleLatticeTasks(ownerUserId: string) {
  const ownerActors = db
    .select({ id: actor.id })
    .from(actor)
    .where(and(eq(actor.userId, ownerUserId), eq(actor.kind, 'human')));
  const labeled = exists(
    db
      .select({ one: sql`1` })
      .from(taskLabel)
      .innerJoin(label, eq(label.id, taskLabel.labelId))
      .where(and(eq(taskLabel.taskId, task.id), sql`lower(${label.name}) = ${LATTICE_LABEL}`)),
  );
  const assigned = exists(
    db
      .select({ one: sql`1` })
      .from(athenaAssignment)
      .where(
        and(
          eq(athenaAssignment.ownerUserId, ownerUserId),
          eq(athenaAssignment.entityType, 'task'),
          eq(athenaAssignment.entityId, task.id),
        ),
      ),
  );
  const claimed = exists(
    db
      .select({ one: sql`1` })
      .from(workClaim)
      .where(and(eq(workClaim.taskId, task.id), isNull(workClaim.releasedAt))),
  );
  return db
    .select({ id: task.id, organizationId: task.organizationId, title: task.title })
    .from(task)
    .where(
      and(
        isNull(task.archivedAt),
        isNull(task.completedAt),
        isNull(task.canceledAt),
        or(inArray(task.assigneeId, ownerActors), inArray(task.createdBy, ownerActors)),
        labeled,
        not(assigned),
        not(claimed),
      ),
    )
    .orderBy(
      sql`case ${task.priority} when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end`,
      sql`${task.dueDate} asc nulls last`,
      asc(task.createdAt),
    );
}

/** The objective a routed assignment hands Athena on the Lattice machine. */
function objectiveFor(title: string): string {
  return `Do this task and report what you did, with anything that needs my decision: ${title}`;
}

/** Route one machine's waiting tasks into its free slots. */
async function routeMachine(
  connection: ConnectionRow,
  concurrency: number,
  deps: LatticeDelegationDependencies,
): Promise<{ routed: number; machine: LatticeRoutingMachine }> {
  const waiting = await eligibleLatticeTasks(connection.ownerUserId);
  let running = await runningDelegations(connection.id);
  let routed = 0;
  for (const candidate of waiting) {
    if (running >= concurrency) break;
    try {
      await createAthenaAssignment(
        {
          ownerUserId: connection.ownerUserId,
          organizationId: candidate.organizationId,
          entityType: 'task',
          entityId: candidate.id,
          objective: objectiveFor(candidate.title),
        },
        deps,
      );
      routed += 1;
      running = await runningDelegations(connection.id);
    } catch (err) {
      // One task the owner can no longer reach must not stop the rest of the machine's queue.
      console.error(`lattice routing skipped task ${candidate.id}:`, err);
    }
  }
  return {
    routed,
    machine: {
      connectionId: connection.id,
      deviceName: connection.deviceName,
      running,
      queued: waiting.length - routed,
    },
  };
}

/**
 * Route every enabled Lattice machine's labeled tasks into its free slots.
 *
 * @param options - Concurrency per machine and the relay boundary (tests pass fakes).
 * @returns how many tasks were routed, and each machine's running and queued counts.
 */
export async function routeLatticeWork(
  options: LatticeRoutingOptions = {},
): Promise<LatticeRoutingResult> {
  const concurrency = options.concurrency ?? LATTICE_MACHINE_CONCURRENCY;
  const deps = options.deps ?? latticeDelegationDependencies;
  const connections = await db
    .select()
    .from(latticeConnection)
    .where(and(eq(latticeConnection.enabled, true), isNotNull(latticeConnection.deviceId)));
  let routed = 0;
  const machines: LatticeRoutingMachine[] = [];
  for (const connection of connections) {
    const result = await routeMachine(connection, concurrency, deps);
    routed += result.routed;
    machines.push(result.machine);
  }
  return { routed, machines };
}
