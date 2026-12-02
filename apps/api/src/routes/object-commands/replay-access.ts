/**
 * Replay capability planning, target reference assertions, and `/replay-access` preflight.
 */
import { canActorBatch, CAPABILITY_RANK, type Capability, type ResourceKind } from '@docket/authz';
import { db, program, task, team } from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';
import type { z } from 'zod';

import type {
  ObjectCommandReceipt,
  ObjectCommandReplayAccessResult,
  ObjectCommandValue,
} from '../../contracts/object-command';
import { NotFoundError } from '../../error';
import { assertCycle } from '../../services/task-cycle-assignment';

import {
  assertActiveHumanProjectLead,
  assertActiveProject,
  assertActiveTaskAssignee,
  assertMilestoneForProject,
  assertReference,
} from './references';
import { assertReceiptMatchesDurableChange, validateReplayReceipt } from './receipt';
import {
  assertResourceCapability,
  type CommandEntry,
  type Dbh,
  type ObjectKind,
  type ReplayDirection,
} from './shared';

/** Target capability requirement derived from a replay receipt. */
export interface ReplayRequirement {
  readonly kind: ResourceKind;
  readonly id: string;
  readonly capability: Capability;
}

/** Batch capability decision returned by `@docket/authz`. */
export type ReplayAccessDecision = Awaited<ReturnType<typeof canActorBatch>>[number];

/** Input for resolving replay capability decisions across targets. */
export interface ReplayCapabilityLookupInput {
  readonly database: Dbh;
  readonly orgId: string;
  readonly actorId: string;
  readonly requiredByTarget: ReadonlyMap<string, ReplayRequirement>;
}

/** Input for asserting that a replay target property value refers to a valid object. */
export interface ReplayObjectTargetInput {
  readonly database: Dbh;
  readonly orgId: string;
  readonly actorId: string;
  readonly kind: ObjectKind;
  readonly property: string;
  readonly target: ObjectCommandValue;
  readonly row: Record<string, unknown>;
}

/** Build a stable map key for a resource capability requirement. */
export function replayRequirementKey(kind: ResourceKind, id: string): string {
  return `${kind}:${id}`;
}

/** Determine the container/parent requirement imposed by replaying `property` to `target`. */
export function replayReferenceRequirement(
  objectKind: ObjectKind,
  property: string,
  target: ObjectCommandValue,
): ReplayRequirement | null {
  if (target === null) return null;
  const id = String(target);
  if (objectKind === 'task') {
    if (property === 'projectId') return { kind: 'project', id, capability: 'contribute' };
    if (property === 'programId') return { kind: 'program', id, capability: 'contribute' };
    if (property === 'parentTaskId') return { kind: 'task', id, capability: 'contribute' };
    return null;
  }
  if (property === 'teamId') return { kind: 'team', id, capability: 'contribute' };
  if (property === 'programId') return { kind: 'program', id, capability: 'contribute' };
  return null;
}

function entryBaseCapability(objectKind: ObjectKind, entry: CommandEntry): Capability {
  if (entry.kind !== 'object') return 'contribute';
  if (objectKind === 'project' && entry.property === 'archivedAt') return 'manage';
  if (entry.property === 'assigneeId' || entry.property === 'leadId') return 'assign';
  return 'contribute';
}

/** Compute the strongest capability required on each resource touched by replaying `receipt`. */
export function replayRequirements(
  receipt: ObjectCommandReceipt,
  direction: ReplayDirection,
): ReadonlyMap<string, ReplayRequirement> {
  const requiredByTarget = new Map<string, ReplayRequirement>();
  const addRequirement = (requirement: ReplayRequirement): void => {
    const key = replayRequirementKey(requirement.kind, requirement.id);
    const current = requiredByTarget.get(key);
    if (
      current === undefined ||
      CAPABILITY_RANK[requirement.capability] > CAPABILITY_RANK[current.capability]
    ) {
      requiredByTarget.set(key, requirement);
    }
  };
  for (const entry of receipt.entries) {
    addRequirement({
      kind: receipt.objectKind,
      id: entry.objectId,
      capability: entryBaseCapability(receipt.objectKind, entry),
    });
    if (entry.kind === 'relation' && entry.relation === 'dependency') {
      addRequirement({ kind: receipt.objectKind, id: entry.relatedId, capability: 'contribute' });
    }
    if (entry.kind === 'object') {
      const target = direction === 'undo' ? entry.before : entry.after;
      const reference = replayReferenceRequirement(receipt.objectKind, entry.property, target);
      if (reference !== null) addRequirement(reference);
    }
  }
  return requiredByTarget;
}

/** Evaluate actor capabilities across all targets in `requiredByTarget`, grouped by rank. */
export async function replayCapabilityByTarget(
  input: ReplayCapabilityLookupInput,
): Promise<ReadonlyMap<string, ReplayAccessDecision>> {
  const { database, orgId, actorId, requiredByTarget } = input;
  const capabilityByTarget = new Map<string, ReplayAccessDecision>();
  for (const required of ['contribute', 'assign', 'manage'] as const) {
    const targets = [...requiredByTarget.values()].filter(
      ({ capability }) => capability === required,
    );
    if (targets.length === 0) continue;
    const decisions = await canActorBatch(
      actorId,
      required,
      targets.map(({ kind, id }) => ({ kind, id, orgId })),
      database,
    );
    targets.forEach(({ kind, id }, index) => {
      const decision = decisions[index];
      if (decision) capabilityByTarget.set(replayRequirementKey(kind, id), decision);
    });
  }
  return capabilityByTarget;
}

async function assertReplayTaskTarget(input: ReplayObjectTargetInput): Promise<void> {
  const { database, orgId, property, target, row } = input;
  if (property === 'assigneeId') await assertActiveTaskAssignee(database, orgId, String(target));
  if (property === 'projectId') await assertActiveProject(database, orgId, String(target));
  if (property === 'programId') {
    await assertReference({
      database,
      table: program,
      orgId,
      id: String(target),
      message: 'Program not found',
    });
  }
  if (property === 'cycleId') {
    await assertCycle(database, orgId, String(target), [{ teamId: String(row['teamId']) }]);
  }
  if (property === 'milestoneId') {
    await assertMilestoneForProject({
      database,
      orgId,
      milestoneId: String(target),
      projectId: String(row['projectId']),
    });
  }
  if (property === 'parentTaskId') {
    const rows = await database
      .select({ id: task.id })
      .from(task)
      .where(
        and(eq(task.id, String(target)), eq(task.organizationId, orgId), isNull(task.archivedAt)),
      )
      .limit(1);
    if (!rows[0]) throw new NotFoundError('Task not found');
  }
}

async function assertReplayProjectTarget(input: ReplayObjectTargetInput): Promise<void> {
  const { database, orgId, property, target } = input;
  if (property === 'leadId') await assertActiveHumanProjectLead(database, orgId, String(target));
  if (property === 'teamId') {
    await assertReference({
      database,
      table: team,
      orgId,
      id: String(target),
      message: 'Team not found',
    });
  }
  if (property === 'programId') {
    await assertReference({
      database,
      table: program,
      orgId,
      id: String(target),
      message: 'Program not found',
    });
  }
}

/** Validate that a non-null target property value on replay refers to an accessible active object. */
export async function assertReplayObjectTarget(input: ReplayObjectTargetInput): Promise<void> {
  const { database, orgId, actorId, kind, property, target } = input;
  if (target === null) return;
  if (kind === 'task') {
    await assertReplayTaskTarget(input);
  } else {
    await assertReplayProjectTarget(input);
  }
  const requirement = replayReferenceRequirement(kind, property, target);
  if (requirement !== null) {
    await assertResourceCapability({
      database,
      orgId,
      actorId,
      kind: requirement.kind,
      id: requirement.id,
      required: requirement.capability,
    });
  }
}

/** Check whether `actorId` currently holds sufficient permissions to replay `receipt`. */
export async function checkReplayAccess(
  orgId: string,
  actorId: string,
  direction: ReplayDirection,
  receipt: ObjectCommandReceipt,
): Promise<z.input<typeof ObjectCommandReplayAccessResult>> {
  validateReplayReceipt(receipt);
  await assertReceiptMatchesDurableChange(db, orgId, actorId, receipt);
  const requiredByTarget = replayRequirements(receipt, direction);
  const capabilityByTarget = await replayCapabilityByTarget({
    database: db,
    orgId,
    actorId,
    requiredByTarget,
  });
  const deniedIds = [
    ...new Set(
      [...requiredByTarget.values()]
        .filter(({ kind, id }) => !capabilityByTarget.get(replayRequirementKey(kind, id))?.allow)
        .map(({ id }) => id),
    ),
  ];
  return { allowed: deniedIds.length === 0, deniedIds };
}
