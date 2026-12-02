/**
 * Transaction coordinator for executing forward object commands and recording durable receipts.
 */
import type { Capability } from '@docket/authz';
import type { z } from 'zod';

import type {
  ObjectCommandIn,
  ObjectCommandReceipt,
  ObjectCommandResult,
} from '../../contracts/object-command';
import { completeIdempotencyInTransaction, type IdempotencyClaim } from '../../lib/idempotency';
import { enqueueObjectCommandEffectJob } from '../../lib/object-command-effects';
import { originFor } from '../../lib/provenance/context';
import { serializableTx } from '../../lib/serializable-tx';
import {
  objectCommandChangeSetId,
  recordChangeSetInTx,
  type RecordedChange,
} from '../../mcp/change-set';
import { assertSharedWorkWritable } from '../../product-capability';
import { lockTargets, type Tx } from '../../services/object-command-targets';

import { applyForwardDependency, type ForwardDependencyOp } from './forward-dependencies';
import { applyForwardPropertyOperation } from './forward-properties';
import { applyForwardAssociation } from './forward-relations';
import { validateReferences } from './references';
import { assertReceiptFitsReplayEnvelope } from './receipt';
import {
  assertResourceCapabilities,
  createCommandEffects,
  objectCommandEffects,
  type CommandEffects,
  type CommandEntry,
  type CommandExecution,
} from './shared';

interface FinalizeForwardInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly actorId: string;
  readonly command: ObjectCommandIn;
  readonly entries: readonly CommandEntry[];
  readonly audit: readonly RecordedChange[];
  readonly effects: CommandEffects;
  readonly idempotencyClaim?: IdempotencyClaim | undefined;
}

function requiredForwardCapability(command: ObjectCommandIn): Capability {
  const { objectKind, operation } = command;
  if (
    objectKind === 'task' &&
    operation.type === 'replace_property' &&
    operation.property === 'assigneeId'
  ) {
    return 'assign';
  }
  if (
    objectKind === 'project' &&
    operation.type === 'replace_property' &&
    operation.property === 'leadId'
  ) {
    return 'assign';
  }
  if (objectKind === 'project' && ['trash', 'restore'].includes(operation.type)) {
    return 'manage';
  }
  return 'contribute';
}

async function finalizeForwardExecution(input: FinalizeForwardInput): Promise<CommandExecution> {
  const { tx, orgId, actorId, command, entries, audit, effects, idempotencyClaim } = input;
  const receipt: ObjectCommandReceipt = {
    commandId: command.commandId,
    objectKind: command.objectKind,
    action: command.operation.type,
    entries: [...entries],
  };
  assertReceiptFitsReplayEnvelope(receipt);
  await recordChangeSetInTx(tx, {
    id: objectCommandChangeSetId(orgId, actorId, command.commandId),
    orgId,
    actorId,
    // `tool: 'canvas'` is what replay recognizes a stored command by; the app surface that sent
    // the command comes from the request's provenance scope.
    origin: originFor('canvas', { ref: { commandId: command.commandId } }),
    summary: command.operation.type.replaceAll('_', ' '),
    changes: [...audit],
    recordEmpty: true,
  });
  const result: z.input<typeof ObjectCommandResult> = {
    appliedIds: command.objectIds,
    conflictingIds: [],
    deniedIds: [],
    receipt,
  };
  const execution = { effects, result };
  await enqueueObjectCommandEffectJob(tx, {
    version: 1,
    organizationId: orgId,
    actorId,
    commandId: command.commandId,
    occurredAt: new Date().toISOString(),
    effects: objectCommandEffects(command, execution),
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

async function executeForwardInTx(
  tx: Tx,
  orgId: string,
  actorId: string,
  command: ObjectCommandIn,
  idempotencyClaim?: IdempotencyClaim,
): Promise<CommandExecution> {
  const effects = createCommandEffects();
  const rows = await lockTargets(
    tx,
    orgId,
    command.objectKind,
    command.objectIds,
    command.operation.type,
  );
  await assertResourceCapabilities({
    database: tx,
    orgId,
    actorId,
    kind: command.objectKind,
    ids: rows.map((row) => row.id),
    required: requiredForwardCapability(command),
  });
  await validateReferences({ database: tx, orgId, actorId, command, rows });
  await assertSharedWorkWritable(orgId, undefined, tx);

  const entries: CommandEntry[] = [];
  const audit: RecordedChange[] = [];
  const op = command.operation;
  if (
    op.type === 'replace_property' ||
    op.type === 'trash' ||
    op.type === 'restore' ||
    op.type === 'change_parent'
  ) {
    await applyForwardPropertyOperation({
      tx,
      orgId,
      actorId,
      command,
      operation: op,
      rows,
      entries,
      audit,
      effects,
    });
  } else if (op.type === 'add_association' || op.type === 'remove_association') {
    await applyForwardAssociation({ tx, orgId, command, operation: op, rows, entries, audit });
  } else {
    await applyForwardDependency({
      tx,
      orgId,
      command,
      operation: op as ForwardDependencyOp,
      entries,
      audit,
    });
  }
  return finalizeForwardExecution({
    tx,
    orgId,
    actorId,
    command,
    entries,
    audit,
    effects,
    idempotencyClaim,
  });
}

/** Execute a forward bulk Task or Project command atomically inside a serializable transaction. */
export async function executeForward(
  orgId: string,
  actorId: string,
  command: ObjectCommandIn,
  idempotencyClaim?: IdempotencyClaim,
): Promise<CommandExecution> {
  return serializableTx((tx) => executeForwardInTx(tx, orgId, actorId, command, idempotencyClaim));
}
