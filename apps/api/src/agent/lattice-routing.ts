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
 * A machine with a slot left over takes work no one labeled for it: the task `next_work` would hand
 * this person's agents next. The owner can turn that off (`lattice_connection.ready_work`). A
 * machine whose last three runs all failed rests for an hour, and a connection that needs its owner
 * to sign in again gets nothing until they do.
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
} from '@docket/db';
import { canActor } from '@docket/authz';
import {
  and,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  not,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

import { activeCallerActors } from '../routes/hub-helpers';
import { buildTaskViewFilter } from '../routes/task-helpers';
import { candidateTasks, isFree, workOrder, type TaskRow } from '../services/work-queue-candidates';
import { mayPickUp, pickupRule } from '../services/work-queue-pickup';
import { createAthenaAssignment } from './assignments';
import type { LatticeDelegationDependencies } from './lattice-delegations/types';
import { latticeDelegationDependencies } from './lattice-delegation-runtime';

/** The label that sends a task to its owner's Lattice machine. */
export const LATTICE_LABEL = 'lattice';
/** Delegations one machine runs at once unless configured otherwise. */
export const LATTICE_MACHINE_CONCURRENCY = 1;
/** How many runs in a row have to fail before a machine rests. */
const FAILURES_BEFORE_REST = 3;
/** How long a machine rests after its latest run failed. */
const REST_MS = 60 * 60 * 1000;
/** Delegation states that occupy a machine slot. */
const BUSY_STATUSES = ['prepared', 'submitted'] as const;

/** One machine's routing result. */
export interface LatticeRoutingMachine {
  readonly connectionId: string;
  readonly deviceName: string | null;
  /** Delegations running on the machine after this pass. */
  readonly running: number;
  /** Labeled tasks still waiting for a free slot. */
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

/** What routing needs to know about a task. */
type RoutableTask = Pick<TaskRow, 'id' | 'organizationId' | 'title'>;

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
 * When a machine whose latest runs all failed takes work again, or `null` when it may now.
 *
 * @remarks
 * A machine that is asleep, or has lost its model, fails every task it is sent. The pause keeps it
 * from working through the whole queue that way. It ends by itself, and one more failure starts
 * another.
 */
export async function latticeRestsUntil(connectionId: string, now: Date): Promise<Date | null> {
  const latest = await db
    .select({ status: agentDelegation.status, settledAt: agentDelegation.settledAt })
    .from(agentDelegation)
    .where(
      and(
        eq(agentDelegation.connectionId, connectionId),
        notInArray(agentDelegation.status, [...BUSY_STATUSES, 'canceled']),
      ),
    )
    .orderBy(desc(agentDelegation.createdAt))
    .limit(FAILURES_BEFORE_REST);
  const failedAt = latest[0]?.settledAt;
  if (!failedAt || latest.length < FAILURES_BEFORE_REST) return null;
  if (latest.some((run) => run.status !== 'failed')) return null;
  const until = new Date(failedAt.getTime() + REST_MS);
  return until > now ? until : null;
}

/** The owner already has an assignment on the task, whatever became of it. */
function routedFor(ownerUserId: string): SQL {
  return exists(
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
}

/**
 * Free tasks labeled `lattice` that belong to the owner and have not been routed.
 *
 * @param ownerUserId - The connection's owner.
 * @returns the tasks, best first: priority, due date, then age.
 */
export async function eligibleLatticeTasks(ownerUserId: string): Promise<RoutableTask[]> {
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
  return db
    .select({ id: task.id, organizationId: task.organizationId, title: task.title })
    .from(task)
    .where(
      and(
        isFree(),
        or(inArray(task.assigneeId, ownerActors), inArray(task.createdBy, ownerActors)),
        labeled,
        not(routedFor(ownerUserId)),
      ),
    )
    .orderBy(...workOrder());
}

/**
 * The next task `next_work` would hand this person's agents, in any of their workspaces.
 *
 * @remarks
 * Each workspace's own pickup rule decides what is offered. Workspaces are asked one after another
 * rather than merged, because priorities in different workspaces are not comparable.
 */
async function nextReadyTask(
  ownerUserId: string,
  skip: ReadonlySet<string>,
): Promise<RoutableTask | null> {
  for (const { id: actorId, organizationId } of await activeCallerActors(ownerUserId)) {
    const rule = await pickupRule(organizationId);
    const candidates = await candidateTasks({
      organizationId,
      capabilities: [LATTICE_LABEL],
      eligible: and(mayPickUp(rule, actorId), not(routedFor(ownerUserId))),
    });
    const canView = await buildTaskViewFilter(organizationId, actorId);
    for (const row of candidates) {
      if (skip.has(row.id) || !canView(row)) continue;
      const resource = { kind: 'task', id: row.id, orgId: organizationId } as const;
      if ((await canActor(actorId, 'contribute', resource, db)).allow) return row;
    }
  }
  return null;
}

/** The objective a routed assignment hands Athena on the Lattice machine. */
function objectiveFor(title: string): string {
  return `Do this task and report what you did, with anything that needs my decision: ${title}`;
}

/** Start one task on the owner's machine; `false` when the owner can no longer reach it. */
async function startOnMachine(
  ownerUserId: string,
  candidate: RoutableTask,
  deps: LatticeDelegationDependencies,
): Promise<boolean> {
  try {
    await createAthenaAssignment(
      {
        ownerUserId,
        organizationId: candidate.organizationId,
        entityType: 'task',
        entityId: candidate.id,
        objective: objectiveFor(candidate.title),
      },
      deps,
    );
    return true;
  } catch (err) {
    // One task the owner can no longer reach must not stop the rest of the machine's queue.
    console.error(`lattice routing skipped task ${candidate.id}:`, err);
    return false;
  }
}

/** Fill one machine's free slots: labeled tasks first, then work any agent could take. */
async function routeMachine(
  connection: ConnectionRow,
  concurrency: number,
  deps: LatticeDelegationDependencies,
): Promise<{ routed: number; machine: LatticeRoutingMachine }> {
  const { id: connectionId, deviceName, ownerUserId, readyWork } = connection;
  const waiting = await eligibleLatticeTasks(ownerUserId);
  const restsUntil = await latticeRestsUntil(connectionId, new Date());
  let running = await runningDelegations(connectionId);
  let routed = 0;
  let labeled = 0;
  const tried = new Set<string>();
  while (restsUntil === null && running < concurrency) {
    const next =
      waiting.find((row) => !tried.has(row.id)) ??
      (readyWork ? await nextReadyTask(ownerUserId, tried) : null);
    if (!next) break;
    tried.add(next.id);
    if (!(await startOnMachine(ownerUserId, next, deps))) continue;
    routed += 1;
    if (waiting.includes(next)) labeled += 1;
    running = await runningDelegations(connectionId);
  }
  return {
    routed,
    machine: { connectionId, deviceName, running, queued: waiting.length - labeled },
  };
}

/**
 * Give every enabled Lattice machine work for its free slots.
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
    .where(
      and(
        eq(latticeConnection.enabled, true),
        // A connection waiting for its owner to sign in again would only fail each task it is given.
        eq(latticeConnection.status, 'connected'),
        isNotNull(latticeConnection.deviceId),
      ),
    );
  let routed = 0;
  const machines: LatticeRoutingMachine[] = [];
  for (const connection of connections) {
    const result = await routeMachine(connection, concurrency, deps);
    routed += result.routed;
    machines.push(result.machine);
  }
  return { routed, machines };
}
