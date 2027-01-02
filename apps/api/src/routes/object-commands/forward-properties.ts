/**
 * Forward property, hierarchy, trash, and restore executors for Task and Project commands.
 */
import { organization, project, task } from '@docket/db';
import type { DateResolution } from '@docket/work/planning-timeframe';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import type { ObjectCommandIn } from '../../contracts/object-command';
import { ConflictError, NotFoundError } from '../../error';
import { assertPlanningDateRange, planningDatePatch } from '../../lib/planning-timeframe';
import { resolveContainerStatus, resolveTaskStatus } from '../../lib/work-status';
import type { RecordedChange } from '../../mcp/change-set';
import type { Tx } from '../../services/object-command-targets';
import { staleMilestonePatch } from '../task-helpers';

import { taskParentWouldCycleAny, updateObjectPatches, updateTaskStatuses } from './persistence';
import {
  assertResourceCapability,
  closeTimers,
  dbValue,
  normalize,
  normalizeProperty,
  ownedValidation,
  recordTaskAuditConsequences,
  type CommandEffects,
  type CommandEntry,
} from './shared';

/** Property-like forward command operations handled in this module. */
export type ForwardPropertyOp = Extract<
  ObjectCommandIn['operation'],
  { type: 'replace_property' | 'trash' | 'restore' | 'change_parent' }
>;

/** Inputs for executing a forward property, hierarchy, or trash/restore operation. */
export interface ForwardPropertyInput {
  readonly tx: Tx;
  readonly orgId: string;
  readonly actorId: string;
  readonly command: ObjectCommandIn;
  readonly operation: ForwardPropertyOp;
  readonly rows: readonly (typeof task.$inferSelect | typeof project.$inferSelect)[];
  readonly entries: CommandEntry[];
  readonly audit: RecordedChange[];
  readonly effects: CommandEffects;
}

interface TaskWrite {
  readonly id: string;
  readonly patch: Record<string, unknown>;
  readonly before: typeof task.$inferSelect;
}

interface ProjectWrite {
  readonly id: string;
  readonly patch: Record<string, unknown>;
  readonly statusChanged: boolean;
}

interface TimeframeValue {
  readonly date: string | null;
  readonly resolution: DateResolution | null;
}

async function assertValidTaskParentChange(
  tx: Tx,
  orgId: string,
  actorId: string,
  objectIds: readonly string[],
  parentId: string,
): Promise<void> {
  const parents = await tx
    .select()
    .from(task)
    .where(and(eq(task.organizationId, orgId), eq(task.id, parentId), isNull(task.archivedAt)));
  if (!parents[0]) throw new NotFoundError('Task not found');
  await assertResourceCapability({
    database: tx,
    orgId,
    actorId,
    kind: 'task',
    id: parents[0].id,
    required: 'contribute',
  });
  if (new Set<string>(objectIds).has(parentId)) {
    throw ownedValidation('A task cannot be its own parent', ['operation', 'parentId']);
  }
  if (await taskParentWouldCycleAny(tx, orgId, objectIds, parentId)) {
    throw new ConflictError('Task hierarchy would contain a cycle', 'task_hierarchy_cycle');
  }
}

async function resolveTaskStatusMap(
  tx: Tx,
  orgId: string,
  taskRows: readonly (typeof task.$inferSelect)[],
  value: unknown,
): Promise<Map<string, Awaited<ReturnType<typeof resolveTaskStatus>>>> {
  if (typeof value !== 'string') throw ownedValidation('Task state must be a string');
  const statusByTeam = new Map<string, Awaited<ReturnType<typeof resolveTaskStatus>>>();
  for (const teamId of new Set(taskRows.map((row) => row.teamId))) {
    statusByTeam.set(teamId, await resolveTaskStatus(orgId, teamId, value, 'state', tx));
  }
  return statusByTeam;
}

interface BuildTaskPatchInput {
  readonly tx: Tx;
  readonly row: typeof task.$inferSelect;
  readonly property: string;
  readonly value: unknown;
  readonly statusByTeam: ReadonlyMap<string, Awaited<ReturnType<typeof resolveTaskStatus>>>;
}

interface BuildProjectTimeframeInput {
  readonly row: typeof project.$inferSelect;
  readonly property: 'startTimeframe' | 'targetTimeframe';
  readonly value: unknown;
  readonly fiscalYearStartMonth: number;
  readonly entries: CommandEntry[];
  readonly audit: RecordedChange[];
}

interface BuildProjectStandardInput {
  readonly row: typeof project.$inferSelect;
  readonly property: string;
  readonly value: unknown;
  readonly opType: ForwardPropertyOp['type'];
  readonly resolvedStatus: Awaited<ReturnType<typeof resolveContainerStatus>> | null;
  readonly entries: CommandEntry[];
  readonly audit: RecordedChange[];
}

async function buildTaskPropertyPatch(
  input: BuildTaskPatchInput,
): Promise<Record<string, unknown>> {
  const { tx, row, property, value, statusByTeam } = input;
  const patch: Record<string, unknown> = {
    [property]: dbValue(property, normalizeProperty(property, value)),
  };
  if (property === 'projectId') {
    const nextProjectId = typeof value === 'string' ? value : null;
    Object.assign(patch, await staleMilestonePatch(row.milestoneId, nextProjectId, tx));
  }
  if (property === 'state') {
    const status = statusByTeam.get(row.teamId);
    if (!status) throw new NotFoundError('Task status not found');
    patch['state'] = status.state;
    patch['statusId'] = status.statusId;
    patch['completedAt'] = status.completedAt;
    patch['canceledAt'] = status.canceledAt;
  }
  const nextStart = property === 'startDate' ? (patch['startDate'] as Date | null) : row.startDate;
  const nextDue = property === 'dueDate' ? (patch['dueDate'] as Date | null) : row.dueDate;
  if (nextStart && nextDue && nextDue < nextStart) {
    throw ownedValidation('Due date cannot fall before the anticipated start date');
  }
  return patch;
}

async function applyForwardTaskPropertyUpdate(
  input: ForwardPropertyInput,
  property: string,
  value: unknown,
): Promise<void> {
  const { tx, orgId, actorId, operation, rows, entries, audit, effects } = input;
  const taskRows = rows as readonly (typeof task.$inferSelect)[];
  const statusByTeam =
    property === 'state' ? await resolveTaskStatusMap(tx, orgId, taskRows, value) : new Map();

  const writes: TaskWrite[] = [];
  for (const row of taskRows) {
    const patch = await buildTaskPropertyPatch({ tx, row, property, value, statusByTeam });
    // The patch holds exactly what changes: the property, plus the status tuple for a state
    // change or the dropped milestone for a project move.
    const changedProperties = Object.keys(patch);
    for (const changedProperty of changedProperties) {
      entries.push({
        kind: 'object',
        objectId: row.id,
        property: changedProperty,
        before: normalizeProperty(changedProperty, row[changedProperty as keyof typeof row]),
        after: normalizeProperty(changedProperty, patch[changedProperty]),
      });
    }
    audit.push({
      kind: 'task',
      id: row.id,
      op: property === 'archivedAt' && operation.type === 'trash' ? 'archive' : 'update',
      before: Object.fromEntries(
        changedProperties.map((key) => [key, row[key as keyof typeof row]]),
      ),
      after: Object.fromEntries(changedProperties.map((key) => [key, patch[key]])),
    });
    writes.push({ id: row.id, patch, before: row });
  }

  const changedTasks: { before: typeof task.$inferSelect; after: typeof task.$inferSelect }[] = [];
  const updatedRows =
    property === 'state'
      ? await updateTaskStatuses(tx, orgId, writes)
      : ((await updateObjectPatches(tx, orgId, 'task', writes)) as (typeof task.$inferSelect)[]);
  if (updatedRows.length !== writes.length)
    throw new ConflictError('Task changed during update', 'changed_elsewhere');

  const updatedById = new Map(updatedRows.map((row) => [row.id, row]));
  for (const write of writes) {
    const updated = updatedById.get(write.id);
    if (!updated) throw new ConflictError('Task changed during update', 'changed_elsewhere');
    if (property === 'state') {
      effects.taskStateMutations.push({ before: write.before, after: updated });
    } else {
      changedTasks.push({ before: write.before, after: updated });
    }
  }
  effects.timerStops.push(...(await closeTimers(tx, actorId, effects.taskStateMutations)));
  await recordTaskAuditConsequences({
    tx,
    orgId,
    actorId,
    auditedTasks: [...effects.taskStateMutations, ...changedTasks],
    effects,
  });
}

function buildProjectTimeframeWrite(input: BuildProjectTimeframeInput): ProjectWrite {
  const { row, property, value, fiscalYearStartMonth, entries, audit } = input;
  const timeframe = value as TimeframeValue;
  const isStart = property === 'startTimeframe';
  const dateProperty = isStart ? 'startDate' : 'targetDate';
  const resolutionProperty = isStart ? 'startDateResolution' : 'targetDateResolution';
  const fiscalProperty = isStart
    ? 'startDateFiscalYearStartMonth'
    : 'targetDateFiscalYearStartMonth';
  const planned = planningDatePatch(
    { date: timeframe.date, resolution: timeframe.resolution },
    fiscalYearStartMonth,
    isStart ? 'start' : 'target',
    dateProperty,
    resolutionProperty,
  );
  if (!planned) throw ownedValidation('Timeframe value is required');
  const patch = {
    [dateProperty]: planned.date,
    [resolutionProperty]: planned.resolution,
    [fiscalProperty]: planned.fiscalYearStartMonth,
  };
  assertPlanningDateRange(
    isStart ? planned.date : row.startDate,
    isStart ? row.targetDate : planned.date,
  );
  entries.push(
    {
      kind: 'object',
      objectId: row.id,
      property: dateProperty,
      before: normalize(row[dateProperty]),
      after: normalize(planned.date),
    },
    {
      kind: 'object',
      objectId: row.id,
      property: resolutionProperty,
      before: normalize(row[resolutionProperty]),
      after: normalize(planned.resolution),
    },
    {
      kind: 'object',
      objectId: row.id,
      property: fiscalProperty,
      before: normalize(row[fiscalProperty]),
      after: normalize(planned.fiscalYearStartMonth),
    },
  );
  audit.push({
    kind: 'project',
    id: row.id,
    op: 'update',
    before: {
      [dateProperty]: row[dateProperty],
      [resolutionProperty]: row[resolutionProperty],
      [fiscalProperty]: row[fiscalProperty],
    },
    after: {
      [dateProperty]: planned.date,
      [resolutionProperty]: planned.resolution,
      [fiscalProperty]: planned.fiscalYearStartMonth,
    },
  });
  return { id: row.id, patch, statusChanged: false };
}

function buildProjectStandardWrite(input: BuildProjectStandardInput): ProjectWrite {
  const { row, property, value, opType, resolvedStatus, entries, audit } = input;
  const patch: Record<string, unknown> = {
    [property]: dbValue(property, normalize(value)),
  };
  if (property === 'status') {
    if (!resolvedStatus) throw new NotFoundError('Project status not found');
    patch['status'] = resolvedStatus.status;
    patch['statusId'] = resolvedStatus.statusId;
  }
  const changedProperties =
    property === 'status' ? (['status', 'statusId'] as const) : ([property] as const);
  for (const changedProperty of changedProperties) {
    entries.push({
      kind: 'object',
      objectId: row.id,
      property: changedProperty,
      before: normalizeProperty(changedProperty, row[changedProperty as keyof typeof row]),
      after: normalizeProperty(changedProperty, patch[changedProperty]),
    });
  }
  audit.push({
    kind: 'project',
    id: row.id,
    op: property === 'archivedAt' && opType === 'trash' ? 'archive' : 'update',
    before: {
      [property]: row[property as keyof typeof row],
      ...(property === 'status' ? { statusId: row.statusId } : {}),
    },
    after: {
      [property]: patch[property],
      ...(property === 'status' ? { statusId: patch['statusId'] } : {}),
    },
  });
  return { id: row.id, patch, statusChanged: property === 'status' };
}

async function applyForwardProjectPropertyUpdate(
  input: ForwardPropertyInput,
  property: string,
  value: unknown,
): Promise<void> {
  const { tx, orgId, operation, rows, entries, audit, effects } = input;
  const [settings] = await tx
    .select({ fiscalYearStartMonth: organization.fiscalYearStartMonth })
    .from(organization)
    .where(eq(organization.id, orgId))
    .limit(1);
  if (!settings) throw new NotFoundError('Organization not found');
  let resolvedStatus: Awaited<ReturnType<typeof resolveContainerStatus>> | null = null;
  if (property === 'status') {
    if (typeof value !== 'string') throw ownedValidation('Project status must be a string');
    resolvedStatus = await resolveContainerStatus(orgId, 'project', value, 'status', tx);
  }
  const writes = (rows as readonly (typeof project.$inferSelect)[]).map((row) =>
    property === 'startTimeframe' || property === 'targetTimeframe'
      ? buildProjectTimeframeWrite({
          row,
          property,
          value,
          fiscalYearStartMonth: settings.fiscalYearStartMonth,
          entries,
          audit,
        })
      : buildProjectStandardWrite({
          row,
          property,
          value,
          opType: operation.type,
          resolvedStatus,
          entries,
          audit,
        }),
  );
  const updatedRows =
    writes.length === 0
      ? []
      : await tx
          .update(project)
          .set(writes[0]?.patch ?? {})
          .where(
            and(
              eq(project.organizationId, orgId),
              inArray(
                project.id,
                writes.map((write) => write.id),
              ),
            ),
          )
          .returning();
  if (updatedRows.length !== writes.length) {
    throw new ConflictError('Project changed during update', 'changed_elsewhere');
  }
  if (writes[0]?.statusChanged) {
    effects.projectStatusRows.push(...updatedRows);
  }
}

/** Execute a forward property, hierarchy, trash, or restore command inside a transaction. */
export async function applyForwardPropertyOperation(input: ForwardPropertyInput): Promise<void> {
  const { tx, orgId, actorId, command, operation } = input;
  const property =
    operation.type === 'replace_property'
      ? operation.property
      : operation.type === 'change_parent'
        ? 'parentTaskId'
        : 'archivedAt';
  const value =
    operation.type === 'replace_property'
      ? operation.value
      : operation.type === 'change_parent'
        ? operation.parentId
        : operation.type === 'trash'
          ? new Date().toISOString()
          : null;
  if (operation.type === 'change_parent' && operation.parentId !== null) {
    await assertValidTaskParentChange(tx, orgId, actorId, command.objectIds, operation.parentId);
  }
  if (command.objectKind === 'task') {
    await applyForwardTaskPropertyUpdate(input, property, value);
    return;
  }
  await applyForwardProjectPropertyUpdate(input, property, value);
}
