/**
 * `@docket/api` — Pre-transaction preparation and validation for task expansion.
 *
 * Loads visible context, template defaults, and attached resources, runs the AI
 * task-expansion synthesizer inside usage tracking, and validates every referenced
 * assignee, project, date, label, and endpoint task before opening a write lock.
 */
import {
  constrainTaskExpansion,
  type TaskExpansionInput,
  type TaskExpansionResult,
} from '@docket/athena/task-expansion';
import { actor, db, project, task, template } from '@docket/db';
import { TaskTemplateDraft } from '@docket/work/template-contract';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { getContainer } from '../../container';
import { NotFoundError, ValidationError } from '../../error';
import { guardsInOrder } from '../../lib/guards-in-order';
import {
  applyExclusivity,
  labelsForSubject,
  resolveAttachedLabels,
  resolveLabelSet,
  type LabelRefRow,
  type ResolvedLabel,
} from '../../lib/labels';
import { dayOf } from '../../lib/task-window';
import { visibleTemplateWhere } from '../../lib/templates/visibility';
import { withAiUsage } from '../../services/usage-cost/direct-calls';
import { loadTaskExpansionResources } from '../task-expansion-resources';
import {
  assertRefInOrg,
  assertTaskCapability,
  buildTaskViewFilter,
  loadTask,
  type TaskRow,
} from '../task-helpers';

/** Template defaults extracted from the task's attached template, if any. */
interface ExpansionTemplateDefaults {
  readonly templateDescription: string | undefined;
  readonly templatePriority: z.infer<typeof TaskTemplateDraft>['priority'] | undefined;
  readonly templateLabels: LabelRefRow[];
}

/** Input to {@link prepareTaskExpansion}. */
export interface PrepareTaskExpansionInput {
  readonly orgId: string;
  readonly actorId: string;
  readonly userId: string | null;
  readonly taskId: string;
}

/** Validated expansion snapshot and resolved targets ready for the write transaction. */
export interface PreparedTaskExpansion {
  readonly before: TaskRow;
  readonly labels: LabelRefRow[];
  readonly expansion: TaskExpansionResult;
  readonly expandedLabels: ResolvedLabel[] | undefined;
  readonly endpointIds: string[];
}

async function loadAvailableExpansionTasks(
  orgId: string,
  actorId: string,
  taskId: string,
): Promise<TaskExpansionInput['availableTasks']> {
  const canView = await buildTaskViewFilter(orgId, actorId);
  const rows = await db
    .select({
      id: task.id,
      title: task.title,
      teamId: task.teamId,
      projectId: task.projectId,
      programId: task.programId,
      visibility: task.visibility,
    })
    .from(task)
    .where(and(eq(task.organizationId, orgId), isNull(task.archivedAt)))
    .orderBy(desc(task.updatedAt), desc(task.id))
    .limit(100);
  return rows
    .filter((candidate) => candidate.id !== taskId && canView(candidate))
    .map(({ id, title }) => ({ id, title }));
}

async function loadExpansionTemplateDefaults(
  orgId: string,
  actorId: string,
  templateId: string | null,
): Promise<ExpansionTemplateDefaults> {
  if (templateId === null) {
    return { templateDescription: undefined, templatePriority: undefined, templateLabels: [] };
  }
  const templateRows = await db
    .select({ payload: template.payload })
    .from(template)
    .where(visibleTemplateWhere(orgId, actorId, { id: templateId, targetType: 'task' }))
    .limit(1);
  if (!templateRows[0]) throw new NotFoundError('Template not found');

  const parsedTemplate = TaskTemplateDraft.safeParse(templateRows[0].payload);
  const taskTemplate = parsedTemplate.success ? parsedTemplate.data : null;
  const templateLabelIds = taskTemplate?.labelIds ?? [];
  const templateLabels = applyExclusivity(await resolveAttachedLabels(orgId, templateLabelIds));
  return {
    templateDescription: taskTemplate?.description,
    templatePriority: taskTemplate?.priority,
    templateLabels,
  };
}

function buildExpansionInput(
  before: TaskRow,
  labels: readonly LabelRefRow[],
  defaults: ExpansionTemplateDefaults,
  availableTasks: TaskExpansionInput['availableTasks'],
  resources: TaskExpansionInput['resources'],
): TaskExpansionInput {
  return {
    taskId: before.id,
    title: before.title,
    description: before.description,
    templateDescription: defaults.templateDescription,
    explicit: {
      priority: before.priority === 'none' ? undefined : before.priority,
      assigneeId: before.assigneeId,
      projectId: before.projectId,
      dueDate: dayOf(before.dueDate),
      startDate: dayOf(before.startDate),
      estimateMinutes: before.estimateMinutes,
      labelIds: labels.length === 0 ? undefined : labels.map((item) => item.id),
    },
    templateDefaults: {
      ...(defaults.templatePriority !== undefined ? { priority: defaults.templatePriority } : {}),
      ...(defaults.templateLabels.length > 0
        ? { labelIds: defaults.templateLabels.map((item) => item.id) }
        : {}),
    },
    availableTasks,
    resources,
  };
}

async function validateExpandedOutputs(
  orgId: string,
  actorId: string,
  before: TaskRow,
  expansion: TaskExpansionResult,
): Promise<{
  readonly expandedLabels: ResolvedLabel[] | undefined;
  readonly endpointIds: string[];
}> {
  await assertRefInOrg(actor, orgId, expansion.patch.assigneeId, 'Assignee not found');
  await assertRefInOrg(project, orgId, expansion.patch.projectId, 'Project not found');
  for (const field of ['startDate', 'dueDate'] as const) {
    const date = expansion.patch[field];
    if (date !== undefined && !z.iso.date().safeParse(date).success) {
      throw new ValidationError([{ message: 'Expansion returned an invalid date', path: [field] }]);
    }
  }
  if (expansion.patch.assigneeId !== undefined) {
    await assertTaskCapability(orgId, actorId, before, 'assign');
  }
  const expandedLabels =
    expansion.patch.labelIds === undefined
      ? undefined
      : await resolveLabelSet(orgId, expansion.patch.labelIds, { teamId: before.teamId });

  const endpointIds = [
    ...new Set([
      ...expansion.dependencies.flatMap((edge) => [edge.blockingTaskId, edge.blockedTaskId]),
      ...expansion.relatedTaskIds,
    ]),
  ].sort();
  const endpoints =
    endpointIds.length === 0
      ? []
      : await db
          .select()
          .from(task)
          .where(
            and(
              eq(task.organizationId, orgId),
              isNull(task.archivedAt),
              inArray(task.id, endpointIds),
            ),
          );
  if (endpoints.length !== endpointIds.length) throw new NotFoundError('Task not found');
  await guardsInOrder(
    endpoints.map((endpoint) => assertTaskCapability(orgId, actorId, endpoint, 'contribute')),
  );

  return { expandedLabels, endpointIds };
}

/**
 * Load expansion context, invoke the AI synthesizer, and validate all referenced entities.
 *
 * @param input - Caller context and target task id.
 * @returns The pre-expansion snapshot and validated expansion output.
 */
export async function prepareTaskExpansion(
  input: PrepareTaskExpansionInput,
): Promise<PreparedTaskExpansion> {
  const { orgId, actorId, userId, taskId } = input;
  const before = await loadTask(orgId, taskId);
  await assertTaskCapability(orgId, actorId, before, 'contribute');

  const [availableTasks, templateDefaults, labels, resources] = await Promise.all([
    loadAvailableExpansionTasks(orgId, actorId, taskId),
    loadExpansionTemplateDefaults(orgId, actorId, before.templateId),
    labelsForSubject('task', orgId, before.id),
    loadTaskExpansionResources(orgId, actorId, before.id),
  ]);

  const expansionInput = buildExpansionInput(
    before,
    labels,
    templateDefaults,
    availableTasks,
    resources,
  );
  // The provider adapter constrains its own response, but this second boundary is intentional:
  // a runtime replacement must not gain permission to invent a source merely by bypassing it.
  const expansion = constrainTaskExpansion(
    expansionInput,
    await withAiUsage({ source: 'task_expansion', userId, organizationId: orgId }, () =>
      getContainer().taskExpander.expandTask(expansionInput),
    ),
  );

  const { expandedLabels, endpointIds } = await validateExpandedOutputs(
    orgId,
    actorId,
    before,
    expansion,
  );
  return { before, labels, expansion, expandedLabels, endpointIds };
}
