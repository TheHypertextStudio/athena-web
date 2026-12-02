/**
 * Batch edge application during object command replay.
 */
import {
  initiativeProject,
  projectDependency,
  projectLabel,
  taskDependency,
  taskLabel,
} from '@docket/db';
import { and, eq, or } from 'drizzle-orm';

import type { ObjectCommandRelationReceiptEntry } from '../../contracts/object-command';
import type { Tx } from '../../services/object-command-targets';

import { projectCycleWouldClose, taskCycleWouldClose } from './persistence';
import { replayRelationKey } from './replay-relation-facts';
import { chunkItems, type ObjectKind, type ReplayDirection } from './shared';

/** Input for applying verified relation entries during command replay. */
export interface ApplyReplayRelationsInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly objectKind: ObjectKind;
  readonly direction: ReplayDirection;
  readonly entries: readonly ObjectCommandRelationReceiptEntry[];
  readonly conflicting: Set<string>;
}

interface ReturnedEdge {
  readonly objectId: string;
  readonly relatedId: string;
}

type FinishRelationBatch = (
  attempted: readonly ObjectCommandRelationReceiptEntry[],
  returnedKeys: ReadonlySet<string>,
) => void;

async function applyTaskLabelBatch(
  tx: Tx,
  orgId: string,
  action: 'add' | 'remove',
  batch: readonly ObjectCommandRelationReceiptEntry[],
): Promise<readonly ReturnedEdge[]> {
  if (action === 'add') {
    return tx
      .insert(taskLabel)
      .values(
        batch.map((entry) => ({
          organizationId: orgId,
          taskId: entry.objectId,
          labelId: entry.relatedId,
        })),
      )
      .onConflictDoNothing()
      .returning({ objectId: taskLabel.taskId, relatedId: taskLabel.labelId });
  }
  return tx
    .delete(taskLabel)
    .where(
      and(
        eq(taskLabel.organizationId, orgId),
        or(
          ...batch.map((entry) =>
            and(eq(taskLabel.taskId, entry.objectId), eq(taskLabel.labelId, entry.relatedId)),
          ),
        ),
      ),
    )
    .returning({ objectId: taskLabel.taskId, relatedId: taskLabel.labelId });
}

async function applyProjectLabelBatch(
  tx: Tx,
  orgId: string,
  action: 'add' | 'remove',
  batch: readonly ObjectCommandRelationReceiptEntry[],
): Promise<readonly ReturnedEdge[]> {
  if (action === 'add') {
    return tx
      .insert(projectLabel)
      .values(
        batch.map((entry) => ({
          organizationId: orgId,
          projectId: entry.objectId,
          labelId: entry.relatedId,
        })),
      )
      .onConflictDoNothing()
      .returning({ objectId: projectLabel.projectId, relatedId: projectLabel.labelId });
  }
  return tx
    .delete(projectLabel)
    .where(
      and(
        eq(projectLabel.organizationId, orgId),
        or(
          ...batch.map((entry) =>
            and(
              eq(projectLabel.projectId, entry.objectId),
              eq(projectLabel.labelId, entry.relatedId),
            ),
          ),
        ),
      ),
    )
    .returning({ objectId: projectLabel.projectId, relatedId: projectLabel.labelId });
}

async function applyInitiativeBatch(
  tx: Tx,
  orgId: string,
  action: 'add' | 'remove',
  batch: readonly ObjectCommandRelationReceiptEntry[],
): Promise<readonly ReturnedEdge[]> {
  if (action === 'add') {
    return tx
      .insert(initiativeProject)
      .values(
        batch.map((entry) => ({
          organizationId: orgId,
          projectId: entry.objectId,
          initiativeId: entry.relatedId,
        })),
      )
      .onConflictDoNothing()
      .returning({
        objectId: initiativeProject.projectId,
        relatedId: initiativeProject.initiativeId,
      });
  }
  return tx
    .delete(initiativeProject)
    .where(
      and(
        eq(initiativeProject.organizationId, orgId),
        or(
          ...batch.map((entry) =>
            and(
              eq(initiativeProject.projectId, entry.objectId),
              eq(initiativeProject.initiativeId, entry.relatedId),
            ),
          ),
        ),
      ),
    )
    .returning({
      objectId: initiativeProject.projectId,
      relatedId: initiativeProject.initiativeId,
    });
}

async function applyTaskDependencyBatch(
  tx: Tx,
  orgId: string,
  action: 'add' | 'remove',
  batch: readonly ObjectCommandRelationReceiptEntry[],
): Promise<readonly ReturnedEdge[]> {
  if (action === 'add') {
    return tx
      .insert(taskDependency)
      .values(
        batch.map((entry) => ({
          organizationId: orgId,
          blockingTaskId: entry.objectId,
          blockedTaskId: entry.relatedId,
        })),
      )
      .onConflictDoNothing()
      .returning({
        objectId: taskDependency.blockingTaskId,
        relatedId: taskDependency.blockedTaskId,
      });
  }
  return tx
    .delete(taskDependency)
    .where(
      and(
        eq(taskDependency.organizationId, orgId),
        or(
          ...batch.map((entry) =>
            and(
              eq(taskDependency.blockingTaskId, entry.objectId),
              eq(taskDependency.blockedTaskId, entry.relatedId),
            ),
          ),
        ),
      ),
    )
    .returning({
      objectId: taskDependency.blockingTaskId,
      relatedId: taskDependency.blockedTaskId,
    });
}

async function applyProjectDependencyBatch(
  tx: Tx,
  orgId: string,
  action: 'add' | 'remove',
  batch: readonly ObjectCommandRelationReceiptEntry[],
): Promise<readonly ReturnedEdge[]> {
  if (action === 'add') {
    return tx
      .insert(projectDependency)
      .values(
        batch.map((entry) => ({
          organizationId: orgId,
          blockingProjectId: entry.objectId,
          blockedProjectId: entry.relatedId,
        })),
      )
      .onConflictDoNothing()
      .returning({
        objectId: projectDependency.blockingProjectId,
        relatedId: projectDependency.blockedProjectId,
      });
  }
  return tx
    .delete(projectDependency)
    .where(
      and(
        eq(projectDependency.organizationId, orgId),
        or(
          ...batch.map((entry) =>
            and(
              eq(projectDependency.blockingProjectId, entry.objectId),
              eq(projectDependency.blockedProjectId, entry.relatedId),
            ),
          ),
        ),
      ),
    )
    .returning({
      objectId: projectDependency.blockingProjectId,
      relatedId: projectDependency.blockedProjectId,
    });
}

interface ApplyReplayDependencyActionInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly objectKind: ObjectKind;
  readonly action: 'add' | 'remove';
  readonly entries: readonly ObjectCommandRelationReceiptEntry[];
  readonly conflicting: Set<string>;
  readonly finish: FinishRelationBatch;
}

async function applyReplayDependencyAction(input: ApplyReplayDependencyActionInput): Promise<void> {
  const { tx, orgId, objectKind, action, entries, conflicting, finish } = input;
  const validDependencies: ObjectCommandRelationReceiptEntry[] = [];
  for (const entry of entries) {
    const closesCycle =
      action === 'add' &&
      (objectKind === 'task'
        ? await taskCycleWouldClose(tx, orgId, entry.objectId, entry.relatedId)
        : await projectCycleWouldClose(tx, orgId, entry.objectId, entry.relatedId));
    if (closesCycle) conflicting.add(entry.objectId);
    else validDependencies.push(entry);
  }
  for (const batch of chunkItems(validDependencies)) {
    const returned =
      objectKind === 'task'
        ? await applyTaskDependencyBatch(tx, orgId, action, batch)
        : await applyProjectDependencyBatch(tx, orgId, action, batch);
    finish(batch, new Set(returned.map((row) => `dependency:${row.objectId}:${row.relatedId}`)));
  }
}

/** Apply relation receipt entries in batches, recording conflicts on concurrent changes or cycles. */
export async function applyReplayRelationEntries(
  input: ApplyReplayRelationsInput,
): Promise<ObjectCommandRelationReceiptEntry[]> {
  const { tx, orgId, objectKind, direction, entries, conflicting } = input;
  const successfulKeys = new Set<string>();
  const groups = new Map<string, ObjectCommandRelationReceiptEntry[]>();
  for (const entry of entries) {
    const shouldExist = direction === 'undo' ? entry.before : entry.after;
    const key = `${entry.relation}:${shouldExist ? 'add' : 'remove'}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const finish: FinishRelationBatch = (attempted, returnedKeys) => {
    for (const entry of attempted) {
      const key = replayRelationKey(entry);
      if (returnedKeys.has(key)) successfulKeys.add(key);
      else conflicting.add(entry.objectId);
    }
  };

  for (const action of ['add', 'remove'] as const) {
    for (const batch of chunkItems(groups.get(`label:${action}`) ?? [])) {
      const returned =
        objectKind === 'task'
          ? await applyTaskLabelBatch(tx, orgId, action, batch)
          : await applyProjectLabelBatch(tx, orgId, action, batch);
      finish(batch, new Set(returned.map((row) => `label:${row.objectId}:${row.relatedId}`)));
    }
    for (const batch of chunkItems(groups.get(`initiative:${action}`) ?? [])) {
      const returned = await applyInitiativeBatch(tx, orgId, action, batch);
      finish(batch, new Set(returned.map((row) => `initiative:${row.objectId}:${row.relatedId}`)));
    }
    await applyReplayDependencyAction({
      tx,
      orgId,
      objectKind,
      action,
      entries: groups.get(`dependency:${action}`) ?? [],
      conflicting,
      finish,
    });
  }
  return entries.filter((entry) => successfulKeys.has(replayRelationKey(entry)));
}
