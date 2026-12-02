/**
 * Forward label and initiative association executors for Task and Project commands.
 */
import { initiativeProject, projectLabel, taskLabel, type project, type task } from '@docket/db';
import { and, eq, inArray, or } from 'drizzle-orm';

import type { ObjectCommandIn } from '../../contracts/object-command';
import { ConflictError, NotFoundError } from '../../error';
import { applyExclusivity, resolveLabelCatalog, type ResolvedLabel } from '../../lib/labels';
import { edgeKey, type RecordedChange } from '../../mcp/change-set';
import type { Tx } from '../../services/object-command-targets';

import { chunkItems, type CommandEntry, type ObjectKind } from './shared';

/** Association operation payload on a forward command. */
export type ForwardAssociationOp = Extract<
  ObjectCommandIn['operation'],
  { type: 'add_association' | 'remove_association' }
>;

/** Inputs for executing a forward association operation. */
export interface ForwardAssociationInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly command: ObjectCommandIn;
  readonly operation: ForwardAssociationOp;
  readonly rows: readonly (typeof task.$inferSelect | typeof project.$inferSelect)[];
  readonly entries: CommandEntry[];
  readonly audit: RecordedChange[];
}

interface RelationEdge {
  readonly objectId: string;
  readonly relatedId: string;
}

type CatalogLabel = ResolvedLabel & { readonly teamId: string | null };

interface RowLabelDiffInput {
  readonly objectKind: ObjectKind;
  readonly shouldExist: boolean;
  readonly row: typeof task.$inferSelect | typeof project.$inferSelect;
  readonly attachedByObject: ReadonlyMap<string, readonly string[]>;
  readonly labelsById: ReadonlyMap<string, CatalogLabel>;
  readonly requested: readonly (CatalogLabel | undefined)[];
  readonly requestedIds: ReadonlySet<string>;
  readonly entries: CommandEntry[];
  readonly audit: RecordedChange[];
  readonly added: RelationEdge[];
  readonly removed: RelationEdge[];
}

interface LabelDiffPlanInput {
  readonly objectKind: ObjectKind;
  readonly shouldExist: boolean;
  readonly rows: readonly (typeof task.$inferSelect | typeof project.$inferSelect)[];
  readonly attachedByObject: ReadonlyMap<string, readonly string[]>;
  readonly labelsById: ReadonlyMap<string, CatalogLabel>;
  readonly requested: readonly (CatalogLabel | undefined)[];
  readonly requestedIds: ReadonlySet<string>;
  readonly entries: CommandEntry[];
  readonly audit: RecordedChange[];
}

async function deleteLabelBatches(
  tx: Tx,
  orgId: string,
  objectKind: ObjectKind,
  removed: readonly RelationEdge[],
): Promise<void> {
  const table = objectKind === 'task' ? taskLabel : projectLabel;
  const objectColumn = objectKind === 'task' ? taskLabel.taskId : projectLabel.projectId;
  for (const batch of chunkItems(removed)) {
    const deleted = await tx
      .delete(table)
      .where(
        and(
          eq(table.organizationId, orgId),
          or(
            ...batch.map((edge) =>
              and(eq(objectColumn, edge.objectId), eq(table.labelId, edge.relatedId)),
            ),
          ),
        ),
      )
      .returning();
    if (deleted.length !== batch.length) {
      throw new ConflictError('Label associations changed concurrently');
    }
  }
}

async function insertLabelBatches(
  tx: Tx,
  orgId: string,
  objectKind: ObjectKind,
  added: readonly RelationEdge[],
): Promise<void> {
  for (const batch of chunkItems(added)) {
    const inserted =
      objectKind === 'task'
        ? await tx
            .insert(taskLabel)
            .values(
              batch.map((edge) => ({
                organizationId: orgId,
                taskId: edge.objectId,
                labelId: edge.relatedId,
              })),
            )
            .onConflictDoNothing()
            .returning({ id: taskLabel.taskId })
        : await tx
            .insert(projectLabel)
            .values(
              batch.map((edge) => ({
                organizationId: orgId,
                projectId: edge.objectId,
                labelId: edge.relatedId,
              })),
            )
            .onConflictDoNothing()
            .returning({ id: projectLabel.projectId });
    if (inserted.length !== batch.length) {
      throw new ConflictError('Label associations changed concurrently');
    }
  }
}

function collectRowLabelDiffs(input: RowLabelDiffInput): void {
  const {
    objectKind,
    shouldExist,
    row,
    attachedByObject,
    labelsById,
    requested,
    requestedIds,
    entries,
    audit,
    added,
    removed,
  } = input;
  const existing = (attachedByObject.get(row.id) ?? [])
    .map((id) => labelsById.get(id))
    .filter((item): item is CatalogLabel => item !== undefined);
  const incoming = shouldExist
    ? requested.map((item) => {
        if (!item || (item.teamId !== null && item.teamId !== row.teamId)) {
          throw new NotFoundError('Label not found');
        }
        return item;
      })
    : [];
  const next = shouldExist
    ? applyExclusivity([...existing.filter((item) => !requestedIds.has(item.id)), ...incoming])
    : existing.filter((item) => !requestedIds.has(item.id));
  const beforeIds = new Set(existing.map((item) => item.id));
  const afterIds = new Set(next.map((item) => item.id));
  for (const relatedId of new Set([...beforeIds, ...afterIds])) {
    const before = beforeIds.has(relatedId);
    const after = afterIds.has(relatedId);
    if (before === after) continue;
    entries.push({
      kind: 'relation',
      objectId: row.id,
      relation: 'label',
      relatedId,
      before,
      after,
    });
    audit.push({
      kind: objectKind === 'task' ? 'task_has_label' : 'project_has_label',
      from: row.id,
      to: relatedId,
      linked: after,
    });
    (after ? added : removed).push({ objectId: row.id, relatedId });
  }
}

function collectLabelAssociationDiffs(input: LabelDiffPlanInput): {
  readonly added: RelationEdge[];
  readonly removed: RelationEdge[];
} {
  const added: RelationEdge[] = [];
  const removed: RelationEdge[] = [];
  for (const row of input.rows) {
    collectRowLabelDiffs({ ...input, row, added, removed });
  }
  return { added, removed };
}

async function applyForwardLabelAssociation(input: ForwardAssociationInput): Promise<void> {
  const { tx, orgId, command, operation, rows, entries, audit } = input;
  const table = command.objectKind === 'task' ? taskLabel : projectLabel;
  const objectColumn = command.objectKind === 'task' ? taskLabel.taskId : projectLabel.projectId;
  const attached = await tx
    .select({ objectId: objectColumn, labelId: table.labelId })
    .from(table)
    .where(and(eq(table.organizationId, orgId), inArray(objectColumn, command.objectIds)));
  const catalog = await resolveLabelCatalog(
    orgId,
    [...new Set([...attached.map((edge) => edge.labelId), ...operation.associationIds])],
    tx,
  );
  const labelsById = new Map(catalog.map((item) => [item.id, item]));
  const requested = operation.associationIds.map((id) => labelsById.get(id));
  if (requested.some((item) => item === undefined)) throw new NotFoundError('Label not found');

  const attachedByObject = new Map<string, string[]>();
  for (const edge of attached) {
    attachedByObject.set(edge.objectId, [
      ...(attachedByObject.get(edge.objectId) ?? []),
      edge.labelId,
    ]);
  }
  const { added, removed } = collectLabelAssociationDiffs({
    objectKind: command.objectKind,
    shouldExist: operation.type === 'add_association',
    rows,
    attachedByObject,
    labelsById,
    requested,
    requestedIds: new Set<string>(operation.associationIds as readonly string[]),
    entries,
    audit,
  });
  await deleteLabelBatches(tx, orgId, command.objectKind, removed);
  await insertLabelBatches(tx, orgId, command.objectKind, added);
}

async function applyForwardInitiativeAssociation(input: ForwardAssociationInput): Promise<void> {
  const { tx, orgId, command, operation, entries, audit } = input;
  const shouldExist = operation.type === 'add_association';
  const existing = await tx
    .select({
      projectId: initiativeProject.projectId,
      initiativeId: initiativeProject.initiativeId,
    })
    .from(initiativeProject)
    .where(
      and(
        eq(initiativeProject.organizationId, orgId),
        inArray(initiativeProject.projectId, command.objectIds),
        inArray(initiativeProject.initiativeId, operation.associationIds),
      ),
    );
  const existingKeys = new Set(existing.map((edge) => edgeKey(edge.projectId, edge.initiativeId)));
  const changed = command.objectIds.flatMap((objectId) =>
    operation.associationIds.flatMap((relatedId) => {
      const existed = existingKeys.has(edgeKey(objectId, relatedId));
      return existed === shouldExist ? [] : [{ objectId, relatedId, existed }];
    }),
  );
  for (const batch of chunkItems(changed)) {
    if (shouldExist) {
      const inserted = await tx
        .insert(initiativeProject)
        .values(
          batch.map((edge) => ({
            organizationId: orgId,
            projectId: edge.objectId,
            initiativeId: edge.relatedId,
          })),
        )
        .onConflictDoNothing()
        .returning({ projectId: initiativeProject.projectId });
      if (inserted.length !== batch.length) {
        throw new ConflictError('Initiative associations changed concurrently');
      }
    } else {
      const deleted = await tx
        .delete(initiativeProject)
        .where(
          and(
            eq(initiativeProject.organizationId, orgId),
            or(
              ...batch.map((edge) =>
                and(
                  eq(initiativeProject.projectId, edge.objectId),
                  eq(initiativeProject.initiativeId, edge.relatedId),
                ),
              ),
            ),
          ),
        )
        .returning({ projectId: initiativeProject.projectId });
      if (deleted.length !== batch.length) {
        throw new ConflictError('Initiative associations changed concurrently');
      }
    }
  }
  for (const edge of changed) {
    entries.push({
      kind: 'relation',
      objectId: edge.objectId,
      relation: 'initiative',
      relatedId: edge.relatedId,
      before: edge.existed,
      after: shouldExist,
    });
    audit.push({
      kind: 'project_contributes_to',
      from: edge.objectId,
      to: edge.relatedId,
      linked: shouldExist,
    });
  }
}

/** Execute a forward label or initiative association command inside a transaction. */
export async function applyForwardAssociation(input: ForwardAssociationInput): Promise<void> {
  if (input.operation.association === 'label') {
    await applyForwardLabelAssociation(input);
    return;
  }
  await applyForwardInitiativeAssociation(input);
}
