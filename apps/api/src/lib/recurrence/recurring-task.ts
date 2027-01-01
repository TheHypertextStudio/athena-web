/**
 * `@docket/api` — one-call repeating-task authoring over the general process engine.
 *
 * @remarks
 * The ordinary task composer is preserved as a one-task immutable process revision. Calendar
 * schedules immediately materialize a rolling planning window; completion schedules create one
 * task and wait for its actual completion before advancing.
 */
import { task, type Database } from '@docket/db';
import {
  RecurrenceSeriesOut,
  RecurringTaskCreate,
  RecurringTaskCreated,
  type ProcessDefinitionCreate,
  type RecurringTaskCreate as RecurringTaskCreateValue,
} from '../../contracts/recurrence';
import { ProcessDefinitionId } from '@docket/work/ids';
import { eq } from 'drizzle-orm';
import type { z } from 'zod';

import { ConflictError } from '../../error';
import { labelsForSubject } from '../labels';
import { reconcileTemplateCreationEffects } from '../templates/service';
import { prepareWorkTemplateCreation } from '../work-template-creation';
import { toOut } from '../../routes/task-helpers';
import { calendarDaysBetween, compareCalendarDates } from '@docket/planning/calendar-date';
import { expandCalendarSchedule, materializationWindow } from './expand';
import { preparePublishedProcessDefinition } from './publication-step';
import {
  createRecurrenceSeriesInTransaction,
  loadRecurrenceSeries,
  loadRecurrenceSeriesDetail,
  materializeSeriesOccurrence,
  utcCalendarDate,
  type RecurrenceTransaction,
} from './series';

/** Command for creating a recurring task from the ordinary task draft. */
export interface CreateRecurringTaskCommand {
  /** Owning Docket workspace. */
  readonly organizationId: string;
  /** Actor credited with the definition, series, and concrete tasks. */
  readonly actorId?: string;
  /** Validated ordinary task plus recurrence behavior. */
  readonly recurringTask: RecurringTaskCreateValue;
  /** Injectable clock used by tests and completion-trigger defaults. */
  readonly now?: Date;
}

/** An authored recurring task whose first tasks are still to be created. */
export interface MaterializeRecurringTaskCommand extends CreateRecurringTaskCommand {
  /** The committed series. */
  readonly series: RecurrenceSeriesOut;
}

/** Select the occurrence date whose task date offsets preserve the ordinary draft. */
function firstAnchor(body: RecurringTaskCreateValue, today: string): string {
  if (body.schedule.kind !== 'after_completion') return body.schedule.startDate;
  return body.task.dueDate ?? body.task.startDate ?? today;
}

/** Convert one ordinary task draft to the general one-step process model. */
function oneTaskProcess(body: RecurringTaskCreateValue, anchor: string): ProcessDefinitionCreate {
  const draft = body.task;
  return {
    name: draft.title,
    description: draft.description,
    creationMode: 'all_at_once',
    milestones: [],
    tasks: [
      {
        key: 'task',
        title: draft.title,
        description: draft.description,
        teamId: draft.teamId,
        workTypeId: draft.workTypeId,
        workTypeVersionId: draft.workTypeVersionId,
        state: draft.state,
        priority: draft.priority ?? 'none',
        assigneeId: draft.assigneeId,
        projectId: draft.projectId,
        milestoneId: draft.milestoneId,
        cycleId: draft.cycleId,
        parentTaskId: draft.parentTaskId,
        estimate: draft.estimate,
        ...(draft.estimateMinutes == null ? {} : { estimateMinutes: draft.estimateMinutes }),
        ...(draft.startDate === undefined
          ? {}
          : { startOffsetDays: calendarDaysBetween(anchor, draft.startDate) }),
        ...(draft.dueDate === undefined
          ? {}
          : { dueOffsetDays: calendarDaysBetween(anchor, draft.dueDate) }),
        labelIds: draft.labels ?? [],
        timing: { kind: 'on_trigger' },
      },
    ],
    dependencies: [],
  };
}

/** The planning window a recurring task asked for, or the default one. */
function materializationOf(body: RecurringTaskCreateValue) {
  return body.materialization ?? { horizonDays: 28, minimumOccurrences: 2 };
}

/** Apply and pin selected task defaults before the process transaction opens. */
async function preparedRecurringTask(
  database: Database,
  command: CreateRecurringTaskCommand,
): Promise<RecurringTaskCreateValue> {
  const parsed = RecurringTaskCreate.parse(command.recurringTask);
  return RecurringTaskCreate.parse({
    ...parsed,
    task: await prepareWorkTemplateCreation(command.organizationId, 'task', parsed.task, database),
  });
}

/** Create the shared process definition, series, and first planning window for a recurring task. */
export async function createRecurringTask(
  database: Database,
  command: CreateRecurringTaskCommand,
): Promise<z.input<typeof RecurringTaskCreated>> {
  const series = await authorRecurringTask(database, command);
  return materializeRecurringTask(database, { ...command, series });
}

/**
 * Commit the process definition and series behind a recurring task in one transaction.
 *
 * @param commit - Extra writes, such as a retry receipt, that must commit with the series.
 */
export async function authorRecurringTask(
  database: Database,
  command: CreateRecurringTaskCommand,
  commit?: (tx: RecurrenceTransaction, series: RecurrenceSeriesOut) => Promise<void>,
): Promise<RecurrenceSeriesOut> {
  const { organizationId, actorId } = command;
  const body = await preparedRecurringTask(database, command);
  const anchor = firstAnchor(body, utcCalendarDate(command.now));
  const publish = await preparePublishedProcessDefinition(database, {
    organizationId,
    actorId,
    definition: oneTaskProcess(body, anchor),
  });
  const trigger =
    body.schedule.kind === 'after_completion'
      ? {
          kind: 'after_completion' as const,
          interval: body.schedule.interval,
          unit: body.schedule.unit,
        }
      : {
          kind: 'calendar' as const,
          schedule: body.schedule,
          missedPolicy: body.missedPolicy ?? 'skip',
          materialization: materializationOf(body),
        };
  const { series, templateEffects } = await database.transaction(async (tx) => {
    const process = await publish(tx);
    const seriesId = await createRecurrenceSeriesInTransaction(tx, {
      organizationId,
      actorId,
      series: {
        processDefinitionId: ProcessDefinitionId.parse(process.definitionId),
        name: body.task.title,
        trigger,
        effectiveFrom: anchor,
      },
    });
    const created = RecurrenceSeriesOut.parse(
      await loadRecurrenceSeries(tx, organizationId, seriesId),
    );
    await commit?.(tx, created);
    return { series: created, templateEffects: process.templateEffects };
  });
  await reconcileTemplateCreationEffects(templateEffects);
  return series;
}

/**
 * Create the first planning window of an authored recurring task.
 *
 * @remarks
 * Safe to run again with the same series and `now`: existing occurrences are kept.
 */
export async function materializeRecurringTask(
  database: Database,
  command: MaterializeRecurringTaskCommand,
): Promise<z.input<typeof RecurringTaskCreated>> {
  const { organizationId, actorId, series } = command;
  const body = RecurringTaskCreate.parse(command.recurringTask);
  const today = utcCalendarDate(command.now);
  const anchor = firstAnchor(body, today);
  const dates =
    body.schedule.kind === 'after_completion'
      ? [anchor]
      : (() => {
          const from =
            compareCalendarDates(body.schedule.startDate, today) > 0
              ? body.schedule.startDate
              : today;
          const window = materializationWindow(from, materializationOf(body));
          return expandCalendarSchedule(body.schedule, window);
        })();
  if (dates.length === 0) {
    throw new ConflictError('The recurrence schedule has no upcoming occurrence');
  }
  for (const scheduledFor of dates) {
    await materializeSeriesOccurrence(database, {
      organizationId,
      actorId,
      seriesId: series.id,
      scheduledFor,
    });
  }
  const detail = await loadRecurrenceSeriesDetail(database, organizationId, series.id, actorId);
  const firstOccurrence = detail.occurrences.find(
    (occurrence) => occurrence.scheduledFor === dates[0],
  );
  if (!firstOccurrence?.taskId) throw new ConflictError('Recurring task did not materialize');
  const rows = await database
    .select()
    .from(task)
    .where(eq(task.id, firstOccurrence.taskId))
    .limit(1);
  const firstTask = rows[0];
  if (!firstTask) throw new ConflictError('Materialized recurring task was not found');
  const labels = await labelsForSubject('task', organizationId, firstTask.id, database);
  return RecurringTaskCreated.parse({
    series,
    firstTask: toOut(firstTask, labels),
    occurrences: detail.occurrences,
  });
}
