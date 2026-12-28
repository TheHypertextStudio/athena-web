/**
 * Current relation state and label catalog loader for object command replay preflight.
 */
import {
  initiative,
  initiativeProject,
  projectDependency,
  projectLabel,
  taskDependency,
  taskLabel,
} from '@docket/db';
import { and, eq, inArray } from 'drizzle-orm';

import type { ObjectCommandRelationReceiptEntry } from '../../contracts/object-command';
import { resolveLabelCatalog, type ResolvedLabel } from '../../lib/labels';
import type { Tx } from '../../services/object-command-targets';

import type { ObjectKind } from './shared';

/** Resolved label extended with its owning team identifier for replay checks. */
export type ReplayResolvedLabel = ResolvedLabel & { readonly teamId: string | null };

/** Existing relation state and label catalog facts loaded for replay preflight. */
export interface ReplayRelationFacts {
  readonly existing: ReadonlySet<string>;
  readonly targetIds: ReadonlySet<string>;
  readonly attachedLabelIdsByObject: ReadonlyMap<string, readonly string[]>;
  readonly labelsById: ReadonlyMap<string, ReplayResolvedLabel>;
}

interface LoadLabelFactsInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly objectKind: ObjectKind;
  readonly entries: readonly ObjectCommandRelationReceiptEntry[];
  readonly existing: Set<string>;
  readonly targetIds: Set<string>;
}

interface LoadInitiativeFactsInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly entries: readonly ObjectCommandRelationReceiptEntry[];
  readonly existing: Set<string>;
  readonly targetIds: Set<string>;
}

interface LoadDependencyFactsInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly objectKind: ObjectKind;
  readonly entries: readonly ObjectCommandRelationReceiptEntry[];
  readonly existing: Set<string>;
}

/** Build a stable edge identity key for a relation receipt entry. */
export function replayRelationKey(entry: ObjectCommandRelationReceiptEntry): string {
  return `${entry.relation}:${entry.objectId}:${entry.relatedId}`;
}

async function loadLabelRelationFacts(input: LoadLabelFactsInput): Promise<{
  readonly attachedLabelIdsByObject: Map<string, string[]>;
  readonly labelsById: Map<string, ResolvedLabel & { readonly teamId: string | null }>;
}> {
  const { tx, orgId, objectKind, entries, existing, targetIds } = input;
  const attachedLabelIdsByObject = new Map<string, string[]>();
  const labelsById = new Map<string, ResolvedLabel & { readonly teamId: string | null }>();
  if (entries.length === 0) return { attachedLabelIdsByObject, labelsById };

  const objectIds = [...new Set(entries.map((entry) => entry.objectId))];
  const requestedIds = new Set(entries.map((entry) => entry.relatedId));
  const attached =
    objectKind === 'task'
      ? await tx
          .select({ objectId: taskLabel.taskId, labelId: taskLabel.labelId })
          .from(taskLabel)
          .where(and(eq(taskLabel.organizationId, orgId), inArray(taskLabel.taskId, objectIds)))
      : await tx
          .select({ objectId: projectLabel.projectId, labelId: projectLabel.labelId })
          .from(projectLabel)
          .where(
            and(eq(projectLabel.organizationId, orgId), inArray(projectLabel.projectId, objectIds)),
          );
  for (const edge of attached) {
    attachedLabelIdsByObject.set(edge.objectId, [
      ...(attachedLabelIdsByObject.get(edge.objectId) ?? []),
      edge.labelId,
    ]);
    if (requestedIds.has(edge.labelId)) existing.add(`label:${edge.objectId}:${edge.labelId}`);
  }
  const catalog = await resolveLabelCatalog(
    orgId,
    [...new Set([...attached.map((edge) => edge.labelId), ...requestedIds])],
    tx,
  );
  for (const item of catalog) {
    labelsById.set(item.id, item);
    targetIds.add(`label:${item.id}`);
  }
  return { attachedLabelIdsByObject, labelsById };
}

async function loadInitiativeRelationFacts(input: LoadInitiativeFactsInput): Promise<void> {
  const { tx, orgId, entries, existing, targetIds } = input;
  if (entries.length === 0) return;
  const objectIds = [...new Set(entries.map((entry) => entry.objectId))];
  const relatedIds = [...new Set(entries.map((entry) => entry.relatedId))];
  const [targets, attached] = await Promise.all([
    tx
      .select({ id: initiative.id })
      .from(initiative)
      .where(and(eq(initiative.organizationId, orgId), inArray(initiative.id, relatedIds))),
    tx
      .select({
        objectId: initiativeProject.projectId,
        relatedId: initiativeProject.initiativeId,
      })
      .from(initiativeProject)
      .where(
        and(
          eq(initiativeProject.organizationId, orgId),
          inArray(initiativeProject.projectId, objectIds),
          inArray(initiativeProject.initiativeId, relatedIds),
        ),
      ),
  ]);
  for (const row of targets) targetIds.add(`initiative:${row.id}`);
  for (const edge of attached) existing.add(`initiative:${edge.objectId}:${edge.relatedId}`);
}

async function loadDependencyRelationFacts(input: LoadDependencyFactsInput): Promise<void> {
  const { tx, orgId, objectKind, entries, existing } = input;
  if (entries.length === 0) return;
  const objectIds = [...new Set(entries.map((entry) => entry.objectId))];
  const relatedIds = [...new Set(entries.map((entry) => entry.relatedId))];
  const attached =
    objectKind === 'task'
      ? await tx
          .select({
            objectId: taskDependency.blockingTaskId,
            relatedId: taskDependency.blockedTaskId,
          })
          .from(taskDependency)
          .where(
            and(
              eq(taskDependency.organizationId, orgId),
              inArray(taskDependency.blockingTaskId, objectIds),
              inArray(taskDependency.blockedTaskId, relatedIds),
            ),
          )
      : await tx
          .select({
            objectId: projectDependency.blockingProjectId,
            relatedId: projectDependency.blockedProjectId,
          })
          .from(projectDependency)
          .where(
            and(
              eq(projectDependency.organizationId, orgId),
              inArray(projectDependency.blockingProjectId, objectIds),
              inArray(projectDependency.blockedProjectId, relatedIds),
            ),
          );
  for (const edge of attached) existing.add(`dependency:${edge.objectId}:${edge.relatedId}`);
}

/** Load current relation membership and target existence for replay preflight. */
export async function loadReplayRelationFacts(
  tx: Tx,
  orgId: string,
  objectKind: ObjectKind,
  entries: readonly ObjectCommandRelationReceiptEntry[],
): Promise<ReplayRelationFacts> {
  const existing = new Set<string>();
  const targetIds = new Set<string>();
  const { attachedLabelIdsByObject, labelsById } = await loadLabelRelationFacts({
    tx,
    orgId,
    objectKind,
    entries: entries.filter((entry) => entry.relation === 'label'),
    existing,
    targetIds,
  });
  await loadInitiativeRelationFacts({
    tx,
    orgId,
    entries: entries.filter((entry) => entry.relation === 'initiative'),
    existing,
    targetIds,
  });
  await loadDependencyRelationFacts({
    tx,
    orgId,
    objectKind,
    entries: entries.filter((entry) => entry.relation === 'dependency'),
    existing,
  });
  return { existing, targetIds, attachedLabelIdsByObject, labelsById };
}
