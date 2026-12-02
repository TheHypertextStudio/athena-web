/**
 * Receipt structural validation, replay-envelope sizing checks, and durable change-set
 * verification for object commands.
 */
import { changeSet, changeSetEntry } from '@docket/db';
import { and, eq } from 'drizzle-orm';

import type {
  ObjectCommandReceipt,
  ObjectCommandRelationReceiptEntry,
} from '../../contracts/object-command';
import { MAX_OBJECT_COMMAND_BYTES } from '../../lib/http-limits';
import { edgeKey, objectCommandChangeSetId } from '../../mcp/change-set';

import {
  ownedValidation,
  PROJECT_PROPERTIES,
  TASK_PROPERTIES,
  type CommandEntry,
  type Dbh,
  type ObjectKind,
} from './shared';

type RecordedChangeRow = typeof changeSetEntry.$inferSelect;

// JSON escapes each NUL as six ASCII bytes, so this maximizes a valid 200-code-unit command id.
const WORST_VALID_REPLAY_COMMAND_ID = '\0'.repeat(200);

/** Reject a forward receipt that the command endpoint could not accept back for undo. */
export function assertReceiptFitsReplayEnvelope(receipt: ObjectCommandReceipt): void {
  const envelope = {
    commandId: WORST_VALID_REPLAY_COMMAND_ID,
    direction: 'undo',
    receipt,
  } as const;
  if (new TextEncoder().encode(JSON.stringify(envelope)).byteLength > MAX_OBJECT_COMMAND_BYTES) {
    throw ownedValidation('Command receipt is too large to replay');
  }
}

/** Validate that a single receipt entry matches its command objectKind and action. */
export function validateReceiptEntryShape(
  receipt: ObjectCommandReceipt,
  entry: CommandEntry,
): void {
  if (entry.kind === 'object') {
    validateObjectReceiptEntryShape(receipt, entry.property);
    return;
  }
  validateRelationReceiptEntryShape(receipt, entry.relation);
}

function validateObjectReceiptEntryShape(receipt: ObjectCommandReceipt, property: string): void {
  const allowed = receipt.objectKind === 'task' ? TASK_PROPERTIES : PROJECT_PROPERTIES;
  if (!allowed.has(property)) {
    throw ownedValidation('Receipt contains an unsupported property');
  }
  if (property === 'archivedAt' && !['trash', 'restore'].includes(receipt.action)) {
    throw ownedValidation('Receipt action does not match its archived field');
  }
  if (property === 'parentTaskId' && receipt.action !== 'change_parent') {
    throw ownedValidation('Receipt action does not match its hierarchy field');
  }
  if (!['archivedAt', 'parentTaskId'].includes(property) && receipt.action !== 'replace_property') {
    throw ownedValidation('Receipt action does not match its property fields');
  }
}

function validateRelationReceiptEntryShape(
  receipt: ObjectCommandReceipt,
  relation: ObjectCommandRelationReceiptEntry['relation'],
): void {
  if (relation === 'initiative' && receipt.objectKind !== 'project') {
    throw ownedValidation('Receipt contains an unsupported relation');
  }
  if (relation === 'dependency') {
    if (!['add_dependency', 'remove_dependency'].includes(receipt.action)) {
      throw ownedValidation('Receipt action does not match its dependency relation');
    }
    return;
  }
  if (!['add_association', 'remove_association'].includes(receipt.action)) {
    throw ownedValidation('Receipt action does not match its association relation');
  }
}

function assertTupleCompleteness(
  receipt: ObjectCommandReceipt,
  properties: readonly string[],
  errorMessage: string,
): void {
  const propertySet = new Set(properties);
  const countsByObject = new Map<string, Map<string, number>>();
  for (const entry of receipt.entries) {
    if (entry.kind !== 'object' || !propertySet.has(entry.property)) continue;
    const counts = countsByObject.get(entry.objectId) ?? new Map<string, number>();
    counts.set(entry.property, (counts.get(entry.property) ?? 0) + 1);
    countsByObject.set(entry.objectId, counts);
  }
  for (const counts of countsByObject.values()) {
    if (
      receipt.action !== 'replace_property' ||
      properties.some((property) => counts.get(property) !== 1)
    ) {
      throw ownedValidation(errorMessage);
    }
  }
}

/** Verify that any status change entry in a receipt carries the full status tuple. */
export function assertReceiptStatusTupleShape(receipt: ObjectCommandReceipt): void {
  const properties =
    receipt.objectKind === 'task'
      ? ['state', 'statusId', 'completedAt', 'canceledAt']
      : ['status', 'statusId'];
  assertTupleCompleteness(
    receipt,
    properties,
    'Receipt contains an incomplete or duplicate status tuple',
  );
}

/** Verify that any Project timeframe change entry in a receipt carries all three fields. */
export function assertReceiptTimeframeTupleShape(receipt: ObjectCommandReceipt): void {
  if (receipt.objectKind !== 'project') return;
  for (const properties of [
    ['startDate', 'startDateResolution', 'startDateFiscalYearStartMonth'],
    ['targetDate', 'targetDateResolution', 'targetDateFiscalYearStartMonth'],
  ]) {
    assertTupleCompleteness(
      receipt,
      properties,
      'Receipt contains an incomplete or duplicate Project timeframe',
    );
  }
}

/** Validate the full structure of an incoming replay receipt. */
export function validateReplayReceipt(receipt: ObjectCommandReceipt): void {
  assertReceiptStatusTupleShape(receipt);
  assertReceiptTimeframeTupleShape(receipt);
  for (const entry of receipt.entries) validateReceiptEntryShape(receipt, entry);
}

function durableValueMatches(left: unknown, right: unknown): boolean {
  const normalized = (value: unknown): unknown =>
    value instanceof Date ? value.toISOString() : value;
  return normalized(left) === normalized(right);
}

function durablePropertyMatches(
  objectKind: ObjectKind,
  property: string,
  left: unknown,
  right: unknown,
): boolean {
  if (
    objectKind === 'task' &&
    ['startDate', 'dueDate'].includes(property) &&
    typeof left === 'string' &&
    typeof right === 'string'
  ) {
    return left.slice(0, 10) === right;
  }
  return durableValueMatches(left, right);
}

function durableRelationKind(
  objectKind: ObjectKind,
  relation: ObjectCommandRelationReceiptEntry['relation'],
): string {
  if (relation === 'dependency') return objectKind === 'task' ? 'blocks' : 'project_blocks';
  if (relation === 'initiative') return 'project_contributes_to';
  return objectKind === 'task' ? 'task_has_label' : 'project_has_label';
}

function indexRecordedChanges(recorded: readonly RecordedChangeRow[]): {
  readonly objectsByIdentity: ReadonlyMap<string, RecordedChangeRow>;
  readonly relationsByIdentity: ReadonlyMap<string, RecordedChangeRow>;
} {
  const objectsByIdentity = new Map<string, RecordedChangeRow>();
  const relationsByIdentity = new Map<string, RecordedChangeRow>();
  for (const candidate of recorded) {
    const keys = new Set([
      ...Object.keys(candidate.before ?? {}),
      ...Object.keys(candidate.after ?? {}),
    ]);
    for (const property of keys) {
      objectsByIdentity.set(`${candidate.entityKind}:${candidate.entityId}:${property}`, candidate);
    }
    relationsByIdentity.set(`${candidate.entityKind}:${candidate.entityId}`, candidate);
  }
  return { objectsByIdentity, relationsByIdentity };
}

function assertDurableObjectEntryMatch(
  objectKind: ObjectKind,
  entry: Extract<CommandEntry, { kind: 'object' }>,
  objectsByIdentity: ReadonlyMap<string, RecordedChangeRow>,
): void {
  const match = objectsByIdentity.get(`${objectKind}:${entry.objectId}:${entry.property}`);
  const before = match?.before;
  const after = match?.after;
  if (
    !before ||
    !after ||
    !Object.hasOwn(before, entry.property) ||
    !Object.hasOwn(after, entry.property) ||
    !durablePropertyMatches(objectKind, entry.property, before[entry.property], entry.before) ||
    !durablePropertyMatches(objectKind, entry.property, after[entry.property], entry.after)
  ) {
    throw ownedValidation('Receipt differs from its recorded canvas command');
  }
}

function assertDurableRelationEntryMatch(
  objectKind: ObjectKind,
  entry: ObjectCommandRelationReceiptEntry,
  relationsByIdentity: ReadonlyMap<string, RecordedChangeRow>,
): void {
  const match = relationsByIdentity.get(
    `${durableRelationKind(objectKind, entry.relation)}:${edgeKey(entry.objectId, entry.relatedId)}`,
  );
  const beforeEdge = match?.before;
  const afterEdge = match?.after;
  const edge = afterEdge ?? beforeEdge;
  if (
    !match ||
    edge?.['from'] !== entry.objectId ||
    edge['to'] !== entry.relatedId ||
    Boolean(beforeEdge) !== entry.before ||
    Boolean(afterEdge) !== entry.after
  ) {
    throw ownedValidation('Receipt differs from its recorded canvas command');
  }
}

/** Verify that a replay receipt matches the durable change-set originally recorded by the actor. */
export async function assertReceiptMatchesDurableChange(
  database: Dbh,
  orgId: string,
  actorId: string,
  receipt: ObjectCommandReceipt,
): Promise<void> {
  const durableId = objectCommandChangeSetId(orgId, actorId, receipt.commandId);
  const [set] = await database
    .select({ summary: changeSet.summary, origin: changeSet.origin })
    .from(changeSet)
    .where(
      and(
        eq(changeSet.id, durableId),
        eq(changeSet.organizationId, orgId),
        eq(changeSet.actorId, actorId),
      ),
    )
    .limit(1);
  if (set?.origin.tool !== 'canvas' || set.summary !== receipt.action.replaceAll('_', ' ')) {
    throw ownedValidation('Receipt does not match a recorded canvas command');
  }
  const recorded = await database
    .select()
    .from(changeSetEntry)
    .where(eq(changeSetEntry.changeSetId, durableId));
  const { objectsByIdentity, relationsByIdentity } = indexRecordedChanges(recorded);
  for (const entry of receipt.entries) {
    if (entry.kind === 'object') {
      assertDurableObjectEntryMatch(receipt.objectKind, entry, objectsByIdentity);
    } else {
      assertDurableRelationEntryMatch(receipt.objectKind, entry, relationsByIdentity);
    }
  }
}
