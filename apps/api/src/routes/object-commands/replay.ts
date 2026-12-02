/**
 * Transaction coordinator for replaying (undo/redo) verified object command receipts.
 */
import { project, task } from '@docket/db';
import { and, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';

import type {
  ObjectCommandReceipt,
  ObjectCommandRelationReceiptEntry,
  ObjectCommandRequest as ObjectCommandRequestValue,
  ObjectCommandResult,
} from '../../contracts/object-command';
import { completeIdempotencyInTransaction, type IdempotencyClaim } from '../../lib/idempotency';
import { enqueueObjectCommandEffectJob } from '../../lib/object-command-effects';
import { serializableTx } from '../../lib/serializable-tx';
import { assertSharedWorkWritable } from '../../product-capability';
import type { Tx } from '../../services/object-command-targets';

import { updateObjectPatches } from './persistence';
import { assertReceiptMatchesDurableChange, validateReplayReceipt } from './receipt';
import {
  replayCapabilityByTarget,
  replayRequirements,
  type ReplayRequirement,
} from './replay-access';
import { preflightReplayObjects } from './replay-preflight';
import { loadReplayRelationFacts } from './replay-relation-facts';
import { applyReplayRelationEntries } from './replay-relations';
import {
  closeTimers,
  createCommandEffects,
  objectCommandEffects,
  ownedValidation,
  recordTaskAuditConsequences,
  type CommandEffects,
  type CommandEntry,
  type CommandExecution,
  type ObjectPatch,
  type ReplayDirection,
  type TaskMutationPair,
} from './shared';

/** Incoming replay (undo or redo) command payload. */
export type ReplayCommandRequest = Extract<ObjectCommandRequestValue, { direction: string }>;

interface ReplayUpdatePhaseInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly actorId: string;
  readonly receipt: ObjectCommandReceipt;
  readonly direction: ReplayDirection;
  readonly entriesByObject: ReadonlyMap<string, readonly CommandEntry[]>;
  readonly lockedById: ReadonlyMap<string, Record<string, unknown>>;
  readonly conflicting: Set<string>;
  readonly denied: Set<string>;
  readonly effects: CommandEffects;
  readonly successful: CommandEntry[];
  readonly changedTasks: TaskMutationPair[];
}

interface FinalizeReplayInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly actorId: string;
  readonly request: ReplayCommandRequest;
  readonly effects: CommandEffects;
  readonly successful: readonly CommandEntry[];
  readonly conflicting: ReadonlySet<string>;
  readonly denied: ReadonlySet<string>;
  readonly idempotencyClaim?: IdempotencyClaim | undefined;
}

async function applyReplayStatusTuples(
  input: ReplayUpdatePhaseInput,
): Promise<ReadonlySet<CommandEntry>> {
  const {
    tx,
    orgId,
    actorId,
    receipt,
    direction,
    entriesByObject,
    lockedById,
    conflicting,
    denied,
    effects,
    successful,
  } = input;
  const tupleProperties =
    receipt.objectKind === 'task'
      ? new Set(['state', 'statusId', 'completedAt', 'canceledAt'])
      : new Set(['status', 'statusId']);
  const tupleEntries = new Set<CommandEntry>();
  const tupleUpdates: ObjectPatch[] = [];
  for (const [objectId, entries] of entriesByObject) {
    if (conflicting.has(objectId) || denied.has(objectId)) continue;
    const tuple = entries.filter(
      (entry) => entry.kind === 'object' && tupleProperties.has(entry.property),
    );
    if (tuple.length === 0) continue;
    tupleUpdates.push({
      id: objectId,
      patch: Object.fromEntries(
        tuple.map((entry) => {
          if (entry.kind !== 'object') throw ownedValidation('Invalid status tuple');
          return [entry.property, direction === 'undo' ? entry.before : entry.after];
        }),
      ),
    });
    for (const entry of tuple) tupleEntries.add(entry);
  }
  const tupleRows = await updateObjectPatches(tx, orgId, receipt.objectKind, tupleUpdates);
  const tupleRowsById = new Map(tupleRows.map((row) => [row.id, row]));
  for (const update of tupleUpdates) {
    const updated = tupleRowsById.get(update.id);
    const before = lockedById.get(update.id);
    if (!updated || !before) {
      conflicting.add(update.id);
      continue;
    }
    if (receipt.objectKind === 'task') {
      effects.taskStateMutations.push({
        before: before as typeof task.$inferSelect,
        after: updated as typeof task.$inferSelect,
      });
    } else {
      effects.projectStatusRows.push(updated as typeof project.$inferSelect);
    }
    successful.push(
      ...(entriesByObject.get(update.id) ?? []).filter((entry) => tupleEntries.has(entry)),
    );
  }
  effects.timerStops.push(...(await closeTimers(tx, actorId, effects.taskStateMutations)));
  return tupleEntries;
}

async function applyReplayObjectUpdates(
  input: ReplayUpdatePhaseInput,
  tupleEntries: ReadonlySet<CommandEntry>,
): Promise<void> {
  const {
    tx,
    orgId,
    receipt,
    direction,
    entriesByObject,
    lockedById,
    conflicting,
    denied,
    successful,
    changedTasks,
  } = input;
  const objectUpdates: ObjectPatch[] = [];
  for (const [objectId, entries] of entriesByObject) {
    if (conflicting.has(objectId) || denied.has(objectId)) continue;
    const objectEntries = entries.filter(
      (entry) => entry.kind === 'object' && !tupleEntries.has(entry),
    );
    if (objectEntries.length === 0) continue;
    objectUpdates.push({
      id: objectId,
      patch: Object.fromEntries(
        objectEntries.map((entry) => {
          if (entry.kind !== 'object') throw ownedValidation('Invalid object receipt entry');
          return [entry.property, direction === 'undo' ? entry.before : entry.after];
        }),
      ),
    });
  }
  const objectRows = await updateObjectPatches(tx, orgId, receipt.objectKind, objectUpdates);
  const objectRowsById = new Map(objectRows.map((row) => [row.id, row]));
  for (const update of objectUpdates) {
    const updated = objectRowsById.get(update.id);
    const before = lockedById.get(update.id);
    if (!updated || !before) {
      conflicting.add(update.id);
      continue;
    }
    if (receipt.objectKind === 'task') {
      changedTasks.push({
        before: before as typeof task.$inferSelect,
        after: updated as typeof task.$inferSelect,
      });
    }
    successful.push(
      ...(entriesByObject.get(update.id) ?? []).filter(
        (entry) => entry.kind === 'object' && !tupleEntries.has(entry),
      ),
    );
  }
}

async function finalizeReplayExecution(input: FinalizeReplayInput): Promise<CommandExecution> {
  const {
    tx,
    orgId,
    actorId,
    request,
    effects,
    successful,
    conflicting,
    denied,
    idempotencyClaim,
  } = input;
  const appliedIds = [...new Set(successful.map((entry) => entry.objectId))];
  const result: z.input<typeof ObjectCommandResult> = {
    appliedIds,
    conflictingIds: [...conflicting],
    deniedIds: [...denied],
    receipt: { ...request.receipt, entries: [...successful] },
  };
  const execution = { effects, result };
  await enqueueObjectCommandEffectJob(tx, {
    version: 1,
    organizationId: orgId,
    actorId,
    commandId: request.commandId,
    occurredAt: new Date().toISOString(),
    effects: objectCommandEffects(request, execution),
  });
  if (idempotencyClaim) {
    await completeIdempotencyInTransaction(tx, idempotencyClaim, {
      organizationId: orgId,
      responseStatus: 200,
      responseBody: result,
    });
  }
  return execution;
}

interface ExecuteReplayTxInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly actorId: string;
  readonly request: ReplayCommandRequest;
  readonly requiredByTarget: ReadonlyMap<string, ReplayRequirement>;
  readonly idempotencyClaim?: IdempotencyClaim | undefined;
}

async function loadReplayTransactionContext(input: ExecuteReplayTxInput) {
  const { tx, orgId, actorId, request, requiredByTarget } = input;
  const { receipt } = request;
  await assertReceiptMatchesDurableChange(tx, orgId, actorId, receipt);

  const entriesByObject = new Map<string, CommandEntry[]>();
  const receiptObjectIds = new Set<string>();
  for (const entry of receipt.entries) {
    entriesByObject.set(entry.objectId, [...(entriesByObject.get(entry.objectId) ?? []), entry]);
    receiptObjectIds.add(entry.objectId);
    if (entry.kind === 'relation' && entry.relation === 'dependency') {
      receiptObjectIds.add(entry.relatedId);
    }
  }
  const table = receipt.objectKind === 'task' ? task : project;
  const lockedRows = await tx
    .select()
    .from(table)
    .where(and(eq(table.organizationId, orgId), inArray(table.id, [...receiptObjectIds])))
    .for('update');
  const lockedById = new Map(lockedRows.map((row) => [row.id, row as Record<string, unknown>]));
  const capabilityByTarget = await replayCapabilityByTarget({
    database: tx,
    orgId,
    actorId,
    requiredByTarget,
  });
  if ([...capabilityByTarget.values()].some((result) => result.allow)) {
    await assertSharedWorkWritable(orgId, undefined, tx);
  }
  const relationEntries = receipt.entries.filter(
    (entry): entry is ObjectCommandRelationReceiptEntry => entry.kind === 'relation',
  );
  const relationFacts = await loadReplayRelationFacts(
    tx,
    orgId,
    receipt.objectKind,
    relationEntries,
  );
  return { entriesByObject, lockedById, capabilityByTarget, relationEntries, relationFacts };
}

async function executeReplayInTx(input: ExecuteReplayTxInput): Promise<CommandExecution> {
  const { tx, orgId, actorId, request, idempotencyClaim } = input;
  const { receipt, direction } = request;
  const effects = createCommandEffects();
  const successful: CommandEntry[] = [];
  const conflicting = new Set<string>();
  const denied = new Set<string>();
  const changedTasks: TaskMutationPair[] = [];
  const { entriesByObject, lockedById, capabilityByTarget, relationEntries, relationFacts } =
    await loadReplayTransactionContext(input);

  await preflightReplayObjects({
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
  });
  const phaseInput: ReplayUpdatePhaseInput = {
    tx,
    orgId,
    actorId,
    receipt,
    direction,
    entriesByObject,
    lockedById,
    conflicting,
    denied,
    effects,
    successful,
    changedTasks,
  };
  const tupleEntries = await applyReplayStatusTuples(phaseInput);
  await applyReplayObjectUpdates(phaseInput, tupleEntries);
  const relationEntriesToApply = relationEntries.filter(
    (entry) => !conflicting.has(entry.objectId) && !denied.has(entry.objectId),
  );
  successful.push(
    ...(await applyReplayRelationEntries({
      tx,
      orgId,
      objectKind: receipt.objectKind,
      direction,
      entries: relationEntriesToApply,
      conflicting,
    })),
  );
  await recordTaskAuditConsequences({
    tx,
    orgId,
    actorId,
    auditedTasks: [...effects.taskStateMutations, ...changedTasks],
    effects,
  });
  return finalizeReplayExecution({
    tx,
    orgId,
    actorId,
    request,
    effects,
    successful,
    conflicting,
    denied,
    idempotencyClaim,
  });
}

/** Execute an undo or redo replay of a prior object command receipt inside a serializable transaction. */
export async function executeReplay(
  orgId: string,
  actorId: string,
  request: ReplayCommandRequest,
  idempotencyClaim?: IdempotencyClaim,
): Promise<CommandExecution> {
  validateReplayReceipt(request.receipt);
  const requiredByTarget = replayRequirements(request.receipt, request.direction);
  return serializableTx((tx) =>
    executeReplayInTx({ tx, orgId, actorId, request, requiredByTarget, idempotencyClaim }),
  );
}
