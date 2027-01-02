/**
 * Forward dependency edge command executor for Task and Project commands.
 */
import { project, projectDependency, task, taskDependency } from '@docket/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import type { ObjectCommandIn } from '../../contracts/object-command';
import { ConflictError, NotFoundError } from '../../error';
import type { RecordedChange } from '../../mcp/change-set';
import type { Tx } from '../../services/object-command-targets';

import { projectCycleWouldClose, taskCycleWouldClose } from './persistence';
import { ownedValidation, type CommandEntry, type ObjectKind } from './shared';

/** Dependency operation payload on a forward command. */
export type ForwardDependencyOp = Extract<
  ObjectCommandIn['operation'],
  { type: 'add_dependency' | 'remove_dependency' }
>;

/** Inputs for executing a forward dependency operation. */
export interface ForwardDependencyInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly command: ObjectCommandIn;
  readonly operation: ForwardDependencyOp;
  readonly entries: CommandEntry[];
  readonly audit: RecordedChange[];
}

async function assertDependencyEndpoints(
  tx: Tx,
  orgId: string,
  command: ObjectCommandIn,
  operation: ForwardDependencyOp,
): Promise<void> {
  if (operation.blockingId === operation.blockedId) {
    throw ownedValidation('An object cannot depend on itself');
  }
  const endpointIds = [operation.blockingId, operation.blockedId];
  const selectedIds = new Set<string>(command.objectIds as readonly string[]);
  if (
    selectedIds.size !== new Set(endpointIds).size ||
    endpointIds.some((id) => !selectedIds.has(id))
  ) {
    throw ownedValidation('Dependency endpoints must match the selected objects');
  }
  const endpointRows =
    command.objectKind === 'task'
      ? await tx
          .select({ id: task.id })
          .from(task)
          .where(
            and(
              eq(task.organizationId, orgId),
              inArray(task.id, endpointIds),
              isNull(task.archivedAt),
            ),
          )
      : await tx
          .select({ id: project.id })
          .from(project)
          .where(
            and(
              eq(project.organizationId, orgId),
              inArray(project.id, endpointIds),
              isNull(project.archivedAt),
            ),
          );
  if (endpointRows.length !== 2) {
    throw new NotFoundError(`${command.objectKind === 'task' ? 'Task' : 'Project'} not found`);
  }
}

async function insertDependencyEdge(
  tx: Tx,
  orgId: string,
  objectKind: ObjectKind,
  operation: ForwardDependencyOp,
): Promise<void> {
  const closesCycle =
    objectKind === 'task'
      ? await taskCycleWouldClose(tx, orgId, operation.blockingId, operation.blockedId)
      : await projectCycleWouldClose(tx, orgId, operation.blockingId, operation.blockedId);
  if (closesCycle) throw new ConflictError('Dependency would contain a cycle', 'dependency_cycle');
  if (objectKind === 'task') {
    await tx.insert(taskDependency).values({
      organizationId: orgId,
      blockingTaskId: operation.blockingId,
      blockedTaskId: operation.blockedId,
    });
    return;
  }
  await tx.insert(projectDependency).values({
    organizationId: orgId,
    blockingProjectId: operation.blockingId,
    blockedProjectId: operation.blockedId,
  });
}

async function applyDependencyEdgeWrite(
  tx: Tx,
  orgId: string,
  objectKind: ObjectKind,
  operation: ForwardDependencyOp,
): Promise<void> {
  const shouldExist = operation.type === 'add_dependency';
  const table = objectKind === 'task' ? taskDependency : projectDependency;
  const blocking =
    objectKind === 'task' ? taskDependency.blockingTaskId : projectDependency.blockingProjectId;
  const blocked =
    objectKind === 'task' ? taskDependency.blockedTaskId : projectDependency.blockedProjectId;
  const existing = await tx
    .select()
    .from(table)
    .where(
      and(
        eq(table.organizationId, orgId),
        eq(blocking, operation.blockingId),
        eq(blocked, operation.blockedId),
      ),
    )
    .limit(1);
  if (shouldExist && existing[0])
    throw new ConflictError('Dependency edge already exists', 'already_done');
  if (!shouldExist && !existing[0]) throw new NotFoundError('Dependency edge not found');

  if (shouldExist) {
    await insertDependencyEdge(tx, orgId, objectKind, operation);
    return;
  }
  await tx
    .delete(table)
    .where(and(eq(blocking, operation.blockingId), eq(blocked, operation.blockedId)));
}

/** Execute a forward add-dependency or remove-dependency command inside a transaction. */
export async function applyForwardDependency(input: ForwardDependencyInput): Promise<void> {
  const { tx, orgId, command, operation, entries, audit } = input;
  await assertDependencyEndpoints(tx, orgId, command, operation);
  await applyDependencyEdgeWrite(tx, orgId, command.objectKind, operation);
  const shouldExist = operation.type === 'add_dependency';
  entries.push({
    kind: 'relation',
    objectId: operation.blockingId,
    relation: 'dependency',
    relatedId: operation.blockedId,
    before: !shouldExist,
    after: shouldExist,
  });
  audit.push({
    kind: command.objectKind === 'task' ? 'blocks' : 'project_blocks',
    from: operation.blockingId,
    to: operation.blockedId,
    linked: shouldExist,
  });
}
