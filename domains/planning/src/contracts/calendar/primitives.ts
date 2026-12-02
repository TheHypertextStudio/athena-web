/**
 * `domain packages` — shared primitive enums and value schemas for Calendar DTOs.
 */
import { z } from 'zod';

/** Calendar providers supported by the layered-calendar domain. */
export const CalendarProvider = z.enum(['docket', 'google', 'microsoft']);
/** Calendar provider value. */
export type CalendarProvider = z.infer<typeof CalendarProvider>;

/** An opaque provider-issued identity whose normalization belongs to its adapter. */
export const CalendarProviderIdentity = z
  .object({
    namespace: z.string().min(1).describe('Adapter-owned identity namespace.'),
    value: z.string().min(1).describe('Opaque identity value normalized by the provider adapter.'),
  })
  .meta({
    id: 'CalendarProviderIdentity',
    description: 'An opaque provider-issued calendar source or event identity.',
  });
/** Provider-issued calendar identity value. */
export type CalendarProviderIdentity = z.infer<typeof CalendarProviderIdentity>;

/** How the linked account relates to an external calendar source. */
export const CalendarSourceRelationship = z.enum(['owned', 'direct', 'shared', 'subscribed']).meta({
  id: 'CalendarSourceRelationship',
  description: 'How the linked account relates to an external calendar source.',
});
/** Calendar-source relationship value. */
export type CalendarSourceRelationship = z.infer<typeof CalendarSourceRelationship>;

/** Provider-neutral source-management capabilities for one calendar layer. */
export const CalendarSourceManagement = z
  .object({
    canRemoveSubscription: z
      .boolean()
      .describe('Whether the provider lets this account remove the source subscription.'),
    requiresIncrementalConsent: z
      .boolean()
      .describe('Whether removal needs a wider grant than normal calendar access.'),
  })
  .meta({
    id: 'CalendarSourceManagement',
    description: 'Provider-neutral management capabilities for one calendar source.',
  });
/** Calendar-source management capability value. */
export type CalendarSourceManagement = z.infer<typeof CalendarSourceManagement>;

/** Connection lifecycle for one linked external calendar account. */
export const CalendarConnectionStatus = z.enum([
  'connected',
  'error',
  'disconnected',
  'reauth_required',
]);
/** Calendar connection status value. */
export type CalendarConnectionStatus = z.infer<typeof CalendarConnectionStatus>;

/**
 * A snapshot of the OAuth scopes actually granted for a calendar connection.
 *
 * @remarks
 * Captured after the OAuth handshake (and re-captured on reauth) so the app can tell
 * "connected but read-only" apart from "connected with write access" without re-parsing
 * raw provider scope strings on every request.
 */
export const CalendarScopeState = z
  .object({
    grantedScopes: z
      .array(z.string())
      .describe('Raw OAuth scope strings actually granted by the provider.'),
    calendarRead: z.boolean().describe('Whether the granted scopes include calendar read access.'),
    calendarWrite: z
      .boolean()
      .describe('Whether the granted scopes include calendar write access.'),
    sourceManagement: z
      .boolean()
      .optional()
      .describe('Whether the grant can change the provider calendar-list membership.'),
    capturedAt: z.string().describe('When this scope snapshot was captured (ISO 8601).'),
  })
  .meta({
    id: 'CalendarScopeState',
    description: 'A snapshot of the OAuth scopes actually granted for a calendar connection.',
  });
/** Calendar connection scope-state value. */
export type CalendarScopeState = z.infer<typeof CalendarScopeState>;

/** How a {@link CalendarLayerOut}'s items are populated. */
export const CalendarLayerSourceKind = z
  .enum(['provider_calendar', 'native_blocks', 'task_timeboxes', 'availability'])
  .meta({
    id: 'CalendarLayerSourceKind',
    description:
      "How a layer's items are populated: 'provider_calendar' (synced from a linked external provider calendar), 'native_blocks' (Docket-native time blocks), 'task_timeboxes' (derived from scheduled task timeboxes), or 'availability' (computed free/busy).",
  });
/** Calendar-layer source-kind value. */
export type CalendarLayerSourceKind = z.infer<typeof CalendarLayerSourceKind>;

/** The kind of time object a {@link CalendarItemOut} represents. */
export const CalendarItemKind = z
  .enum([
    'provider_event',
    'native_event',
    'native_block',
    'timebox',
    'task_timebox',
    'availability_block',
  ])
  .meta({
    id: 'CalendarItemKind',
    description:
      'The kind of time object a calendar item represents: provider events, Docket-native events, legacy native blocks, first-class timeboxes, legacy task timeboxes, or computed availability blocks.',
  });
/** Calendar-item-kind value. */
export type CalendarItemKind = z.infer<typeof CalendarItemKind>;

/** A calendar item's display/scheduling status. */
export const CalendarItemStatus = z
  .enum(['confirmed', 'tentative', 'cancelled', 'busy', 'free', 'held', 'conflicted'])
  .meta({
    id: 'CalendarItemStatus',
    description:
      "A calendar item's display/scheduling status: provider-style ('confirmed'/'tentative'/'cancelled'), availability-style ('busy'/'free'/'held'), or 'conflicted' when an unresolved local/provider write conflict exists.",
  });
/** Calendar-item-status value. */
export type CalendarItemStatus = z.infer<typeof CalendarItemStatus>;

/** A calendar item's outbox sync state relative to its provider, when provider-bound. */
export const CalendarItemSyncState = z
  .enum(['clean', 'local_dirty', 'push_pending', 'conflict', 'provider_error'])
  .meta({
    id: 'CalendarItemSyncState',
    description:
      "A calendar item's outbox sync state relative to its provider: 'clean' (no pending local changes), 'local_dirty' (edited locally, not yet queued), 'push_pending' (queued in the write outbox), 'conflict' (local and provider diverged), or 'provider_error' (the last push attempt failed).",
  });
/** Calendar-item-sync-state value. */
export type CalendarItemSyncState = z.infer<typeof CalendarItemSyncState>;

/** The role a linked task plays relative to a calendar item. */
export const CalendarItemTaskRole = z
  .enum(['prep', 'agenda', 'follow_up', 'outcome', 'contained', 'related'])
  .meta({
    id: 'CalendarItemTaskRole',
    description:
      'The role a linked task plays relative to a calendar item: preparation, agenda, follow-up, outcome, contained work, or a general relationship.',
  });
/** Calendar-item-task-role value. */
export type CalendarItemTaskRole = z.infer<typeof CalendarItemTaskRole>;

/** A normalized per-item permission snapshot an adapter emits, independent of provider quirks. */
export const CalendarItemPermission = z
  .object({
    canEditCore: z
      .boolean()
      .describe("Whether the viewer may edit this item's core fields (title, time, location)."),
    canDelete: z.boolean().describe('Whether the viewer may delete/archive this item.'),
    readOnlyReason: z
      .enum([
        'provider_scope',
        'layer_access_role',
        'event_capability',
        'recurrence_unsupported',
        'conflict',
        'kind',
      ])
      .nullable()
      .describe('Why the item is read-only, or null when it is fully editable by the viewer.'),
  })
  .meta({
    id: 'CalendarItemPermission',
    description:
      'A normalized per-item permission snapshot an adapter emits, independent of provider quirks.',
  });
/** Calendar-item-permission value. */
export type CalendarItemPermission = z.infer<typeof CalendarItemPermission>;

/** A detected local/provider write conflict on a calendar item, captured for manual resolution. */
export const CalendarItemConflict = z
  .object({
    localPatch: z
      .record(z.string(), z.unknown())
      .describe('The local pending patch that could not be reconciled with the provider.'),
    providerSnapshot: z
      .record(z.string(), z.unknown())
      .describe('The provider-side snapshot the local patch conflicts with.'),
    detectedAt: z.string().describe('When the conflict was detected (ISO 8601).'),
  })
  .meta({
    id: 'CalendarItemConflict',
    description: 'A detected local/provider write conflict on a calendar item.',
  });
/** Calendar-item-conflict value. */
export type CalendarItemConflict = z.infer<typeof CalendarItemConflict>;
