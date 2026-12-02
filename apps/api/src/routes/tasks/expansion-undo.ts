/**
 * `@docket/api` — Undo workflow for task description expansion.
 *
 * Verifies undo-token ownership and subject linkage, executes an atomic change-set
 * reversal, records audit entries, and refreshes search and activity streams.
 */
import { changeSet, changeSetEntry, db, label, task } from '@docket/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import type { ActorCtx } from '../../context';
import { NotFoundError } from '../../error';
import { insertAuditEvents } from '../../lib/provenance/audit-events';
import { workScheduleUndoAccess } from '../../lib/recurrence/work-schedule-undo-access';
import {
  announceTaskChanges,
  diffTaskFields,
  resolveTaskChangeLabels,
  taskActivityRows,
} from '../../lib/task-audit';
import { undoChangeSetAtomically } from '../../mcp/change-set';
import { assertTaskCapability, loadTask, type TaskRow } from '../task-helpers';

import { enqueueTaskSearchIndex } from './detail-loader';

type ChangeSetEntryRow = typeof changeSetEntry.$inferSelect;
type ActivityChange = Awaited<ReturnType<typeof resolveTaskChangeLabels>>[number];

/** Input to {@link undoTaskExpansion}. */
export interface UndoTaskExpansionInput {
  readonly caller: ActorCtx;
  readonly taskId: string;
  readonly undoToken: string;
}

function isEntryTiedToTask(entry: ChangeSetEntryRow, taskId: string): boolean {
  const fields =
    entry.entityKind === 'task' || entry.entityKind === 'task_labels'
      ? [entry.entityId, entry.before?.['parentTaskId'], entry.after?.['parentTaskId']]
      : [entry.before?.['from'], entry.before?.['to'], entry.after?.['from'], entry.after?.['to']];
  return fields.includes(taskId);
}

async function resolveUndoLabelNames(
  orgId: string,
  entries: readonly ChangeSetEntryRow[],
): Promise<Map<string, string>> {
  const labelIds = [
    ...new Set(
      entries.flatMap((entry) =>
        entry.entityKind !== 'task_labels'
          ? []
          : [entry.before?.['labelIds'], entry.after?.['labelIds']].flatMap((ids) =>
              Array.isArray(ids)
                ? ids.filter((labelId): labelId is string => typeof labelId === 'string')
                : [],
            ),
      ),
    ),
  ];
  if (labelIds.length === 0) return new Map();
  const rows = await db
    .select({ id: label.id, name: label.name })
    .from(label)
    .where(and(eq(label.organizationId, orgId), inArray(label.id, labelIds)));
  return new Map(rows.map((row) => [row.id, row.name]));
}

function labelNamesFor(ids: unknown, undoLabelNames: ReadonlyMap<string, string>): string | null {
  if (!Array.isArray(ids)) return null;
  const joined = ids
    .filter((labelId): labelId is string => typeof labelId === 'string')
    .map((labelId) => undoLabelNames.get(labelId) ?? 'Unknown')
    .join(', ');
  return joined || null;
}

function buildUndoEntryActivityChanges(
  entries: readonly ChangeSetEntryRow[],
  undoLabelNames: ReadonlyMap<string, string>,
): ActivityChange[] {
  const changes: ActivityChange[] = [];
  for (const entry of entries) {
    if (entry.entityKind === 'task' && entry.op === 'create') {
      const title =
        typeof entry.after?.['title'] === 'string' ? entry.after['title'] : entry.entityId;
      changes.push({ field: 'subtask', label: 'Subtask', from: title, to: null });
      continue;
    }
    if (entry.entityKind === 'blocks') {
      changes.push({ field: 'dependency', label: 'Dependency', from: 'Added', to: 'Removed' });
      continue;
    }
    if (entry.entityKind === 'related_task') {
      changes.push({
        field: 'relatedTask',
        label: 'Related task',
        from: 'Added',
        to: 'Removed',
      });
      continue;
    }
    if (entry.entityKind === 'task_labels') {
      changes.push({
        field: 'labels',
        label: 'Labels',
        from: labelNamesFor(entry.after?.['labelIds'], undoLabelNames),
        to: labelNamesFor(entry.before?.['labelIds'], undoLabelNames),
      });
    }
  }
  return changes;
}

/**
 * Reverse a previous task-description expansion when the caller owns its unused token.
 *
 * @param input - Caller context, target task id, and undo token.
 * @returns The restored task row after undo completes.
 */
export async function undoTaskExpansion(input: UndoTaskExpansionInput): Promise<TaskRow> {
  const { caller, taskId, undoToken } = input;
  const { orgId, actorId } = caller;
  const before = await loadTask(orgId, taskId);
  await assertTaskCapability(orgId, actorId, before, 'contribute');

  const [ownedToken] = await db
    .select({ id: changeSet.id })
    .from(changeSet)
    .where(
      and(
        eq(changeSet.id, undoToken),
        eq(changeSet.organizationId, orgId),
        eq(changeSet.actorId, actorId),
        isNull(changeSet.undoneAt),
      ),
    )
    .limit(1);
  if (!ownedToken) throw new NotFoundError('Expansion undo not found');

  const undoEntries = await db
    .select()
    .from(changeSetEntry)
    .where(eq(changeSetEntry.changeSetId, undoToken));
  if (!undoEntries.some((entry) => isEntryTiedToTask(entry, taskId))) {
    throw new NotFoundError('Expansion undo not found');
  }
  const undoLabelNames = await resolveUndoLabelNames(orgId, undoEntries);

  let undoActivityChanges: ActivityChange[] = [];
  const { outcomes } = await undoChangeSetAtomically(
    orgId,
    undoToken,
    async ({ tx, entries }) => {
      const [restored] = await tx
        .select()
        .from(task)
        .where(and(eq(task.id, taskId), eq(task.organizationId, orgId), isNull(task.archivedAt)))
        .limit(1);
      if (!restored) throw new NotFoundError('Task not found');
      const changes = [
        ...(await resolveTaskChangeLabels(orgId, diffTaskFields(before, restored))),
        ...buildUndoEntryActivityChanges(entries, undoLabelNames),
        {
          field: 'expansion',
          label: 'Task definition',
          from: 'Expanded task definition',
          to: 'Restored the previous task definition',
        },
      ];
      await insertAuditEvents(
        tx,
        'undo_task_description_expansion',
        taskActivityRows({
          organizationId: orgId,
          taskId,
          title: restored.title,
          actorId,
          changes,
        }),
      );
      undoActivityChanges = changes;
    },
    workScheduleUndoAccess(caller),
  );

  const restored = await loadTask(orgId, taskId);
  await announceTaskChanges({
    organizationId: orgId,
    taskId,
    title: restored.title,
    actorId,
    changes: undoActivityChanges,
  });
  for (const outcome of outcomes) {
    if (outcome.reverted && outcome.kind === 'task') {
      await enqueueTaskSearchIndex(orgId, outcome.id);
    }
  }
  return restored;
}
