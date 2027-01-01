/** `@docket/api` — recurrence series, occurrence, and one-call repeating-task routes. */
import { db } from '@docket/db';
import {
  CalendarProcessBindingCreate,
  CalendarProcessBindingOut,
  MaterializeSeriesOccurrence,
  GeneratedWorkRecurrenceOut,
  RecurringTaskCreate,
  RecurringTaskCreated,
  RecurrenceSeriesCreate,
  RecurrenceSeriesDetailOut,
  RecurrenceSeriesLifecycle,
  RecurrenceSeriesOut,
  SeriesEdit,
} from '../contracts/recurrence';
import { CursorQuery, pageOf } from '../contracts/pagination';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { AuthError } from '../error';
import { created, ok } from '../lib/ok';
import { pageResultById } from '../lib/list-cursor';
import { apiDoc } from '../lib/openapi-route';
import {
  createRecurringTaskWithReceipt,
  createSeriesWithReceipt,
  materializeCreatedRecurringTask,
  materializeCreatedSeries,
} from './recurrence-series-creation';
import { captureIdempotencyBody, idempotencyFor } from '../lib/idempotency';
import { bindProcessToCalendarItem } from '../lib/recurrence/calendar-binding';
import {
  editRecurrenceSeries,
  loadGeneratedWorkRecurrence,
  loadRecurrenceSeriesDetail,
  materializeSeriesOccurrence,
  transitionRecurrenceSeries,
  utcCalendarDate,
} from '../lib/recurrence/series';
import { materializeRecurrenceSeriesWindow } from '../lib/recurrence/sweep';
import { zJson, zParam, zQuery } from '../lib/validate';
import { capabilityGuard } from '../permissions/capability-guard';
import { enqueueSearchDelete } from '../search/write-through';
import { listCompatibleRecurrenceSeries } from '../lib/recurrence/schedule-compatibility-access';
import { canonicalRecurrenceAccess } from './recurrence-schedule-access';

const idParam = z.object({ id: z.string() });
const taskParam = z.object({ taskId: z.string() });
const projectParam = z.object({ projectId: z.string() });

/** Org-scoped schedule, lifecycle, history, and occurrence operations. */
const recurrenceSeriesRoutes = new Hono<AppEnv>()
  .get(
    '/',
    apiDoc({
      tag: 'Recurrence',
      summary: 'List recurrence series',
      response: pageOf(RecurrenceSeriesOut),
      description:
        'List active, paused, and ended recurrence series in stable series-id order. Pages default to 50 items, accept at most 100, and omit nextCursor at exhaustion. Each item includes its current trigger configuration.',
    }),
    zQuery(CursorQuery),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const { cursor, limit } = c.req.valid('query');
      const items = await listCompatibleRecurrenceSeries(db, {
        organizationId: orgId,
        actorId,
        cursor,
        limit,
      });
      return ok(c, pageOf(RecurrenceSeriesOut), pageResultById(items, limit));
    },
  )
  .post(
    '/',
    capabilityGuard('contribute'),
    apiDoc({
      status: 201,
      tag: 'Recurrence',
      summary: 'Create a recurrence series',
      capability: 'contribute',
      response: RecurrenceSeriesOut,
      description:
        'Create a calendar, completion-anchored, manual, or event-driven series over the current published revision of a reusable process. An optional Idempotency-Key atomically retains the created series for 48 hours. Retrying the same request resumes initial materialization without creating a second series. Reusing the key with changed input returns 422.',
      extra: {
        'x-docket-idempotency': 'atomic-receipt',
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: false,
            description:
              'Caller-owned retry identity retained for 48 hours. Reuse it only with the identical request.',
            schema: { type: 'string', minLength: 1 },
          },
        ],
      },
    }),
    captureIdempotencyBody,
    zJson(RecurrenceSeriesCreate),
    materializeCreatedSeries,
    idempotencyFor('atomic-receipt'),
    async (c) => {
      const detail = await createSeriesWithReceipt(c, c.req.valid('json'));
      return created(c, RecurrenceSeriesOut, detail);
    },
  )
  .post(
    '/calendar-bindings',
    capabilityGuard('contribute'),
    apiDoc({
      status: 201,
      tag: 'Recurrence',
      summary: 'Add process work for a calendar event',
      capability: 'contribute',
      response: CalendarProcessBindingOut,
      description:
        'Bind a user-owned calendar event or provider event series to a reusable workspace process. Docket creates work for the selected event immediately. Future synchronized occurrences use the same recurrence series.',
    }),
    zJson(CalendarProcessBindingCreate),
    async (c) => {
      const session = c.get('session');
      if (!session) throw new AuthError();
      const { orgId, actorId } = c.get('actorCtx');
      const selected = c.req.valid('json');
      const binding = await bindProcessToCalendarItem(db, {
        organizationId: orgId,
        actorId,
        userId: session.user.id,
        calendarItemId: selected.calendarItemId,
        processDefinitionId: selected.processDefinitionId,
      });
      return created(c, CalendarProcessBindingOut, binding, null);
    },
  )
  .get(
    '/for-task/:taskId',
    apiDoc({
      tag: 'Recurrence',
      summary: 'Get a generated task recurrence backlink',
      response: GeneratedWorkRecurrenceOut.nullable(),
      description:
        'Return the process occurrence and recurrence series that generated one ordinary task, or null when the task was not generated by repeating work.',
    }),
    zParam(taskParam),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const context = await loadGeneratedWorkRecurrence(db, {
        kind: 'task',
        organizationId: orgId,
        actorId,
        taskId: c.req.valid('param').taskId,
      });
      return ok(c, GeneratedWorkRecurrenceOut.nullable(), context);
    },
  )
  .get(
    '/for-project/:projectId',
    apiDoc({
      tag: 'Recurrence',
      summary: 'Get a generated project recurrence backlink',
      response: GeneratedWorkRecurrenceOut.nullable(),
      description:
        'Return the process occurrence and recurrence series that generated one ordinary project, or null when the project was not generated by repeating work.',
    }),
    zParam(projectParam),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const context = await loadGeneratedWorkRecurrence(db, {
        kind: 'project',
        organizationId: orgId,
        actorId,
        projectId: c.req.valid('param').projectId,
      });
      return ok(c, GeneratedWorkRecurrenceOut.nullable(), context);
    },
  )
  .get(
    '/:id',
    canonicalRecurrenceAccess,
    apiDoc({
      tag: 'Recurrence',
      summary: 'Get recurrence series',
      response: RecurrenceSeriesDetailOut,
      description:
        'Return one workspace recurrence series, its current trigger, and the history of expected, created, skipped, canceled, and completed occurrences.',
    }),
    zParam(idParam),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const detail = await loadRecurrenceSeriesDetail(db, orgId, c.req.valid('param').id, actorId);
      return ok(c, RecurrenceSeriesDetailOut, detail);
    },
  )
  .post(
    '/:id/lifecycle',
    canonicalRecurrenceAccess,
    capabilityGuard('contribute'),
    apiDoc({
      tag: 'Recurrence',
      summary: 'Change recurrence lifecycle',
      capability: 'contribute',
      response: RecurrenceSeriesOut,
      description:
        'Pause, resume, or permanently end a recurrence series. The transition is idempotent and never deletes historical occurrences or generated work.',
    }),
    zParam(idParam),
    zJson(RecurrenceSeriesLifecycle),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const series = await transitionRecurrenceSeries(
        db,
        orgId,
        c.req.valid('param').id,
        c.req.valid('json'),
        actorId,
      );
      return ok(c, RecurrenceSeriesOut, series);
    },
  )
  .post(
    '/:id/materialize',
    canonicalRecurrenceAccess,
    capabilityGuard('contribute'),
    apiDoc({
      tag: 'Recurrence',
      summary: 'Create a series occurrence',
      capability: 'contribute',
      response: RecurrenceSeriesDetailOut,
      description:
        'Create one manual or explicitly dated occurrence as ordinary Docket work. Repeating the same request does not create another occurrence. The created work retains its link to the recurrence series.',
    }),
    zParam(idParam),
    zJson(MaterializeSeriesOccurrence),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      await materializeSeriesOccurrence(db, {
        organizationId: orgId,
        actorId,
        seriesId: id,
        scheduledFor: body.scheduledFor ?? utcCalendarDate(),
        occurrenceKey: body.occurrenceKey,
      });
      const detail = await loadRecurrenceSeriesDetail(db, orgId, id, actorId);
      return ok(c, RecurrenceSeriesDetailOut, detail);
    },
  )
  .post(
    '/:id/edits',
    canonicalRecurrenceAccess,
    capabilityGuard('contribute'),
    apiDoc({
      tag: 'Recurrence',
      summary: 'Edit recurrence scope',
      capability: 'contribute',
      response: RecurrenceSeriesDetailOut,
      description:
        'Resolve, skip, cancel, or reschedule one occurrence, or append a trigger revision effective from a future date. Past process instances remain immutable.',
    }),
    zParam(idParam),
    zJson(SeriesEdit),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      let detail = await editRecurrenceSeries(db, {
        organizationId: orgId,
        actorId,
        seriesId: c.req.valid('param').id,
        edit: c.req.valid('json'),
        onRetired: async (work) => {
          await Promise.all([
            ...work.taskIds.map((id) => enqueueSearchDelete(orgId, 'task', id)),
            ...work.projectIds.map((id) => enqueueSearchDelete(orgId, 'project', id)),
          ]);
        },
      });
      const edit = c.req.valid('json');
      if (edit.scope === 'future') {
        await materializeRecurrenceSeriesWindow(db, {
          organizationId: orgId,
          seriesId: c.req.valid('param').id,
          actorId,
          asOf: utcCalendarDate(),
        });
        detail = await loadRecurrenceSeriesDetail(db, orgId, c.req.valid('param').id, actorId);
      }
      return ok(c, RecurrenceSeriesDetailOut, detail);
    },
  );

/** What a caller receives after creating a recurring task. */
type RecurringTaskCreatedResponse = ReturnType<typeof ok<typeof RecurringTaskCreated>>;

/** One-call ordinary-task composer endpoint backed by the general process and series model. */
export const recurringTaskRoutes = new Hono<AppEnv>().post(
  '/',
  capabilityGuard('contribute'),
  apiDoc({
    tag: 'Recurrence',
    summary: 'Create a recurring task',
    capability: 'contribute',
    response: RecurringTaskCreated,
    description:
      'Create a repeating task in one call. Docket creates the recurrence rule and the tasks in its current rolling window. A completion-anchored rule creates its first task immediately. An optional Idempotency-Key atomically retains the created rule for 48 hours. Retrying the same request finishes creating its tasks without creating a second rule. Reusing the key with changed input returns 422.',
    extra: {
      'x-docket-idempotency': 'atomic-receipt',
      parameters: [
        {
          name: 'Idempotency-Key',
          in: 'header',
          required: false,
          description:
            'Caller-owned retry identity retained for 48 hours. Reuse it only with the identical request.',
          schema: { type: 'string', minLength: 1 },
        },
      ],
    },
  }),
  captureIdempotencyBody,
  zJson(RecurringTaskCreate),
  materializeCreatedRecurringTask,
  idempotencyFor('atomic-receipt'),
  async (c) => {
    const series = await createRecurringTaskWithReceipt(c, c.req.valid('json'));
    // `materializeCreatedRecurringTask` turns the series into the response a caller reads, so the
    // typed client has to see that response instead of the stored series.
    return ok(c, RecurrenceSeriesOut, series) as unknown as RecurringTaskCreatedResponse;
  },
);

export default recurrenceSeriesRoutes;
