/**
 * `domain packages` — calendar item read models and range-query DTOs.
 */
import { z } from 'zod';

import { OrganizationId } from '@docket/identity-access/ids';
import { TaskId } from '@docket/work/ids';
import { CalendarBlocksTime, CalendarProviderEventType } from '../calendar-provider-semantics';
import { DateString } from '../../date-time';
import { CalendarConnectionId, CalendarItemId, CalendarLayerId, WorkPlaceId } from '../../ids';
import { CalendarLayerOut } from './layers';
import {
  CalendarItemKind,
  CalendarItemPermission,
  CalendarItemStatus,
  CalendarItemSyncState,
  CalendarItemTaskRole,
  CalendarProvider,
  CalendarProviderIdentity,
} from './primitives';
import { CalendarEventAttendee, CalendarEventOrganizer } from './provider-events';

/**
 * A safe per-viewer task summary for workspace/task-stack rendering next to a calendar item.
 *
 * @remarks
 * `done` mirrors the task's workflow-state category rather than the raw `state` key: the
 * owning team's `workflow_states` maps `state` onto a {@link WorkflowStateType}, and `done`
 * is true when that type is terminal (`completed` or `canceled`) — the same "doneish"
 * convention `TaskDetail.completedAt`/`canceledAt` derive from. Serializers can compute this
 * cheaply alongside a task read without exposing the full workflow config here.
 */
export const CalendarItemLinkedTaskOut = z
  .object({
    taskId: TaskId.describe('Linked task id.'),
    organizationId: OrganizationId.describe('Owning org of the linked task.'),
    role: CalendarItemTaskRole.describe('The role this task plays relative to the calendar item.'),
    sort: z.number().int().describe('Sort order among tasks linked to the same calendar item.'),
    note: z.string().nullable().describe('Optional note about the link.'),
    title: z.string().describe("Linked task's title, for display without a second fetch."),
    state: z.string().describe("Linked task's current workflow-state key."),
    done: z
      .boolean()
      .describe(
        "Whether the linked task's current state maps to a terminal workflow-state type ('completed' or 'canceled').",
      ),
  })
  .meta({
    id: 'CalendarItemLinkedTaskOut',
    description: 'A safe per-viewer task summary for workspace/task-stack rendering.',
  });
/** Calendar-item linked-task value. */
export type CalendarItemLinkedTaskOut = z.infer<typeof CalendarItemLinkedTaskOut>;

/** One visible time object on a calendar layer — a provider event, native block, or timebox. */
export const CalendarItemOut = z
  .object({
    id: CalendarItemId.describe('Calendar item id.'),
    layerId: CalendarLayerId.describe('Owning layer id.'),
    connectionId: CalendarConnectionId.nullable().describe(
      'Owning linked account; null for native/local items.',
    ),
    kind: CalendarItemKind.describe('The kind of time object this item represents.'),
    provider: CalendarProvider.nullable().describe(
      'Backing provider; null for Docket-native items.',
    ),
    providerEventType: CalendarProviderEventType.nullable()
      .optional()
      .describe('Recognized provider event semantics; null or omitted when unavailable.'),
    blocksTime: CalendarBlocksTime,
    externalCalendarId: z
      .string()
      .nullable()
      .describe('Provider calendar id; null for native items.'),
    externalEventId: z.string().nullable().describe('Provider event id; null for native items.'),
    eventIdentity: CalendarProviderIdentity.nullable()
      .optional()
      .describe('Opaque provider identity shared by equivalent event copies.'),
    occurrenceIdentity: z
      .string()
      .nullable()
      .optional()
      .describe('Provider occurrence discriminator when event identity represents a series.'),
    recurringEventId: z
      .string()
      .nullable()
      .describe('Provider recurring-series id, if this instance belongs to one.'),
    recurrenceInstanceKey: z
      .string()
      .nullable()
      .describe('Provider key identifying this occurrence within a recurring series.'),
    status: CalendarItemStatus.describe('Display/scheduling status.'),
    title: z.string().describe('Item title.'),
    description: z.string().nullable().describe('Item description/body, if present.'),
    location: z.string().nullable().describe('Item location, if present.'),
    workPlaceId: WorkPlaceId.nullable()
      .default(null)
      .describe('Canonical saved-place binding; independent of free-form display location text.'),
    htmlLink: z.url().nullable().describe('Provider deep link to the item, if applicable.'),
    startsAt: z.string().nullable().describe('Timed item start timestamp; null for all-day.'),
    endsAt: z.string().nullable().describe('Timed item end timestamp; null for all-day.'),
    allDayStartDate: DateString.nullable().describe('All-day start date; null for timed items.'),
    allDayEndDate: DateString.nullable().describe(
      'All-day exclusive end date; null for timed items.',
    ),
    timezone: z.string().nullable().describe('Item timezone id, when known.'),
    endTimezone: z
      .string()
      .nullable()
      .optional()
      .describe('Timed item end timezone when it differs from `timezone`; null otherwise.'),
    organizer: CalendarEventOrganizer.nullable().describe('Item organizer details, if applicable.'),
    attendees: z.array(CalendarEventAttendee).describe('Item attendees, if applicable.'),
    permissions: CalendarItemPermission.describe(
      'Normalized per-item edit/delete permissions for the viewer.',
    ),
    syncState: CalendarItemSyncState.describe(
      'Outbox sync state relative to the provider, when provider-bound.',
    ),
    hasConflict: z
      .boolean()
      .describe('Whether this item currently has an unresolved local/provider write conflict.'),
    updatedExternalAt: z.string().nullable().describe('Provider updated timestamp, if present.'),
    archivedAt: z
      .string()
      .nullable()
      .describe('When this item was archived/soft-deleted; null while active.'),
    linkedTasks: z.array(CalendarItemLinkedTaskOut).describe('Tasks linked to this calendar item.'),
    createdAt: z.string().describe('Local creation timestamp.'),
    updatedAt: z.string().describe('Local update timestamp.'),
  })
  .refine(
    (v) =>
      (v.startsAt !== null && v.endsAt !== null) ||
      (v.allDayStartDate !== null && v.allDayEndDate !== null),
    {
      path: ['startsAt'],
      message: 'A calendar event requires either timed bounds or all-day date bounds',
    },
  )
  .meta({
    id: 'CalendarItemOut',
    description: 'One visible time object on a calendar layer.',
  });
/** Calendar-item value. */
export type CalendarItemOut = z.infer<typeof CalendarItemOut>;

/** A time-range query for calendar items across selected layers. */
export const CalendarRangeQuery = z
  .object({
    start: z.iso.datetime().describe('Range start (ISO 8601 datetime, inclusive).'),
    end: z.iso.datetime().describe('Range end (ISO 8601 datetime, exclusive).'),
    layerIds: z
      .array(CalendarLayerId)
      .optional()
      .describe('Restrict to these layer ids; omitted returns items across every selected layer.'),
    kinds: z
      .array(CalendarItemKind)
      .optional()
      .describe('Restrict to these item kinds; omitted returns every kind.'),
  })
  .refine((v) => v.end > v.start, {
    path: ['end'],
    message: '`end` must be after `start`',
  })
  .meta({
    id: 'CalendarRangeQuery',
    description: 'A time-range query for calendar items across selected layers.',
  });
/** Calendar-range-query value. */
export type CalendarRangeQuery = z.infer<typeof CalendarRangeQuery>;

/** Result of a {@link CalendarRangeQuery}: items across the window plus their layers. */
export const CalendarItemsRangeOut = z
  .object({
    layers: z
      .array(CalendarLayerOut)
      .describe(
        'The selected layers touched by this range (same set `readCalendarLayers` would filter to).',
      ),
    items: z.array(CalendarItemOut).describe('Calendar items overlapping the queried range.'),
  })
  .meta({
    id: 'CalendarItemsRangeOut',
    description: 'Calendar items overlapping a queried range, plus the layers they belong to.',
  });
/** Calendar-items-range value. */
export type CalendarItemsRangeOut = z.infer<typeof CalendarItemsRangeOut>;
