/**
 * `@docket/api` — Activity-entry construction for task description expansion.
 */
import { resourceChange } from '../../content/resource-activity';
import type { TaskExpansionResult } from '@docket/athena/task-expansion';

import type { LabelRefRow } from '../../lib/labels';
import { diffTaskFields, resolveTaskChangeLabels } from '../../lib/task-audit';
import type { TaskRow } from '../task-helpers';

/** A resolved task activity change row ready for audit insertion and stream announcement. */
export type ExpansionActivityChange = Awaited<ReturnType<typeof resolveTaskChangeLabels>>[number];

type ExpansionDependency = TaskExpansionResult['dependencies'][number];

/** Input to {@link buildExpansionActivityChanges}. */
export interface BuildExpansionActivityInput {
  readonly orgId: string;
  readonly lockedBefore: TaskRow;
  readonly updated: TaskRow;
  readonly labels: readonly LabelRefRow[];
  readonly expandedLabels: readonly LabelRefRow[] | undefined;
  readonly createdSubtasks: readonly TaskRow[];
  readonly lockedTasks: readonly TaskRow[];
  readonly insertedDependencies: readonly ExpansionDependency[];
  readonly insertedRelatedTaskIds: readonly string[];
  readonly resourceUrls: readonly string[];
  readonly undoToken: string | null;
}

function appendResourceAndExpansionSummary(
  activityChanges: ExpansionActivityChange[],
  lockedBefore: TaskRow,
  updated: TaskRow,
  resourceUrls: readonly string[],
  undoToken: string | null,
): void {
  for (const resourceUrl of resourceUrls) {
    if (
      (lockedBefore.description ?? '').includes(resourceUrl) ||
      !updated.description?.includes(resourceUrl)
    ) {
      continue;
    }
    activityChanges.push(resourceChange('url', null, resourceUrl));
  }
  if (undoToken !== null) {
    activityChanges.push({
      field: 'expansion',
      label: 'Task definition',
      from: null,
      to: 'Expanded the description and connected context',
    });
  }
}

/**
 * Build human-readable activity changes describing everything a task expansion altered.
 *
 * @param input - Pre/post task rows, label sets, created subtasks, edges, and undo token.
 * @returns Activity change entries for audit logging and live stream announcements.
 */
export async function buildExpansionActivityChanges(
  input: BuildExpansionActivityInput,
): Promise<ExpansionActivityChange[]> {
  const activityChanges = await resolveTaskChangeLabels(
    input.orgId,
    diffTaskFields(input.lockedBefore, input.updated),
  );
  if (input.expandedLabels !== undefined) {
    activityChanges.push({
      field: 'labels',
      label: 'Labels',
      from: input.labels.map((item) => item.name).join(', ') || null,
      to: input.expandedLabels.map((item) => item.name).join(', ') || null,
    });
  }
  for (const child of input.createdSubtasks) {
    activityChanges.push({ field: 'subtask', label: 'Subtask', from: null, to: child.title });
  }
  const titleByTaskId = new Map(input.lockedTasks.map((endpoint) => [endpoint.id, endpoint.title]));
  for (const dependency of input.insertedDependencies) {
    const blocking = titleByTaskId.get(dependency.blockingTaskId) ?? dependency.blockingTaskId;
    const blocked = titleByTaskId.get(dependency.blockedTaskId) ?? dependency.blockedTaskId;
    activityChanges.push({
      field: 'dependency',
      label: 'Dependency',
      from: null,
      to: `${blocking} blocks ${blocked}`,
    });
  }
  for (const relatedTaskId of input.insertedRelatedTaskIds) {
    activityChanges.push({
      field: 'relatedTask',
      label: 'Related task',
      from: null,
      to: titleByTaskId.get(relatedTaskId) ?? relatedTaskId,
    });
  }
  appendResourceAndExpansionSummary(
    activityChanges,
    input.lockedBefore,
    input.updated,
    input.resourceUrls,
    input.undoToken,
  );
  return activityChanges;
}
