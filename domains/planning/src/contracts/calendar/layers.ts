/**
 * `domain packages` — calendar layer read and update DTOs.
 */
import { z } from 'zod';

import { CalendarConnectionId, CalendarLayerId } from '../../ids';
import {
  CalendarLayerSourceKind,
  CalendarProvider,
  CalendarProviderIdentity,
  CalendarSourceManagement,
  CalendarSourceRelationship,
} from './primitives';

/** One renderable stream of calendar items — a provider calendar, native blocks, etc. */
export const CalendarLayerOut = z
  .object({
    id: CalendarLayerId.describe('Calendar layer id.'),
    connectionId: CalendarConnectionId.nullable().describe(
      'Owning linked account; null for Docket-native layers.',
    ),
    provider: CalendarProvider.nullable().describe(
      'Backing provider; null for Docket-native layers.',
    ),
    sourceKind: CalendarLayerSourceKind.describe("How this layer's items are populated."),
    externalLayerId: z
      .string()
      .nullable()
      .describe('Provider calendar id backing this layer; null for native layers.'),
    sourceIdentity: CalendarProviderIdentity.nullable()
      .optional()
      .describe('Opaque logical-source identity; null for native or unmigrated layers.'),
    sourceRelationship: CalendarSourceRelationship.nullable()
      .optional()
      .describe('How this account relates to the provider calendar source.'),
    sourceManagement: CalendarSourceManagement.optional().describe(
      'Provider-neutral source-management capabilities.',
    ),
    suggestedGroupKey: z
      .string()
      .nullable()
      .optional()
      .describe('Adapter-issued key for a likely logical-source group that needs confirmation.'),
    title: z.string().describe('Layer display title.'),
    description: z.string().nullable().describe('Layer description, if any.'),
    timezone: z.string().nullable().describe('Layer timezone id, when known.'),
    color: z.string().nullable().describe('Layer color, usually hex.'),
    accessRole: z
      .string()
      .nullable()
      .describe('Provider access role for this layer, if applicable.'),
    primary: z.boolean().describe("Whether this is the account's primary calendar layer."),
    selected: z.boolean().describe('Whether this layer is currently selected for rendering.'),
    visibleByDefault: z
      .boolean()
      .describe('Whether the global default visibility includes this layer.'),
    editableCore: z
      .boolean()
      .describe('Whether items on this layer support core-field edits (e.g. native layers).'),
    lastSyncedAt: z
      .string()
      .nullable()
      .describe('Most recent successful sync timestamp; null if never synced.'),
    lastError: z.string().nullable().describe('Most recent sync error, if any.'),
    watchExpiresAt: z
      .string()
      .nullable()
      .describe('Provider push-notification channel expiry, if subscribed.'),
    createdAt: z.string().describe('Layer creation timestamp.'),
    updatedAt: z.string().describe('Layer update timestamp.'),
  })
  .meta({
    id: 'CalendarLayerOut',
    description: 'One renderable stream of calendar items (provider calendar, native blocks, etc).',
  });
/** Calendar-layer value. */
export type CalendarLayerOut = z.infer<typeof CalendarLayerOut>;

/** Body for updating a calendar layer's visibility or (for native layers) display settings. */
export const CalendarLayerUpdate = z
  .object({
    selected: z.boolean().optional().describe('Whether the layer is selected for rendering.'),
    visibleByDefault: z
      .boolean()
      .optional()
      .describe('Whether the global default visibility includes the layer.'),
    title: z
      .string()
      .min(1)
      .optional()
      .describe('New layer title. Only honored for native layers server-side.'),
    color: z
      .string()
      .optional()
      .describe('New layer color. Only honored for native layers server-side.'),
  })
  .refine(
    (v) =>
      v.selected !== undefined ||
      v.visibleByDefault !== undefined ||
      v.title !== undefined ||
      v.color !== undefined,
    { path: ['selected'], message: 'At least one calendar layer field is required' },
  )
  .meta({
    id: 'CalendarLayerUpdate',
    description: "Update a calendar layer's visibility or (for native layers) display settings.",
  });
/** Validated calendar-layer-update body. */
export type CalendarLayerUpdate = z.infer<typeof CalendarLayerUpdate>;

/** List of calendar layers for the signed-in user. */
export const CalendarLayersOut = z
  .object({
    items: z
      .array(CalendarLayerOut)
      .describe('Every calendar layer for the signed-in user, selected or not.'),
  })
  .meta({
    id: 'CalendarLayersOut',
    description: 'List of calendar layers for the signed-in user.',
  });
/** Calendar-layers list value. */
export type CalendarLayersOut = z.infer<typeof CalendarLayersOut>;
