/**
 * `domain packages` — calendar sync results, logical source groups, and settings DTOs.
 */
import { z } from 'zod';

import { CalendarConnectionId, CalendarLayerId, CalendarSourceGroupId } from '../../ids';
import { CalendarLayerOut } from './layers';
import { CalendarSourceManagement, CalendarSourceRelationship } from './primitives';
import { CalendarConnectionOut, CalendarListOut } from './provider-events';

/** Result of syncing linked calendar accounts/layers/items. */
export const CalendarSyncResultOut = z
  .object({
    connections: z.number().int().nonnegative().describe('Linked accounts processed.'),
    calendars: z.number().int().nonnegative().describe('Calendars processed.'),
    eventsCreated: z.number().int().nonnegative().describe('Events inserted locally.'),
    eventsUpdated: z.number().int().nonnegative().describe('Events updated locally.'),
    eventsDeleted: z.number().int().nonnegative().describe('Events removed or archived locally.'),
    errors: z.array(z.string()).describe('Non-fatal per-account or per-calendar sync errors.'),
    layers: z.number().int().nonnegative().describe('Calendar layers processed.'),
    itemsCreated: z.number().int().nonnegative().describe('Calendar items inserted locally.'),
    itemsUpdated: z.number().int().nonnegative().describe('Calendar items updated locally.'),
    itemsArchived: z
      .number()
      .int()
      .nonnegative()
      .describe('Calendar items removed or archived locally.'),
    writesApplied: z
      .number()
      .int()
      .nonnegative()
      .describe('Pending outbox writes successfully applied to the provider.'),
    writesPending: z
      .number()
      .int()
      .nonnegative()
      .describe('Outbox writes still queued (not yet applied or failed).'),
    conflicts: z
      .number()
      .int()
      .nonnegative()
      .describe('Calendar items left in an unresolved local/provider conflict state.'),
  })
  .meta({ id: 'CalendarSyncResultOut', description: 'Calendar sync summary.' });
/** Calendar sync result value. */
export type CalendarSyncResultOut = z.infer<typeof CalendarSyncResultOut>;

/** One physical provider source represented by a logical calendar settings row. */
export const CalendarLogicalSourceOut = z
  .object({
    layerId: CalendarLayerId.describe('Physical provider layer id.'),
    connectionId: CalendarConnectionId.nullable().describe('Linked account supplying the source.'),
    relationship: CalendarSourceRelationship.nullable().describe(
      'How the linked account relates to this source.',
    ),
    management: CalendarSourceManagement.describe('Provider-supported source actions.'),
  })
  .meta({ id: 'CalendarLogicalSourceOut', description: 'One source of a logical calendar.' });
/** Logical calendar source value. */
export type CalendarLogicalSourceOut = z.infer<typeof CalendarLogicalSourceOut>;

/** One logical calendar shown in settings. */
export const CalendarSourceGroupOut = z
  .object({
    id: z.string().min(1).describe('Stable derived or persisted logical calendar group id.'),
    persistedGroupId: CalendarSourceGroupId.nullable().describe(
      'Stored confirmed group id, or null for an exact derived group.',
    ),
    provenance: z
      .enum(['single', 'exact', 'confirmed'])
      .describe('Why these physical sources form one logical calendar.'),
    title: z.string().describe('Display title from the preferred source.'),
    color: z.string().nullable().describe('Display color from the preferred source.'),
    selected: z.boolean().describe('Effective visibility shared by every active source.'),
    visibleByDefault: z.boolean().describe('Default visibility shared by every active source.'),
    preferredLayerId: CalendarLayerId.describe(
      'Physical source used for reads and provider writes.',
    ),
    sources: z
      .array(CalendarLogicalSourceOut)
      .min(1)
      .describe('Active physical sources in the group.'),
  })
  .meta({ id: 'CalendarSourceGroupOut', description: 'One logical group of calendar sources.' });
/** Logical calendar settings row value. */
export type CalendarSourceGroupOut = z.infer<typeof CalendarSourceGroupOut>;

/** A provider-supported likely source group that still needs user confirmation. */
export const CalendarSourceGroupSuggestionOut = z
  .object({
    key: z.string().min(1).describe('Adapter-issued suggestion key.'),
    title: z.string().describe('Suggested logical calendar title.'),
    layerIds: z.array(CalendarLayerId).min(2).describe('Sources proposed for combination.'),
  })
  .meta({
    id: 'CalendarSourceGroupSuggestionOut',
    description: 'A likely logical calendar group awaiting confirmation.',
  });
/** Calendar source-group suggestion value. */
export type CalendarSourceGroupSuggestionOut = z.infer<typeof CalendarSourceGroupSuggestionOut>;

/** Confirm a logical calendar group. */
export const CalendarSourceGroupCreate = z
  .object({
    layerIds: z.array(CalendarLayerId).min(2).describe('Sources to combine.'),
    preferredLayerId: CalendarLayerId.describe('Source to use for reads and writes.'),
  })
  .refine((value) => value.layerIds.includes(value.preferredLayerId), {
    path: ['preferredLayerId'],
    message: 'The preferred source must belong to the group',
  })
  .meta({ id: 'CalendarSourceGroupCreate', description: 'Confirm a logical calendar group.' });
/** Calendar source-group creation value. */
export type CalendarSourceGroupCreate = z.infer<typeof CalendarSourceGroupCreate>;

/** Update one logical calendar atomically. */
export const CalendarSourceGroupUpdate = z
  .object({
    preferredLayerId: CalendarLayerId.optional().describe('Source to use for reads and writes.'),
    selected: z.boolean().optional().describe('Visibility for every group source.'),
    visibleByDefault: z.boolean().optional().describe('Default visibility for every group source.'),
  })
  .refine(
    (value) =>
      value.preferredLayerId !== undefined ||
      value.selected !== undefined ||
      value.visibleByDefault !== undefined,
    { path: ['selected'], message: 'At least one logical calendar field is required' },
  )
  .meta({ id: 'CalendarSourceGroupUpdate', description: 'Update one logical calendar.' });
/** Calendar source-group update value. */
export type CalendarSourceGroupUpdate = z.infer<typeof CalendarSourceGroupUpdate>;

/** Response containing all linked calendar accounts and calendars. */
export const CalendarSettingsOut = z
  .object({
    connections: z.array(CalendarConnectionOut).describe('Linked Google Calendar accounts.'),
    calendars: z.array(CalendarListOut).describe('Calendars across every linked account.'),
    layers: z
      .array(CalendarLayerOut)
      .describe(
        'Every calendar layer for the signed-in user (provider-backed and Docket-native), selected or not.',
      ),
    sourceGroups: z.array(CalendarSourceGroupOut).describe('Logical calendars shown in settings.'),
    sourceGroupSuggestions: z
      .array(CalendarSourceGroupSuggestionOut)
      .describe('Likely groups that remain separate until confirmed.'),
  })
  .meta({ id: 'CalendarSettingsOut', description: 'User-scoped Google Calendar settings.' });
/** Calendar settings value. */
export type CalendarSettingsOut = z.infer<typeof CalendarSettingsOut>;
