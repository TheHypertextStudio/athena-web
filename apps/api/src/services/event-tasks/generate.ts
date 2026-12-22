/** Make one event's tasks, move them with the event, and put them away when it is cancelled. */
import {
  calendarItemTaskLink,
  comment,
  db,
  eventTaskGeneration,
  task,
  team,
  timeRecord,
  type EventTaskBaseline,
} from '@docket/db';
import { eventTaskSubject, type EventTaskCategory } from '@docket/planning/event-tasks';
import type { CalendarItemTaskRole } from '@docket/planning/calendar-contract';
import { TaskCreate, TaskUpdate } from '@docket/work/task-model';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import { originFor } from '../../lib/provenance/context';
import {
  recordTaskChangeSet,
  settleTaskArchive,
  taskUpdateChange,
} from '../../lib/provenance/task-change-sets';
import { serializableTx } from '../../lib/serializable-tx';
import { finishTaskStateTransition } from '../../lib/task-state';
import { loadCreationActor } from '../../lib/work-creation/context';
import { deferWorkCreationEffects } from '../../lib/work-creation/effects';
import { createWorkInTransaction } from '../../lib/work-creation/service';
import type { InsertedWork } from '../../lib/work-creation/writers';
import { withSubject } from '../../lib/work-template-blueprints/preflight';
import { enqueueTaskSearchIndex } from '../../routes/tasks/detail-loader';
import {
  applyTaskPatchInTx,
  buildTaskRowPatch,
  publishTaskPatchEffects,
  validateTaskPatchRefs,
} from '../../routes/tasks/update-helpers';
import { FOLLOW_UP_STEP, type EventTaskOwner } from './templates';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type TaskRow = typeof task.$inferSelect;
/** One event's stored record of the tasks made for it. */
export type GenerationRow = typeof eventTaskGeneration.$inferSelect;

/** One event that should have tasks. */
export interface EventToGenerate {
  readonly eventKey: string;
  readonly calendarItemId: string;
  readonly title: string;
  /** The day of the event in its own timezone. */
  readonly date: string;
  readonly startsAt: Date | null;
  readonly endsAt: Date | null;
  readonly category: EventTaskCategory;
  readonly templateId: string;
}

/** The team new tasks land in: the workspace's first. */
async function landingTeam(tx: Transaction, organizationId: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: team.id })
    .from(team)
    .where(and(eq(team.organizationId, organizationId), isNull(team.archivedAt)))
    .orderBy(asc(team.createdAt))
    .limit(1);
  return row?.id ?? null;
}

/** What a generated task is for, as the event's own task list shows it. */
function linkRole(row: TaskRow): CalendarItemTaskRole {
  const step = row.blueprintPath?.at(-1);
  if (step === FOLLOW_UP_STEP) return 'follow_up';
  if (step === undefined) return 'related';
  return 'prep';
}

function createdTasks(created: readonly InsertedWork[]): TaskRow[] {
  return created.flatMap((work) => (work.kind === 'task' ? [work.row] : []));
}

function baselineOf(row: TaskRow): EventTaskBaseline {
  return {
    taskId: row.id,
    title: row.title,
    description: row.description,
    statusId: row.statusId,
    assigneeId: row.assigneeId,
  };
}

/** The title the template gives its first task, or the event's own name. */
async function rootTitle(tx: Transaction, templateId: string, subject: string): Promise<string> {
  const row = await tx.query.template.findFirst({
    columns: { payload: true },
    where: (table, { eq: equals }) => equals(table.id, templateId),
  });
  const authored = row && 'title' in row.payload ? row.payload.title : undefined;
  return withSubject(authored ?? '{event}', subject);
}

/**
 * Make the tasks for one event, once.
 *
 * @returns the stored record, or null when another sync already made them.
 */
export async function generateEventTasks(
  owner: EventTaskOwner,
  event: EventToGenerate,
): Promise<GenerationRow | null> {
  const result = await serializableTx(async (tx) => {
    const [existing] = await tx
      .select({ id: eventTaskGeneration.id })
      .from(eventTaskGeneration)
      .where(
        and(
          eq(eventTaskGeneration.userId, owner.userId),
          eq(eventTaskGeneration.eventKey, event.eventKey),
        ),
      )
      .limit(1);
    const teamId = existing ? null : await landingTeam(tx, owner.organizationId);
    if (!teamId) return null;
    const subject = eventTaskSubject(event.title);
    const work = await createWorkInTransaction(tx, {
      caller: await loadCreationActor(tx, owner.organizationId, owner.actorId),
      kind: 'task',
      body: TaskCreate.parse({
        title: await rootTitle(tx, event.templateId, subject),
        teamId,
        assigneeId: owner.actorId,
        dueDate: event.date,
        workTypeId: event.templateId,
      }),
      invocation: { origin: originFor('event_tasks_create'), subject },
    });
    const tasks = createdTasks(work.created);
    await tx.insert(calendarItemTaskLink).values(
      tasks.map((row, sort) => ({
        calendarItemId: event.calendarItemId,
        taskId: row.id,
        organizationId: owner.organizationId,
        createdBy: owner.actorId,
        role: linkRole(row),
        sort,
        itemTitleSnapshot: event.title,
        itemStartsAtSnapshot: event.startsAt,
        itemEndsAtSnapshot: event.endsAt,
      })),
    );
    const [generation] = await tx
      .insert(eventTaskGeneration)
      .values({
        userId: owner.userId,
        eventKey: event.eventKey,
        calendarItemId: event.calendarItemId,
        category: event.category,
        organizationId: owner.organizationId,
        rootTaskId: work.root.id,
        eventDate: event.date,
        baselines: tasks.map(baselineOf),
      })
      .returning();
    /* v8 ignore next -- @preserve defensive: insert always returns a row */
    if (!generation) throw new Error('event task generation insert returned no row');
    return { generation, effects: work.effects };
  });
  if (!result) return null;
  deferWorkCreationEffects(result.effects);
  return result.generation;
}

function civilDate(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

/**
 * Retime the tasks to the event's new day.
 *
 * @remarks
 * Only the task timed to the event is written. The tasks before and after it follow through the
 * template's own relative dates, which already leave a date alone once a person has set it. When
 * the person has set the event task's date themselves, nothing moves.
 */
export async function moveEventTasks(generation: GenerationRow, date: string): Promise<void> {
  const [root] = await db.select().from(task).where(eq(task.id, generation.rootTaskId)).limit(1);
  const follows =
    root?.archivedAt === null &&
    root.completedAt === null &&
    root.canceledAt === null &&
    civilDate(root.dueDate) === generation.eventDate;
  if (follows && root.createdBy) {
    const ctx = await loadCreationActor(db, generation.organizationId, root.createdBy);
    const body = TaskUpdate.parse({ dueDate: date });
    const before = await validateTaskPatchRefs(ctx, root.id, body);
    const committed = await applyTaskPatchInTx({
      ctx,
      id: root.id,
      before,
      body,
      patch: await buildTaskRowPatch(before, body, undefined),
      statePatch: undefined,
      patchLabels: undefined,
      patchRelatedTaskIds: undefined,
    });
    await publishTaskPatchEffects({ ctx, before, body, statePatch: undefined, committed });
  }
  await db
    .update(eventTaskGeneration)
    .set({ eventDate: date })
    .where(eq(eventTaskGeneration.id, generation.id));
}

/** Whether a person has given a date of their own to a task that followed the event. */
function hasOwnDate(row: TaskRow): boolean {
  return Object.values(row.blueprintDateBindings).some((binding) => binding?.manual);
}

/** The generated tasks nobody has worked on, edited, discussed or added to. */
async function untouchedTasks(tx: Transaction, generation: GenerationRow): Promise<TaskRow[]> {
  const ids = generation.baselines.map((baseline) => baseline.taskId);
  const rows = await tx.select().from(task).where(inArray(task.id, ids)).for('update');
  const commented = await tx
    .select({ id: comment.subjectId })
    .from(comment)
    .where(and(eq(comment.subjectType, 'task'), inArray(comment.subjectId, ids)));
  const timed = await tx
    .select({ id: timeRecord.taskId })
    .from(timeRecord)
    .where(inArray(timeRecord.taskId, ids));
  const added = await tx
    .select({ id: task.id, parentId: task.parentTaskId })
    .from(task)
    .where(and(inArray(task.parentTaskId, ids), isNull(task.archivedAt)));
  const touched = new Set([
    ...commented.map((row) => row.id),
    ...timed.map((row) => row.id),
    ...added.flatMap((row) => (ids.includes(row.id) ? [] : [row.parentId])),
  ]);
  const unchanged = rows.filter((row) => {
    const first = generation.baselines.find((baseline) => baseline.taskId === row.id);
    return (
      row.archivedAt === null &&
      !row.blueprintEverStarted &&
      !hasOwnDate(row) &&
      !touched.has(row.id) &&
      row.title === first?.title &&
      row.description === first.description &&
      row.statusId === first.statusId &&
      row.assigneeId === first.assigneeId
    );
  });
  // The event's own task stays while any task under it does, so none is left without a parent.
  const kept = rows.filter((row) => row.archivedAt === null && !unchanged.includes(row));
  return unchanged.filter(
    (row) => row.id !== generation.rootTaskId || kept.every((other) => other.id === row.id),
  );
}

/** Archive the untouched tasks of an event that is no longer happening. */
export async function retireEventTasks(generation: GenerationRow, now: Date): Promise<void> {
  const settled = await db.transaction(async (tx) => {
    const rows = await untouchedTasks(tx, generation);
    const results = [];
    for (const { id, createdBy } of rows) {
      const [row] = await tx
        .update(task)
        .set({ archivedAt: now })
        .where(eq(task.id, id))
        .returning();
      if (row && createdBy) {
        results.push(
          await settleTaskArchive(tx, {
            orgId: generation.organizationId,
            actorId: createdBy,
            row,
          }),
        );
      }
    }
    await tx
      .update(eventTaskGeneration)
      .set({ retiredAt: now, archivedTaskIds: rows.map((row) => row.id) })
      .where(eq(eventTaskGeneration.id, generation.id));
    return results;
  });
  for (const { row, cascades } of settled) {
    await enqueueTaskSearchIndex(row.organizationId, row.id, 'delete');
    for (const cascade of cascades) await finishTaskStateTransition({ actorId: null }, cascade);
  }
}

/** Bring back the tasks archived when an event went away, now that it is on again. */
export async function restoreEventTasks(generation: GenerationRow): Promise<GenerationRow> {
  const restored = await db.transaction(async (tx) => {
    const rows =
      generation.archivedTaskIds.length === 0
        ? []
        : await tx
            .update(task)
            .set({ archivedAt: null })
            .where(inArray(task.id, generation.archivedTaskIds))
            .returning();
    const [actorId] = rows.flatMap((row) => (row.createdBy ? [row.createdBy] : []));
    if (actorId) {
      await recordTaskChangeSet(tx, {
        orgId: generation.organizationId,
        actorId,
        tool: 'event_tasks_restore',
        summary: rows.length === 1 ? 'Restored a task' : `Restored ${rows.length} tasks`,
        changes: rows.map((row) =>
          taskUpdateChange({
            before: { ...row, archivedAt: generation.retiredAt },
            after: row,
          }),
        ),
      });
    }
    await tx
      .update(eventTaskGeneration)
      .set({ retiredAt: null, archivedTaskIds: [] })
      .where(eq(eventTaskGeneration.id, generation.id));
    return rows;
  });
  for (const row of restored) await enqueueTaskSearchIndex(row.organizationId, row.id);
  return { ...generation, retiredAt: null, archivedTaskIds: [] };
}
