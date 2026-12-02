/**
 * `domain packages` — calendar-item task link and item-to-item relation DTOs.
 */
import { z } from 'zod';

import { ActorId, OrganizationId, TeamId } from '@docket/identity-access/ids';
import { TaskId } from '@docket/work/ids';
import { TaskOut } from '@docket/work/task-model';
import { CalendarItemId } from '../../ids';
import { CalendarItemKind, CalendarItemTaskRole } from './primitives';

/** A link between a calendar item and a task. */
export const CalendarItemTaskLinkOut = z
  .object({
    calendarItemId: CalendarItemId.describe('Linked calendar item id.'),
    taskId: TaskId.describe('Linked task id.'),
    organizationId: OrganizationId.describe('Owning org of the linked task.'),
    role: CalendarItemTaskRole.describe('The role this task plays relative to the calendar item.'),
    sort: z.number().int().describe('Sort order among tasks linked to the same calendar item.'),
    note: z.string().nullable().describe('Optional note about the link.'),
    createdBy: ActorId.describe('Actor who created the link.'),
    createdAt: z.string().describe('Link creation timestamp.'),
  })
  .meta({
    id: 'CalendarItemTaskLinkOut',
    description: 'A link between a calendar item and a task.',
  });
/** Calendar-item task-link value. */
export type CalendarItemTaskLinkOut = z.infer<typeof CalendarItemTaskLinkOut>;

/**
 * Body for linking a task to a calendar item — either an existing task (`mode: 'link'`)
 * or a newly created one (`mode: 'create'`).
 */
export const CalendarItemTaskLinkCreate = z
  .discriminatedUnion('mode', [
    z.object({
      mode: z.literal('link').describe('Link an existing task to the calendar item.'),
      organizationId: OrganizationId.describe(
        "Org owning the task to link. Must match the calendar item viewer's access.",
      ),
      taskId: TaskId.describe('Existing task id to link.'),
      role: CalendarItemTaskRole.optional().describe(
        "Role for the link; omitted defaults server-side (typically 'related').",
      ),
      note: z.string().optional().describe('Optional note about the link.'),
    }),
    z.object({
      mode: z.literal('create').describe('Create a new task and link it to the calendar item.'),
      organizationId: OrganizationId.describe('Org the new task is created in.'),
      teamId: TeamId.optional().describe('Team for the new task; omitted uses the default team.'),
      title: z
        .string()
        .min(1)
        .optional()
        .describe('Task title override; omitted derives from the calendar item title.'),
      note: z.string().optional().describe('Optional note about the link.'),
      role: CalendarItemTaskRole.optional().describe(
        "Role for the link; omitted defaults server-side (typically 'related').",
      ),
    }),
  ])
  .meta({
    id: 'CalendarItemTaskLinkCreate',
    description: 'Link an existing task, or create and link a new one, to a calendar item.',
  });
/** Validated calendar-item task-link-create body. */
export type CalendarItemTaskLinkCreate = z.infer<typeof CalendarItemTaskLinkCreate>;

/** Result of linking a task to a calendar item — the link row plus the (possibly newly created) task. */
export const CalendarItemTaskLinkResultOut = z
  .object({
    link: CalendarItemTaskLinkOut.describe('The created calendar-item/task link.'),
    task: TaskOut.describe("The linked task — newly created for `mode: 'create'`."),
  })
  .meta({
    id: 'CalendarItemTaskLinkResultOut',
    description: 'Result of linking a task to a calendar item.',
  });
/** Calendar-item task-link result value. */
export type CalendarItemTaskLinkResultOut = z.infer<typeof CalendarItemTaskLinkResultOut>;

/** The directed relationship one calendar item has to another. */
export const CalendarItemRelationRole = z.enum(['contained', 'related', 'follow_up']).meta({
  id: 'CalendarItemRelationRole',
  description:
    'A directed calendar-item relationship: the target is contained by the source, the two are ' +
    'generally related, or the target is a scheduler-created debrief that follows up on the source.',
});
/** Calendar-item relation-role value. */
export type CalendarItemRelationRole = z.infer<typeof CalendarItemRelationRole>;

/** A directed relationship between two calendar items. */
export const CalendarItemRelationOut = z
  .object({
    sourceItemId: CalendarItemId.describe('Calendar item the relationship starts from.'),
    targetItemId: CalendarItemId.describe('Calendar item the relationship points to.'),
    targetTitle: z.string().optional().describe('Current target title when expanded by a read.'),
    targetKind: CalendarItemKind.optional().describe(
      'Current target kind when expanded by a read.',
    ),
    role: CalendarItemRelationRole.describe('How the source relates to the target.'),
    createdByUserId: z.string().min(1).describe('User who created the relationship.'),
    createdAt: z.string().describe('Relationship creation timestamp.'),
  })
  .meta({
    id: 'CalendarItemRelationOut',
    description: 'A directed relationship between two calendar items.',
  });
/** Calendar-item relation value. */
export type CalendarItemRelationOut = z.infer<typeof CalendarItemRelationOut>;

/** Body for relating the calendar item in the route to another item. */
export const CalendarItemRelationCreate = z
  .object({
    targetItemId: CalendarItemId.describe('Calendar item the route item relates to.'),
    role: CalendarItemRelationRole.default('related').describe(
      'Directed relationship role; defaults to a general association.',
    ),
  })
  .meta({
    id: 'CalendarItemRelationCreate',
    description: 'Create a directed relationship from one calendar item to another.',
  });
/** Calendar-item relation-create body. */
export type CalendarItemRelationCreate = z.infer<typeof CalendarItemRelationCreate>;
