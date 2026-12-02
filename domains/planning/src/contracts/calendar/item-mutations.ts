/**
 * `domain packages` — calendar item creation, patch, and outbox write DTOs.
 */
import { z } from 'zod';

import { DateString } from '../../date-time';
import { CalendarLayerId, WorkPlaceId } from '../../ids';
import { CalendarItemStatus } from './primitives';

/** User intent for creating a new Docket-owned calendar item. */
export const CalendarItemCreateIntent = z.enum(['event', 'timebox']).meta({
  id: 'CalendarItemCreateIntent',
  description: 'Whether quick create should produce a native event or a first-class timebox.',
});
/** Calendar-item create-intent value. */
export type CalendarItemCreateIntent = z.infer<typeof CalendarItemCreateIntent>;

/** Fields shared by legacy native-block and intent-based calendar item creation. */
const CalendarItemCreateFields = z.object({
  title: z.string().min(1).describe('Block title. Required, non-empty.'),
  description: z.string().optional().describe('Optional description/body for the block.'),
  location: z.string().optional().describe('Optional location for the block.'),
  workPlaceId: WorkPlaceId.optional().describe('Optional canonical saved-place binding.'),
  timezone: z.string().optional().describe('Optional timezone id for the block.'),
  endTimezone: z
    .string()
    .optional()
    .describe('Optional timed end timezone; omitted uses `timezone`.'),
  startsAt: z
    .string()
    .optional()
    .describe('Timed start timestamp; provide together with `endsAt` for a timed block.'),
  endsAt: z
    .string()
    .optional()
    .describe('Timed end timestamp; provide together with `startsAt` for a timed block.'),
  allDayStartDate: DateString.optional().describe(
    'All-day start date; provide together with `allDayEndDate` for an all-day block.',
  ),
  allDayEndDate: DateString.optional().describe(
    'All-day exclusive end date; provide together with `allDayStartDate` for an all-day block.',
  ),
  status: CalendarItemStatus.optional().describe(
    "Initial status; omitted defaults server-side (typically 'confirmed').",
  ),
  layerId: CalendarLayerId.optional().describe(
    "Target native layer id; omitted uses the caller's default native layer.",
  ),
});

/** Body for creating a Docket-owned event or timebox, with legacy native-block compatibility. */
export const CalendarItemCreate = z
  .union([
    CalendarItemCreateFields.extend({
      kind: z.literal('native_block').describe('Legacy native-block create discriminator.'),
      intent: z.never().optional(),
    }),
    CalendarItemCreateFields.extend({
      intent: CalendarItemCreateIntent.describe('Create a native event or first-class timebox.'),
      kind: z.never().optional(),
    }),
  ])
  .refine(
    (v) =>
      (v.startsAt !== undefined && v.endsAt !== undefined) ||
      (v.allDayStartDate !== undefined && v.allDayEndDate !== undefined),
    {
      path: ['startsAt'],
      message: 'A calendar event requires either timed bounds or all-day date bounds',
    },
  )
  .meta({
    id: 'CalendarItemCreate',
    description:
      'Create a Docket-native event or timebox while accepting the legacy native-block shape.',
  });
/** Validated calendar-item-create body. */
export type CalendarItemCreate = z.infer<typeof CalendarItemCreate>;

/**
 * Body for patching a calendar item's core fields.
 *
 * @remarks
 * For the clearable text fields (`description`, `location`) an empty string means "clear
 * the field" — the server maps `''` to `NULL`. A time-shape change must send the complete
 * new shape (both timed bounds, or both all-day dates); this schema validates only that at
 * least one field is present, not cross-field time consistency.
 */
export const CalendarItemUpdate = z
  .object({
    title: z.string().min(1).optional().describe('New title (non-empty). Omit to leave unchanged.'),
    description: z
      .string()
      .optional()
      .describe(
        'New description. An empty string clears it (mapped to NULL server-side). Omit to leave unchanged.',
      ),
    location: z
      .string()
      .optional()
      .describe(
        'New location. An empty string clears it (mapped to NULL server-side). Omit to leave unchanged.',
      ),
    workPlaceId: WorkPlaceId.nullable()
      .optional()
      .describe('New canonical saved-place binding; null clears it.'),
    timezone: z.string().optional().describe('New timezone id. Omit to leave unchanged.'),
    endTimezone: z
      .string()
      .nullable()
      .optional()
      .describe('New timed end timezone; null clears the separate end-zone override.'),
    startsAt: z
      .string()
      .optional()
      .describe(
        'New timed start timestamp. Send together with `endsAt` to change the timed shape.',
      ),
    endsAt: z
      .string()
      .optional()
      .describe(
        'New timed end timestamp. Send together with `startsAt` to change the timed shape.',
      ),
    allDayStartDate: DateString.optional().describe(
      'New all-day start date. Send together with `allDayEndDate` to change the all-day shape.',
    ),
    allDayEndDate: DateString.optional().describe(
      'New all-day exclusive end date. Send together with `allDayStartDate` to change the all-day shape.',
    ),
  })
  .refine(
    (v) =>
      v.title !== undefined ||
      v.description !== undefined ||
      v.location !== undefined ||
      v.workPlaceId !== undefined ||
      v.timezone !== undefined ||
      v.endTimezone !== undefined ||
      v.startsAt !== undefined ||
      v.endsAt !== undefined ||
      v.allDayStartDate !== undefined ||
      v.allDayEndDate !== undefined,
    { path: ['title'], message: 'At least one calendar item field is required' },
  )
  .meta({ id: 'CalendarItemUpdate', description: "Patch a calendar item's core fields." });
/** Validated calendar-item-update body. */
export type CalendarItemUpdate = z.infer<typeof CalendarItemUpdate>;

/**
 * The typed shape of a provider-bound write queued in the `calendar_item_write` outbox.
 *
 * @remarks
 * Mirrors {@link CalendarItemUpdate}'s field semantics (an empty string clears
 * `description`/`location`) but drops its refine — an outbox row always carries at least
 * one field by construction, and is written by the write service, never validated
 * directly from a request body. Every field is optional and plain (never
 * `.nullable().optional()`): a shape-switching time patch always carries BOTH fields of
 * its active shape (never a lone field), which is what lets adapters build a
 * shape-consistent `start`/`end` object without re-deriving the item's prior shape.
 */
export const CalendarItemWritePatch = z
  .object({
    title: z.string().optional().describe('New title.'),
    description: z.string().optional().describe("New description; '' clears it."),
    location: z.string().optional().describe("New location; '' clears it."),
    timezone: z.string().optional().describe('New timezone id for a timed shape.'),
    endTimezone: z
      .string()
      .nullable()
      .optional()
      .describe('New timed end timezone; null uses `timezone`.'),
    startsAt: z.string().optional().describe('New timed start timestamp (ISO 8601).'),
    endsAt: z.string().optional().describe('New timed end timestamp (ISO 8601).'),
    allDayStartDate: DateString.optional().describe('New all-day start date.'),
    allDayEndDate: DateString.optional().describe('New all-day exclusive end date.'),
  })
  .meta({
    id: 'CalendarItemWritePatch',
    description: 'The typed shape of a provider-bound write queued in the outbox.',
  });
/** Calendar-item write-patch value. */
export type CalendarItemWritePatch = z.infer<typeof CalendarItemWritePatch>;
