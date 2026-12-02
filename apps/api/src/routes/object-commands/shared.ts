/**
 * Shared types, constants, value normalizers, capability checks, and effect builders
 * for transactional object commands.
 */
import { canActor, canActorBatch, type Capability, type ResourceKind } from '@docket/authz';
import type { db, project, task } from '@docket/db';
import { z } from 'zod';

import type {
  ObjectCommandReceipt,
  ObjectCommandRequest as ObjectCommandRequestValue,
  ObjectCommandResult,
  ObjectCommandValue,
} from '../../contracts/object-command';
import { CapabilityError, NotFoundError, ValidationError } from '../../error';
import { deferAfterResponse } from '../../lib/after-response';
import {
  processObjectCommandEffectJobs,
  type ObjectCommandEffect,
} from '../../lib/object-command-effects';
import {
  diffTaskFields,
  resolveTaskChangeLabelGroups,
  writeTaskChangeGroups,
  type RecordTaskChangesInput,
} from '../../lib/task-audit';
import * as taskState from '../../lib/task-state';
import type { Tx } from '../../services/object-command-targets';

/** Database handle or active transaction for object command operations. */
export type Dbh = typeof db | Tx;

/** Supported domain object kinds for transactional commands. */
export type ObjectKind = 'task' | 'project';

/** Replay direction for command receipts. */
export type ReplayDirection = 'undo' | 'redo';

/** Single entry inside an object command receipt. */
export type CommandEntry = ObjectCommandReceipt['entries'][number];

/** Task row before/after pair produced by a mutation. */
export interface TaskMutationPair {
  readonly before: typeof task.$inferSelect;
  readonly after: typeof task.$inferSelect;
}

/** Task field change audit payload augmented with assignment-change tracking. */
export type TaskFieldChangeConsequence = RecordTaskChangesInput & {
  readonly assignmentChanged: boolean;
};

/** One object's new field values, keyed by column property. */
export interface ObjectPatch {
  readonly id: string;
  readonly patch: Record<string, unknown>;
}

/** Before/after pair on a replay receipt entry. */
export interface ReplayEntryValues<T> {
  readonly before: T;
  readonly after: T;
}

/** Input for asserting a single resource capability. */
export interface ResourceCapabilityInput {
  readonly database: Dbh;
  readonly orgId: string;
  readonly actorId: string;
  readonly kind: ResourceKind;
  readonly id: string;
  readonly required: Capability;
}

/** Input for asserting capabilities across multiple homogeneous resources. */
export interface ResourceCapabilitiesInput {
  readonly database: Dbh;
  readonly orgId: string;
  readonly actorId: string;
  readonly kind: ObjectKind;
  readonly ids: readonly string[];
  readonly required: Capability;
}

/** Input for recording task field change audit rows and queueing consequences. */
export interface RecordTaskConsequencesInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly actorId: string;
  readonly auditedTasks: readonly TaskMutationPair[];
  readonly effects: CommandEffects;
}

/** Allowed Task column properties for object command receipts. */
export const TASK_PROPERTIES = new Set([
  'title',
  'state',
  'statusId',
  'completedAt',
  'canceledAt',
  'priority',
  'assigneeId',
  'projectId',
  'programId',
  'milestoneId',
  'cycleId',
  'startDate',
  'dueDate',
  'estimate',
  'parentTaskId',
  'archivedAt',
]);

/** Allowed Project column properties for object command receipts. */
export const PROJECT_PROPERTIES = new Set([
  'status',
  'statusId',
  'priority',
  'health',
  'leadId',
  'teamId',
  'programId',
  'startDate',
  'startDateResolution',
  'startDateFiscalYearStartMonth',
  'targetDate',
  'targetDateResolution',
  'targetDateFiscalYearStartMonth',
  'archivedAt',
]);

/** Object properties stored as integer columns during batch SQL patch updates. */
export const REPLAY_INTEGER_PROPERTIES = new Set([
  'estimate',
  'startDateFiscalYearStartMonth',
  'targetDateFiscalYearStartMonth',
]);

/** Object properties stored as timestamp columns during batch SQL patch updates. */
export const REPLAY_TIMESTAMP_PROPERTIES = new Set([
  'startDate',
  'dueDate',
  'targetDate',
  'archivedAt',
  'completedAt',
  'canceledAt',
]);

/** Maximum number of relation edges mutated per SQL batch. */
export const COMMAND_BATCH_SIZE = 250;

/** Batch helper that closes active user timers when tasks enter terminal states. */
export const closeTimers = taskState.closeCompletingUserTaskTimersBatch;

/** Mutable accumulator of side effects produced while executing an object command. */
export interface CommandEffects {
  readonly taskStateMutations: taskState.TaskStateMutation[];
  readonly timerStops: taskState.CompletedTaskTimerStop[];
  readonly taskFieldChanges: TaskFieldChangeConsequence[];
  readonly projectStatusRows: (typeof project.$inferSelect)[];
}

/** Execution result paired with post-commit side effects. */
export interface CommandExecution {
  readonly result: z.input<typeof ObjectCommandResult>;
  readonly effects: CommandEffects;
}

/** Construct a custom Zod-backed {@link ValidationError} owned by object commands. */
export function ownedValidation(message: string, path: (string | number)[] = []): ValidationError {
  return new ValidationError(new z.ZodError([{ code: 'custom', path, message, input: undefined }]));
}

/** Create an empty {@link CommandEffects} accumulator. */
export function createCommandEffects(): CommandEffects {
  return {
    taskStateMutations: [],
    timerStops: [],
    taskFieldChanges: [],
    projectStatusRows: [],
  };
}

/** Convert an object command execution into durable outbox effect payloads. */
export function objectCommandEffects(
  request: ObjectCommandRequestValue,
  execution: CommandExecution,
): ObjectCommandEffect[] {
  const { result, effects } = execution;
  const changedIds = new Set(result.receipt.entries.map((entry) => entry.objectId));
  const archivedById = new Map<string, boolean>();
  for (const entry of result.receipt.entries) {
    if (entry.kind !== 'object' || entry.property !== 'archivedAt') continue;
    const target =
      'direction' in request && request.direction === 'undo' ? entry.before : entry.after;
    archivedById.set(entry.objectId, target !== null);
  }
  return [
    ...effects.taskStateMutations.map((mutation): ObjectCommandEffect => ({
      kind: 'task_state',
      mutation,
    })),
    ...effects.taskFieldChanges.map((change): ObjectCommandEffect => ({
      kind: 'task_fields',
      change,
    })),
    ...effects.projectStatusRows.map((row): ObjectCommandEffect => ({
      kind: 'project_status',
      project: { id: row.id, name: row.name, status: row.status },
    })),
    ...[...changedIds].map((entityId): ObjectCommandEffect => ({
      kind: 'entity_write',
      sourceTable: result.receipt.objectKind,
      entityId,
      operation: archivedById.get(entityId) === true ? 'delete' : 'upsert',
    })),
  ];
}

/** Defer processing of queued object-command effects until after the HTTP response. */
export function scheduleCommandEffects(): void {
  deferAfterResponse('object-command-consequences', async () => {
    await processObjectCommandEffectJobs({ limit: 10 });
  });
}

/** Normalize a raw database or request value into a scalar receipt value. */
export function normalize(value: unknown): ObjectCommandValue {
  if (value instanceof Date) return value.toISOString();
  if (value === undefined) return null;
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  throw new Error('Command receipt value was not scalar');
}

/** Normalize a property value, formatting task date columns as `YYYY-MM-DD`. */
export function normalizeProperty(property: string, value: unknown): ObjectCommandValue {
  if (value instanceof Date && ['startDate', 'dueDate'].includes(property)) {
    return value.toISOString().slice(0, 10);
  }
  return normalize(value);
}

/** Convert a scalar receipt value back into the database column representation. */
export function dbValue(property: string, value: ObjectCommandValue): unknown {
  if (
    value !== null &&
    ['startDate', 'dueDate', 'targetDate', 'archivedAt', 'completedAt', 'canceledAt'].includes(
      property,
    )
  ) {
    return new Date(String(value));
  }
  return value;
}

/** Return the value a receipt entry puts back when replayed in `direction`. */
export function replayTarget<T>(entry: ReplayEntryValues<T>, direction: string): T {
  return direction === 'undo' ? entry.before : entry.after;
}

/** Split an array into fixed-size batches. */
export function chunkItems<T>(items: readonly T[], size = COMMAND_BATCH_SIZE): T[][] {
  const result: T[][] = [];
  for (let offset = 0; offset < items.length; offset += size) {
    result.push(items.slice(offset, offset + size));
  }
  return result;
}

/** Assert that the actor holds `required` capability on a single resource. */
export async function assertResourceCapability(input: ResourceCapabilityInput): Promise<void> {
  const { database, orgId, actorId, kind, id, required } = input;
  const result = await canActor(actorId, required, { kind, id, orgId }, database);
  if (result.allow) return;
  if (result.effectiveCapability === null) {
    throw new NotFoundError(`${kind.charAt(0).toUpperCase()}${kind.slice(1)} not found`);
  }
  throw new CapabilityError();
}

/** Assert that the actor holds `required` capability on every target resource. */
export async function assertResourceCapabilities(input: ResourceCapabilitiesInput): Promise<void> {
  const { database, orgId, actorId, kind, ids, required } = input;
  const results = await canActorBatch(
    actorId,
    required,
    ids.map((id) => ({ kind, id, orgId })),
    database,
  );
  if (results.some((result) => !result.allow && result.effectiveCapability === null)) {
    throw new NotFoundError(`${kind === 'task' ? 'Task' : 'Project'} not found`);
  }
  if (results.some((result) => !result.allow)) throw new CapabilityError();
}

/** Persist task field change history and append consequences for outbox dispatch. */
export async function recordTaskAuditConsequences(
  input: RecordTaskConsequencesInput,
): Promise<void> {
  const { tx, orgId, actorId, auditedTasks, effects } = input;
  const resolvedChanges = await resolveTaskChangeLabelGroups(
    orgId,
    auditedTasks.map(({ before, after }) => diffTaskFields(before, after)),
    tx,
  );
  const consequences = auditedTasks.map(({ before, after }, index) => {
    const changes = resolvedChanges[index] ?? [];
    const consequence: TaskFieldChangeConsequence = {
      organizationId: orgId,
      taskId: after.id,
      title: after.title,
      actorId,
      changes,
      assignmentChanged: before.assigneeId !== after.assigneeId && after.assigneeId !== null,
    };
    return consequence;
  });
  await writeTaskChangeGroups(tx, consequences);
  effects.taskFieldChanges.push(...consequences);
}
