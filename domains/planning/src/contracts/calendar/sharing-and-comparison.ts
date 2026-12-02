/**
 * `domain packages` — workspace layer sharing and people schedule comparison DTOs.
 */
import { z } from 'zod';

import { ActorId, OrganizationId } from '@docket/identity-access/ids';
import { DateString } from '../../date-time';
import { CalendarItemId, CalendarLayerId } from '../../ids';
import { CalendarItemKind } from './primitives';

/** Detail level granted when a personal calendar layer is shared into a workspace. */
export const CalendarLayerShareAccess = z.enum(['details', 'busy']).meta({
  id: 'CalendarLayerShareAccess',
  description: 'Share full item details or only redacted busy windows.',
});
/** Calendar-layer share-access value. */
export type CalendarLayerShareAccess = z.infer<typeof CalendarLayerShareAccess>;

/** One personal calendar layer shared into an organization. */
export const CalendarLayerShareOut = z
  .object({
    layerId: CalendarLayerId.describe('Shared personal calendar layer.'),
    organizationId: OrganizationId.describe('Workspace receiving the layer.'),
    access: CalendarLayerShareAccess.describe('Detail level visible to workspace members.'),
    createdBy: ActorId.describe('Workspace actor who created the share.'),
    createdAt: z.string().describe('Share creation timestamp.'),
    updatedAt: z.string().describe('Share update timestamp.'),
  })
  .meta({
    id: 'CalendarLayerShareOut',
    description: 'A personal calendar layer shared into a workspace.',
  });
/** Calendar-layer share value. */
export type CalendarLayerShareOut = z.infer<typeof CalendarLayerShareOut>;

/** Body for sharing or updating a personal calendar layer in a workspace. */
export const CalendarLayerShareCreate = z
  .object({
    layerId: CalendarLayerId.describe('Personal calendar layer exposed to the workspace.'),
    access: CalendarLayerShareAccess.default('details').describe(
      'Detail level granted to workspace members; defaults to item details.',
    ),
  })
  .meta({
    id: 'CalendarLayerShareCreate',
    description: 'Expose one personal calendar layer to the workspace in the route.',
  });
/** Calendar-layer share-create body. */
export type CalendarLayerShareCreate = z.infer<typeof CalendarLayerShareCreate>;

/** Body for replacing all layer exposures in the workspace in the route. */
export const CalendarLayerSharesReplace = z
  .object({
    shares: z
      .array(CalendarLayerShareCreate)
      .describe('Complete replacement set of layer exposures for the workspace.'),
  })
  .meta({
    id: 'CalendarLayerSharesReplace',
    description: 'Replace all personal calendar layer exposures for one workspace.',
  });
/** Calendar-layer share replacement body. */
export type CalendarLayerSharesReplace = z.infer<typeof CalendarLayerSharesReplace>;

/** Query for comparing several workspace members over one bounded time range. */
export const ScheduleComparisonQuery = z
  .object({
    start: z.iso.datetime().describe('Comparison range start, inclusive.'),
    end: z.iso.datetime().describe('Comparison range end, exclusive.'),
    actorIds: z
      .array(ActorId)
      .min(1)
      .describe('Workspace actors whose schedules should be compared.'),
  })
  .refine((value) => value.end > value.start, {
    path: ['end'],
    message: '`end` must be after `start`',
  })
  .meta({
    id: 'ScheduleComparisonQuery',
    description: 'Compare workspace-member schedules over a bounded time range.',
  });
/** Schedule-comparison query value. */
export type ScheduleComparisonQuery = z.infer<typeof ScheduleComparisonQuery>;

/** Time fields shared by detailed and redacted comparison items. */
const ScheduleComparisonTimeFields = z.object({
  startsAt: z.string().nullable().describe('Timed start; null for an all-day item.'),
  endsAt: z.string().nullable().describe('Timed end; null for an all-day item.'),
  allDayStartDate: DateString.nullable().describe('All-day start date; null for a timed item.'),
  allDayEndDate: DateString.nullable().describe(
    'All-day exclusive end date; null for a timed item.',
  ),
});

/** One permission-safe schedule item in a people comparison. */
export const ScheduleComparisonItemOut = z
  .discriminatedUnion('access', [
    ScheduleComparisonTimeFields.extend({
      access: z.literal('busy'),
    }),
    ScheduleComparisonTimeFields.extend({
      access: z.literal('details'),
      itemId: CalendarItemId.describe('Visible calendar item id.'),
      layerId: CalendarLayerId.describe('Visible calendar layer id.'),
      kind: CalendarItemKind.describe('Visible item kind.'),
      title: z.string().describe('Visible item title.'),
    }),
  ])
  .refine(
    (value) =>
      (value.startsAt !== null && value.endsAt !== null) ||
      (value.allDayStartDate !== null && value.allDayEndDate !== null),
    {
      path: ['startsAt'],
      message: 'A comparison item requires timed or all-day bounds',
    },
  )
  .meta({
    id: 'ScheduleComparisonItemOut',
    description:
      'A schedule item that structurally omits ids, kind, and title when access is busy-only.',
  });
/** Schedule-comparison item value. */
export type ScheduleComparisonItemOut = z.infer<typeof ScheduleComparisonItemOut>;

/** One workspace member's permission-filtered schedule. */
export const ScheduleComparisonPersonOut = z
  .object({
    actorId: ActorId.describe('Workspace actor whose schedule is represented.'),
    displayName: z.string().describe('Display name for the comparison lane header.'),
    avatar: z.string().nullable().describe('Avatar URL, or null when the actor has none.'),
    timezone: z.string().nullable().describe("Actor's calendar timezone, when known."),
    items: z.array(ScheduleComparisonItemOut).describe('Visible details or redacted busy windows.'),
  })
  .meta({
    id: 'ScheduleComparisonPersonOut',
    description: "One workspace member's permission-filtered schedule.",
  });
/** Schedule-comparison person value. */
export type ScheduleComparisonPersonOut = z.infer<typeof ScheduleComparisonPersonOut>;

/** Permission-safe schedule comparison response. */
export const ScheduleComparisonOut = z
  .object({
    start: z.string().describe('Comparison range start.'),
    end: z.string().describe('Comparison range end.'),
    people: z.array(ScheduleComparisonPersonOut).describe('Schedules grouped by workspace actor.'),
  })
  .meta({
    id: 'ScheduleComparisonOut',
    description: 'Permission-safe schedules for several workspace members.',
  });
/** Schedule-comparison response value. */
export type ScheduleComparisonOut = z.infer<typeof ScheduleComparisonOut>;
