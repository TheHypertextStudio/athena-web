/**
 * Per-object replay preflight checks verifying capabilities, current state matches,
 * status tuple integrity, date/cycle invariants, and label exclusivity before writing.
 */
import type {
  ObjectCommandReceipt,
  ObjectCommandRelationReceiptEntry,
  ObjectCommandValue,
} from '../../contracts/object-command';
import { CapabilityError, NotFoundError } from '../../error';
import { applyExclusivity } from '../../lib/labels';
import { assertPlanningDateRange } from '../../lib/planning-timeframe';
import { resolveContainerStatus, resolveTaskStatus } from '../../lib/work-status';
import { receiptId, type Tx } from '../../services/object-command-targets';

import { taskParentWouldCycle } from './persistence';
import { validateReceiptEntryShape } from './receipt';
import { assertMilestoneForProject } from './references';
import {
  assertReplayObjectTarget,
  replayRequirementKey,
  type ReplayAccessDecision,
} from './replay-access';
import { replayRelationKey, type ReplayRelationFacts } from './replay-relation-facts';
import {
  normalize,
  normalizeProperty,
  ownedValidation,
  replayTarget,
  type CommandEntry,
  type ReplayDirection,
} from './shared';

/** Shared status resolution caches reused across objects in one replay transaction. */
export interface ReplayStatusCaches {
  readonly taskStatusCache: Map<string, Awaited<ReturnType<typeof resolveTaskStatus>>>;
  readonly projectStatusCache: Map<string, Awaited<ReturnType<typeof resolveContainerStatus>>>;
}

/** Input for preflighting all targeted objects in a replay transaction. */
export interface ReplayPreflightInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly actorId: string;
  readonly receipt: ObjectCommandReceipt;
  readonly direction: ReplayDirection;
  readonly entriesByObject: ReadonlyMap<string, readonly CommandEntry[]>;
  readonly lockedById: ReadonlyMap<string, Record<string, unknown>>;
  readonly capabilityByTarget: ReadonlyMap<string, ReplayAccessDecision>;
  readonly relationFacts: ReplayRelationFacts;
  readonly conflicting: Set<string>;
  readonly denied: Set<string>;
}

interface ObjectPreflightContext {
  readonly tx: Tx;
  readonly orgId: string;
  readonly actorId: string;
  readonly receipt: ObjectCommandReceipt;
  readonly direction: ReplayDirection;
  readonly objectId: string;
  readonly entries: readonly CommandEntry[];
  readonly row: Record<string, unknown>;
  readonly nextRow: Record<string, unknown>;
  readonly lockedById: ReadonlyMap<string, Record<string, unknown>>;
  readonly capabilityByTarget: ReadonlyMap<string, ReplayAccessDecision>;
  readonly relationFacts: ReplayRelationFacts;
  readonly caches: ReplayStatusCaches;
  readonly conflicting: Set<string>;
  readonly denied: Set<string>;
}

function targetForProperty(
  entries: readonly CommandEntry[],
  direction: ReplayDirection,
  property: string,
): ObjectCommandValue | undefined {
  const entry = entries.find(
    (candidate) => candidate.kind === 'object' && candidate.property === property,
  );
  return entry?.kind === 'object' ? replayTarget(entry, direction) : undefined;
}

function hasPropertyEntry(entries: readonly CommandEntry[], property: string): boolean {
  return entries.some((entry) => entry.kind === 'object' && entry.property === property);
}

type ObjectReceiptEntry = Extract<CommandEntry, { kind: 'object' }>;

async function verifyObjectEntry(
  ctx: ObjectPreflightContext,
  entry: ObjectReceiptEntry,
): Promise<boolean> {
  const { tx, orgId, actorId, receipt, direction, objectId, row, nextRow, conflicting, denied } =
    ctx;
  const expected = direction === 'undo' ? entry.after : entry.before;
  const target = direction === 'undo' ? entry.before : entry.after;
  if (normalizeProperty(entry.property, row[entry.property]) !== expected) {
    conflicting.add(objectId);
    return false;
  }
  try {
    await assertReplayObjectTarget({
      database: tx,
      orgId,
      actorId,
      kind: receipt.objectKind,
      property: entry.property,
      target,
      row: nextRow,
    });
    return true;
  } catch (error) {
    if (error instanceof CapabilityError || error instanceof NotFoundError) {
      denied.add(objectId);
      return false;
    }
    throw error;
  }
}

function verifyRelationEntry(
  ctx: ObjectPreflightContext,
  entry: ObjectCommandRelationReceiptEntry,
): boolean {
  const {
    receipt,
    direction,
    objectId,
    lockedById,
    capabilityByTarget,
    relationFacts,
    conflicting,
    denied,
  } = ctx;
  const expected = direction === 'undo' ? entry.after : entry.before;
  if (entry.relation === 'dependency') {
    const related = lockedById.get(entry.relatedId);
    if (
      related?.['archivedAt'] !== null ||
      !capabilityByTarget.get(replayRequirementKey(receipt.objectKind, entry.relatedId))?.allow
    ) {
      denied.add(objectId);
      return false;
    }
  } else if (!relationFacts.targetIds.has(`${entry.relation}:${entry.relatedId}`)) {
    denied.add(objectId);
    return false;
  }
  if (relationFacts.existing.has(replayRelationKey(entry)) !== expected) {
    conflicting.add(objectId);
    return false;
  }
  return true;
}

async function verifyReplayEntries(ctx: ObjectPreflightContext): Promise<boolean> {
  for (const entry of ctx.entries) {
    validateReceiptEntryShape(ctx.receipt, entry);
    const ok =
      entry.kind === 'object'
        ? await verifyObjectEntry(ctx, entry)
        : verifyRelationEntry(ctx, entry);
    if (!ok) return false;
  }
  return true;
}

async function verifyTaskStatusTransition(ctx: ObjectPreflightContext): Promise<void> {
  const { tx, orgId, direction, entries, row, caches } = ctx;
  const taskStateTarget = targetForProperty(entries, direction, 'state');
  if (taskStateTarget === undefined) return;
  const cacheKey = `${String(row['teamId'])}:${String(taskStateTarget)}`;
  let status = caches.taskStatusCache.get(cacheKey);
  if (!status) {
    status = await resolveTaskStatus(
      orgId,
      String(row['teamId']),
      String(taskStateTarget),
      'state',
      tx,
    );
    caches.taskStatusCache.set(cacheKey, status);
  }
  const completedNullMismatch =
    (targetForProperty(entries, direction, 'completedAt') === null) !==
    (status.completedAt === null);
  const canceledNullMismatch =
    (targetForProperty(entries, direction, 'canceledAt') === null) !== (status.canceledAt === null);
  if (
    taskStateTarget !== status.state ||
    targetForProperty(entries, direction, 'statusId') !== status.statusId ||
    completedNullMismatch ||
    canceledNullMismatch
  ) {
    throw ownedValidation('Receipt contains an invalid Task status transition');
  }
}

async function verifyProjectStatusTransition(ctx: ObjectPreflightContext): Promise<void> {
  const { tx, orgId, direction, entries, caches } = ctx;
  const projectStatusTarget = targetForProperty(entries, direction, 'status');
  if (projectStatusTarget === undefined) return;
  const cacheKey = String(projectStatusTarget);
  let status = caches.projectStatusCache.get(cacheKey);
  if (!status) {
    status = await resolveContainerStatus(orgId, 'project', cacheKey, 'status', tx);
    caches.projectStatusCache.set(cacheKey, status);
  }
  if (
    projectStatusTarget !== status.status ||
    targetForProperty(entries, direction, 'statusId') !== status.statusId
  ) {
    throw ownedValidation('Receipt contains an invalid Project status transition');
  }
}

async function verifyTaskReplayInvariants(ctx: ObjectPreflightContext): Promise<boolean> {
  const { tx, orgId, direction, objectId, entries, row, nextRow, conflicting } = ctx;
  await assertMilestoneForProject({
    database: tx,
    orgId,
    milestoneId: receiptId(nextRow['milestoneId'], 'milestone reference'),
    projectId: receiptId(nextRow['projectId'], 'Project reference'),
  });
  const nextStart = hasPropertyEntry(entries, 'startDate')
    ? targetForProperty(entries, direction, 'startDate')
    : normalizeProperty('startDate', row['startDate']);
  const nextDue = hasPropertyEntry(entries, 'dueDate')
    ? targetForProperty(entries, direction, 'dueDate')
    : normalizeProperty('dueDate', row['dueDate']);
  if (typeof nextStart === 'string' && typeof nextDue === 'string' && nextDue < nextStart) {
    conflicting.add(objectId);
    return false;
  }
  const parent = targetForProperty(entries, direction, 'parentTaskId');
  if (typeof parent !== 'string') return true;
  if (parent === objectId) throw ownedValidation('A task cannot be its own parent');
  if (await taskParentWouldCycle(tx, orgId, objectId, parent)) {
    conflicting.add(objectId);
    return false;
  }
  return true;
}

function verifyProjectReplayInvariants(ctx: ObjectPreflightContext): boolean {
  const { direction, objectId, entries, row, conflicting } = ctx;
  const nextStart = hasPropertyEntry(entries, 'startDate')
    ? targetForProperty(entries, direction, 'startDate')
    : normalize(row['startDate']);
  const nextTarget = hasPropertyEntry(entries, 'targetDate')
    ? targetForProperty(entries, direction, 'targetDate')
    : normalize(row['targetDate']);
  try {
    assertPlanningDateRange(
      nextStart === null ? null : new Date(String(nextStart)),
      nextTarget === null ? null : new Date(String(nextTarget)),
    );
    return true;
  } catch {
    conflicting.add(objectId);
    return false;
  }
}

function verifyReplayLabelExclusivity(ctx: ObjectPreflightContext): void {
  const { direction, objectId, entries, row, relationFacts, conflicting, denied } = ctx;
  const labelEntries = entries.filter(
    (entry): entry is ObjectCommandRelationReceiptEntry =>
      entry.kind === 'relation' && entry.relation === 'label',
  );
  const replayAddsLabel = labelEntries.some((entry) =>
    direction === 'undo' ? entry.before : entry.after,
  );
  if (labelEntries.length === 0 || !replayAddsLabel) return;

  const targetIds = new Set(relationFacts.attachedLabelIdsByObject.get(objectId) ?? []);
  for (const entry of labelEntries) {
    const target = direction === 'undo' ? entry.before : entry.after;
    if (target) targetIds.add(entry.relatedId);
    else targetIds.delete(entry.relatedId);
  }
  const teamId = receiptId(row['teamId'], 'Team reference');
  const resolved = [...targetIds].map((id) => relationFacts.labelsById.get(id));
  if (
    resolved.some((item) => item === undefined || (item.teamId !== null && item.teamId !== teamId))
  ) {
    denied.add(objectId);
    return;
  }
  if (
    applyExclusivity(
      resolved.filter((item): item is NonNullable<typeof item> => item !== undefined),
    ).length !== targetIds.size
  ) {
    conflicting.add(objectId);
  }
}

function isObjectEligibleForReplay(
  row: Record<string, unknown> | undefined,
  entries: readonly CommandEntry[],
  allowed: boolean | undefined,
): row is Record<string, unknown> {
  if (!row || !allowed) return false;
  if (row['archivedAt'] === null) return true;
  return entries.every((entry) => entry.kind === 'object' && entry.property === 'archivedAt');
}

async function preflightSingleObject(ctx: ObjectPreflightContext): Promise<void> {
  if (!(await verifyReplayEntries(ctx))) return;
  if (ctx.receipt.objectKind === 'task') {
    await verifyTaskStatusTransition(ctx);
    if (!(await verifyTaskReplayInvariants(ctx))) return;
  } else {
    await verifyProjectStatusTransition(ctx);
    if (!verifyProjectReplayInvariants(ctx)) return;
  }
  verifyReplayLabelExclusivity(ctx);
}

/**
 * Preflight every entry for an object before changing any of them. A composite timeframe emits
 * two receipt entries, and undo must skip both when a collaborator changed either half.
 */
export async function preflightReplayObjects(input: ReplayPreflightInput): Promise<void> {
  const {
    tx,
    orgId,
    actorId,
    receipt,
    direction,
    entriesByObject,
    lockedById,
    capabilityByTarget,
    relationFacts,
    conflicting,
    denied,
  } = input;
  const caches: ReplayStatusCaches = {
    taskStatusCache: new Map(),
    projectStatusCache: new Map(),
  };

  for (const [objectId, entries] of entriesByObject) {
    const row = lockedById.get(objectId);
    const allowed = capabilityByTarget.get(
      replayRequirementKey(receipt.objectKind, objectId),
    )?.allow;
    if (!isObjectEligibleForReplay(row, entries, allowed)) {
      denied.add(objectId);
      continue;
    }
    // The row as this replay leaves it. Undoing a project move restores the milestone it cleared,
    // so references are checked against the restored project, not the one the task sits in now.
    const nextRow: Record<string, unknown> = { ...row };
    for (const entry of entries) {
      if (entry.kind === 'object') nextRow[entry.property] = replayTarget(entry, direction);
    }
    await preflightSingleObject({
      tx,
      orgId,
      actorId,
      receipt,
      direction,
      objectId,
      entries,
      row,
      nextRow,
      lockedById,
      capabilityByTarget,
      relationFacts,
      caches,
      conflicting,
      denied,
    });
  }
}
