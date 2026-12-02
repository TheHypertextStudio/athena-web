/**
 * `@docket/api` — phase-7 write-back: create opted-in native tasks and push dirty linked edits.
 */
import { createHash } from 'node:crypto';

import { and, eq, gt, inArray, isNotNull } from 'drizzle-orm';
import { db, label, task, taskDependency, taskLabel } from '@docket/db';
import { ConnectorConfig } from '@docket/connections/integration-contract';
import type {
  ExternalWorkflowState,
  WorkGraphConnector,
  WorkItemPushFields,
} from '@docket/integrations';

import { externalActorReverseMap } from '../integration-identity';
import { type IntegrationRow } from '../integration-provider';

import { categoryOfKey, teamStatuses } from './helpers';
import type { GraphApplyContext, TaskRow } from './types';

type GetExternalStates = (externalTeamId: string) => Promise<readonly ExternalWorkflowState[]>;

interface NativeDependencyResolution {
  externalByTask: Map<string, string>;
  dependenciesByTask: Map<string, string[]>;
  unresolvedDependencies: Set<string>;
  blockingTasksWithAnyEdge: Set<string>;
}

interface CreateNativeTaskInput {
  ctx: GraphApplyContext;
  connector: WorkGraphConnector;
  nativeTask: TaskRow;
  externalTeamId: string;
  reverseActors: ReadonlyMap<string, string>;
  labelsByTask: ReadonlyMap<string, string[]>;
  getExternalStates: GetExternalStates;
}

interface DirtyTaskRelations {
  reverseActors: ReadonlyMap<string, string>;
  parentExternalById: ReadonlyMap<string, string>;
  blockingExternalByTask: ReadonlyMap<string, string[]>;
  unresolvedBlockingTasks: ReadonlySet<string>;
  labelsByTask: ReadonlyMap<string, string[]>;
}

function stableExternalIssueId(integrationId: string, taskId: string): string {
  const bytes = createHash('sha256').update(`${integrationId}:${taskId}`).digest().subarray(0, 16);
  bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x50, 6);
  bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function createExternalStateCache(connector: WorkGraphConnector): GetExternalStates {
  const cache = new Map<string, readonly ExternalWorkflowState[]>();
  return async (externalTeamId: string) => {
    const cached = cache.get(externalTeamId);
    if (cached) return cached;
    const fetched = await connector.listTeamStates(externalTeamId);
    cache.set(externalTeamId, fetched);
    return fetched;
  };
}

async function loadMirroredLabelsByTask(
  taskIds: readonly string[],
  integrationId: string,
): Promise<Map<string, string[]>> {
  const links = await db
    .select({ taskId: taskLabel.taskId, externalId: label.externalId })
    .from(taskLabel)
    .innerJoin(label, eq(taskLabel.labelId, label.id))
    .where(and(inArray(taskLabel.taskId, taskIds), eq(label.sourceIntegrationId, integrationId)));
  const labelsByTask = new Map<string, string[]>();
  for (const link of links) {
    if (!link.externalId) continue;
    const list = labelsByTask.get(link.taskId) ?? [];
    list.push(link.externalId);
    labelsByTask.set(link.taskId, list);
  }
  return labelsByTask;
}

async function resolveExternalStateId(
  ctx: GraphApplyContext,
  teamId: string,
  stateKey: string,
  externalTeamId: string,
  getExternalStates: GetExternalStates,
): Promise<string | undefined> {
  const statuses = ctx.statesByTeam.get(teamId) ?? (await teamStatuses(ctx.orgId, teamId));
  const wantCategory = categoryOfKey(statuses, stateKey);
  const extStates = await getExternalStates(externalTeamId);
  return extStates.find((state) => state.type === wantCategory)?.externalId;
}

function resolveNativeExternalTeams(
  ctx: GraphApplyContext,
  config: ConnectorConfig,
): Map<string, string | null> {
  const externalTeamByTeam = new Map<string, string | null>();
  if (config.teamMappings && config.teamMappings.length > 0) {
    for (const mapping of config.teamMappings) {
      const existing = externalTeamByTeam.get(mapping.teamId);
      // Mark ambiguous many-to-one mappings as null so native creates never pick arbitrarily.
      externalTeamByTeam.set(
        mapping.teamId,
        existing === undefined || existing === mapping.externalTeamId
          ? mapping.externalTeamId
          : null,
      );
    }
    return externalTeamByTeam;
  }
  if (config.defaultListId) {
    const teamId = ctx.resolveTeam(config.defaultListId);
    if (teamId) externalTeamByTeam.set(teamId, config.defaultListId);
  }
  return externalTeamByTeam;
}

async function createNativeTaskRemotely(input: CreateNativeTaskInput): Promise<string> {
  const {
    ctx,
    connector,
    nativeTask,
    externalTeamId,
    reverseActors,
    labelsByTask,
    getExternalStates,
  } = input;
  const stateExternalId = await resolveExternalStateId(
    ctx,
    nativeTask.teamId,
    nativeTask.state,
    externalTeamId,
    getExternalStates,
  );
  const assigneeExternalId = nativeTask.assigneeId
    ? reverseActors.get(nativeTask.assigneeId)
    : undefined;
  const push = await connector.pushWorkItem({
    kind: 'create',
    externalTeamId,
    idempotencyKey: stableExternalIssueId(ctx.integrationId, nativeTask.id),
    fields: {
      title: nativeTask.title,
      description: nativeTask.description,
      priority: nativeTask.priority,
      dueDate: nativeTask.dueDate ? nativeTask.dueDate.toISOString().slice(0, 10) : null,
      estimate: nativeTask.estimate,
      labelExternalIds: labelsByTask.get(nativeTask.id) ?? [],
      ...(stateExternalId ? { stateExternalId } : {}),
      ...(assigneeExternalId ? { assigneeExternalId } : {}),
    },
  });
  const anchor = new Date(push.externalUpdatedAt);
  await db
    .update(task)
    .set({
      source: 'linked',
      sourceIntegrationId: ctx.integrationId,
      sourceSyncMode: 'mirror',
      externalId: push.externalId,
      externalUrl: push.externalUrl ?? null,
      lastPushedAt: anchor,
      externalUpdatedAt: anchor,
      updatedAt: anchor,
    })
    .where(and(eq(task.id, nativeTask.id), eq(task.source, 'native')));
  ctx.result.tasks.pushed += 1;
  return push.externalId;
}

async function collectNativeDependencies(
  ctx: GraphApplyContext,
  createdTaskIds: readonly string[],
): Promise<NativeDependencyResolution> {
  const linkedTasks = await db
    .select({ id: task.id, externalId: task.externalId })
    .from(task)
    .where(
      and(
        eq(task.organizationId, ctx.orgId),
        eq(task.sourceIntegrationId, ctx.integrationId),
        eq(task.source, 'linked'),
      ),
    );
  const externalByTask = new Map(
    linkedTasks.flatMap((linkedTask) =>
      linkedTask.externalId ? ([[linkedTask.id, linkedTask.externalId]] as const) : [],
    ),
  );
  const dependencyRows = await db
    .select({
      blockingTaskId: taskDependency.blockingTaskId,
      blockedTaskId: taskDependency.blockedTaskId,
    })
    .from(taskDependency)
    .where(inArray(taskDependency.blockingTaskId, createdTaskIds));
  const dependenciesByTask = new Map<string, string[]>();
  const unresolvedDependencies = new Set<string>();
  const blockingTasksWithAnyEdge = new Set<string>();
  for (const dependency of dependencyRows) {
    blockingTasksWithAnyEdge.add(dependency.blockingTaskId);
    const blockedExternalId = externalByTask.get(dependency.blockedTaskId);
    if (!blockedExternalId) {
      unresolvedDependencies.add(dependency.blockingTaskId);
      continue;
    }
    const values = dependenciesByTask.get(dependency.blockingTaskId) ?? [];
    values.push(blockedExternalId);
    dependenciesByTask.set(dependency.blockingTaskId, values);
  }
  return { externalByTask, dependenciesByTask, unresolvedDependencies, blockingTasksWithAnyEdge };
}

async function pushNativeTaskRelations(
  ctx: GraphApplyContext,
  connector: WorkGraphConnector,
  nativeTasks: readonly TaskRow[],
  createdExternalByTask: ReadonlyMap<string, string>,
): Promise<void> {
  const deps = await collectNativeDependencies(ctx, [...createdExternalByTask.keys()]);
  for (const nativeTask of nativeTasks) {
    const externalId = createdExternalByTask.get(nativeTask.id);
    if (!externalId) continue;
    const parentExternalId = nativeTask.parentTaskId
      ? deps.externalByTask.get(nativeTask.parentTaskId)
      : undefined;
    const hasDependencies = deps.blockingTasksWithAnyEdge.has(nativeTask.id);
    const fields: WorkItemPushFields = {
      ...(parentExternalId ? { parentExternalId } : {}),
      ...(hasDependencies && !deps.unresolvedDependencies.has(nativeTask.id)
        ? { blockingExternalIds: deps.dependenciesByTask.get(nativeTask.id) ?? [] }
        : {}),
    };
    if (Object.keys(fields).length === 0) continue;
    const push = await connector.pushWorkItem({ kind: 'update', externalId, fields });
    const anchor = new Date(push.externalUpdatedAt);
    await db
      .update(task)
      .set({ lastPushedAt: anchor, externalUpdatedAt: anchor, updatedAt: anchor })
      .where(eq(task.id, nativeTask.id));
  }
}

/** Create opted-in native tasks in Linear before normal linked-task write-back. */
export async function pushNewNativeTasks(
  ctx: GraphApplyContext,
  connector: WorkGraphConnector,
  row: IntegrationRow,
): Promise<void> {
  const config = ConnectorConfig.safeParse(row.config).data ?? {};
  if (!config.pushNativeTasks) return;

  const externalTeamByTeam = resolveNativeExternalTeams(ctx, config);
  const teamIds = [...externalTeamByTeam]
    .filter((entry): entry is [string, string] => entry[1] !== null)
    .map(([teamId]) => teamId);
  if (teamIds.length === 0) return;

  const nativeTasks = await db
    .select()
    .from(task)
    .where(
      and(
        eq(task.organizationId, ctx.orgId),
        eq(task.source, 'native'),
        inArray(task.teamId, teamIds),
      ),
    )
    .orderBy(task.id);
  if (nativeTasks.length === 0) return;

  const reverseActors = await externalActorReverseMap(ctx.integrationId);
  const labelsByTask = await loadMirroredLabelsByTask(
    nativeTasks.map((nativeTask) => nativeTask.id),
    ctx.integrationId,
  );
  const getExternalStates = createExternalStateCache(connector);
  const createdExternalByTask = new Map<string, string>();

  for (const nativeTask of nativeTasks) {
    const externalTeamId = externalTeamByTeam.get(nativeTask.teamId);
    if (!externalTeamId) continue;
    const externalId = await createNativeTaskRemotely({
      ctx,
      connector,
      nativeTask,
      externalTeamId,
      reverseActors,
      labelsByTask,
      getExternalStates,
    });
    createdExternalByTask.set(nativeTask.id, externalId);
  }
  if (createdExternalByTask.size > 0) {
    await pushNativeTaskRelations(ctx, connector, nativeTasks, createdExternalByTask);
  }
}

async function loadDirtyTaskRelations(
  ctx: GraphApplyContext,
  dirty: readonly TaskRow[],
): Promise<DirtyTaskRelations> {
  const dirtyIds = dirty.map((t) => t.id);
  const parentIds = dirty.flatMap((t) => (t.parentTaskId ? [t.parentTaskId] : []));
  const [reverseActors, parentRows, dependencyRows, labelsByTask] = await Promise.all([
    externalActorReverseMap(ctx.integrationId),
    parentIds.length === 0
      ? Promise.resolve([])
      : db
          .select({
            id: task.id,
            externalId: task.externalId,
            sourceIntegrationId: task.sourceIntegrationId,
          })
          .from(task)
          .where(inArray(task.id, parentIds)),
    db
      .select({
        blockingTaskId: taskDependency.blockingTaskId,
        blockedExternalId: task.externalId,
        blockedSourceIntegrationId: task.sourceIntegrationId,
      })
      .from(taskDependency)
      .leftJoin(task, eq(taskDependency.blockedTaskId, task.id))
      .where(inArray(taskDependency.blockingTaskId, dirtyIds)),
    loadMirroredLabelsByTask(dirtyIds, ctx.integrationId),
  ]);

  const parentExternalById = new Map(
    parentRows.flatMap((parent) =>
      parent.externalId && parent.sourceIntegrationId === ctx.integrationId
        ? ([[parent.id, parent.externalId]] as const)
        : [],
    ),
  );
  const blockingExternalByTask = new Map<string, string[]>();
  const unresolvedBlockingTasks = new Set<string>();
  for (const dependency of dependencyRows) {
    if (
      !dependency.blockedExternalId ||
      dependency.blockedSourceIntegrationId !== ctx.integrationId
    ) {
      unresolvedBlockingTasks.add(dependency.blockingTaskId);
      continue;
    }
    const list = blockingExternalByTask.get(dependency.blockingTaskId) ?? [];
    list.push(dependency.blockedExternalId);
    blockingExternalByTask.set(dependency.blockingTaskId, list);
  }
  return {
    reverseActors,
    parentExternalById,
    blockingExternalByTask,
    unresolvedBlockingTasks,
    labelsByTask,
  };
}

async function pushSingleDirtyTask(
  ctx: GraphApplyContext,
  connector: WorkGraphConnector,
  dirtyTask: TaskRow,
  relations: DirtyTaskRelations,
  getExternalStates: GetExternalStates,
): Promise<void> {
  const externalTeamId = dirtyTask.externalListId;
  if (!dirtyTask.externalId || !externalTeamId) return;

  const stateExternalId = await resolveExternalStateId(
    ctx,
    dirtyTask.teamId,
    dirtyTask.state,
    externalTeamId,
    getExternalStates,
  );
  const assigneeExternalId = dirtyTask.assigneeId
    ? relations.reverseActors.get(dirtyTask.assigneeId)
    : undefined;
  const parentExternalId = dirtyTask.parentTaskId
    ? relations.parentExternalById.get(dirtyTask.parentTaskId)
    : null;
  const fields: WorkItemPushFields = {
    title: dirtyTask.title,
    description: dirtyTask.description,
    priority: dirtyTask.priority,
    dueDate: dirtyTask.dueDate ? dirtyTask.dueDate.toISOString().slice(0, 10) : null,
    estimate: dirtyTask.estimate,
    labelExternalIds: relations.labelsByTask.get(dirtyTask.id) ?? [],
    ...(stateExternalId ? { stateExternalId } : {}),
    ...(assigneeExternalId ? { assigneeExternalId } : {}),
    ...(parentExternalId !== undefined ? { parentExternalId } : {}),
    ...(!relations.unresolvedBlockingTasks.has(dirtyTask.id)
      ? { blockingExternalIds: relations.blockingExternalByTask.get(dirtyTask.id) ?? [] }
      : {}),
  };
  const push = await connector.pushWorkItem({
    kind: 'update',
    externalId: dirtyTask.externalId,
    fields,
  });
  const anchor = new Date(push.externalUpdatedAt);
  await db
    .update(task)
    .set({ lastPushedAt: anchor, externalUpdatedAt: anchor, updatedAt: anchor })
    .where(eq(task.id, dirtyTask.id));
  ctx.result.tasks.pushed += 1;
}

/**
 * Push every dirty linked task's local edits to the provider and restamp the echo anchors.
 *
 * @remarks
 * A task is dirty iff `updatedAt > externalUpdatedAt` — after the pull pass, that is exactly the
 * set where the local side won LWW (or that the snapshot didn't touch). Each response's
 * `externalUpdatedAt` is stamped as `lastPushedAt = externalUpdatedAt = updatedAt`, suppressing
 * the webhook echo of our own write.
 */
export async function pushDirtyTasks(
  ctx: GraphApplyContext,
  connector: WorkGraphConnector,
): Promise<void> {
  const dirty = await db
    .select()
    .from(task)
    .where(
      and(
        eq(task.sourceIntegrationId, ctx.integrationId),
        eq(task.source, 'linked'),
        isNotNull(task.externalUpdatedAt),
        gt(task.updatedAt, task.externalUpdatedAt),
      ),
    );
  if (dirty.length === 0) return;

  const relations = await loadDirtyTaskRelations(ctx, dirty);
  const getExternalStates = createExternalStateCache(connector);
  for (const dirtyTask of dirty) {
    await pushSingleDirtyTask(ctx, connector, dirtyTask, relations, getExternalStates);
  }
}
