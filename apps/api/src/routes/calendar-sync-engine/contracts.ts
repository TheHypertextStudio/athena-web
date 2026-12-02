/**
 * Provider-neutral adapter and sync-module contracts for the calendar sync engine.
 *
 * Defines the data snapshots, write/watch/removal I/O shapes, adapter interface,
 * sync-module interface, and reauth error shared across the sync engine submodules
 * (`layer-persistence`, `item-persistence`, `layer-sync`, `connection-sync`, `watches`)
 * and external provider adapters (such as `calendar-google-adapter.ts`).
 */
import type { Database } from '@docket/db';
import type {
  CalendarEventAttendee,
  CalendarEventOrganizer,
  CalendarItemPermission,
  CalendarItemWritePatch,
  CalendarProvider,
  CalendarProviderIdentity,
  CalendarScopeState,
  CalendarSourceManagement,
  CalendarSourceRelationship,
} from '@docket/planning/calendar-contract';

/** Credentials an adapter needs to call its provider. Resolved per-connection by the engine. */
export interface CalendarProviderCredentials {
  readonly accessToken: string;
}

/** One provider calendar, as reported by {@link CalendarProviderAdapter.listLayers}. */
export interface ProviderLayerSnapshot {
  readonly externalLayerId: string;
  readonly sourceIdentity: CalendarProviderIdentity;
  readonly sourceRelationship: CalendarSourceRelationship;
  readonly sourceManagement: CalendarSourceManagement;
  readonly suggestedGroupKey: string | null;
  readonly title: string;
  readonly description: string | null;
  readonly timezone: string | null;
  readonly color: string | null;
  readonly accessRole: string | null;
  readonly primary: boolean;
  readonly editableCore: boolean;
}

/** One provider event/item, as reported by {@link CalendarProviderAdapter.pullChanges}. */
export interface ProviderItemSnapshot {
  readonly externalEventId: string;
  readonly eventIdentity: CalendarProviderIdentity;
  readonly occurrenceIdentity: string | null;
  readonly recurringEventId: string | null;
  readonly status: string;
  readonly title: string;
  readonly description: string | null;
  readonly location: string | null;
  readonly htmlLink: string | null;
  readonly startsAt: Date | null;
  readonly endsAt: Date | null;
  readonly allDayStartDate: string | null;
  readonly allDayEndDate: string | null;
  readonly timezone?: string | null;
  readonly endTimezone?: string | null;
  readonly organizer: CalendarEventOrganizer | null;
  readonly attendees: CalendarEventAttendee[];
  readonly updatedExternalAt: Date | null;
  readonly externalEtag: string | null;
  readonly permissions: CalendarItemPermission;
  readonly cancelled: boolean;
  readonly raw: Record<string, unknown>;
}

/** Time window bounds passed to a full calendar pull. */
export interface CalendarPullWindow {
  readonly timeMin: Date;
  readonly timeMax: Date;
}

/** Input to {@link CalendarProviderAdapter.listLayers}. */
export interface CalendarListLayersInput {
  readonly credentials: CalendarProviderCredentials;
}

/** Input to {@link CalendarProviderAdapter.pullChanges}. */
export interface CalendarPullChangesInput {
  readonly credentials: CalendarProviderCredentials;
  readonly externalLayerId: string;
  /** `null` => full sync over `window`. */
  readonly cursor: string | null;
  readonly window: CalendarPullWindow;
  /**
   * Whether the layer this pull targets currently allows core edits — added because computing
   * an event's full {@link CalendarItemPermission} snapshot per adapter requires knowing the
   * layer's access role, and the engine (not the adapter) owns the `calendar_layer` row.
   */
  readonly layerEditableCore: boolean;
}

/** Input to {@link CalendarProviderAdapter.stopWatch}. */
export interface CalendarStopWatchInput {
  readonly credentials: CalendarProviderCredentials;
  readonly channelId: string;
  readonly resourceId: string;
}

/** The result of one `pullChanges` call. */
export interface CalendarPullResult {
  readonly items: ProviderItemSnapshot[];
  /** Opaque; stored on the layer as `syncToken` and echoed back as `cursor` next run. */
  readonly nextCursor: string | null;
  /** `true` => the engine clears the stored cursor and immediately re-runs a FULL pull. */
  readonly cursorInvalid: boolean;
  /** Whether this pull was a full-window baseline (`cursor` was `null`). */
  readonly full: boolean;
}

/** Input to {@link CalendarProviderAdapter.pushItem}: apply a local patch to one provider event. */
export interface CalendarPushInput {
  readonly credentials: CalendarProviderCredentials;
  readonly externalLayerId: string;
  readonly externalEventId: string;
  readonly patch: CalendarItemWritePatch;
  /** `If-Match` anchor for optimistic concurrency; `null` means unconditional (never sent by Google). */
  readonly baseEtag: string | null;
}

/** Input to create a provider event with an id chosen before the first attempt. */
export interface CalendarCreateInput {
  readonly credentials: CalendarProviderCredentials;
  readonly externalLayerId: string;
  /**
   * Stable provider id generated before enqueue. Adapters must reuse it for every retry so an
   * ambiguous network failure can never create duplicate events.
   */
  readonly externalEventId: string;
  readonly patch: CalendarItemWritePatch;
}

/** Input to {@link CalendarProviderAdapter.deleteItem}: the same anchor, no patch. */
export interface CalendarDeleteInput {
  readonly credentials: CalendarProviderCredentials;
  readonly externalLayerId: string;
  readonly externalEventId: string;
  readonly baseEtag: string | null;
}

/**
 * The outcome of one {@link CalendarProviderAdapter.pushItem} call.
 *
 * Every outcome the outbox executor (`calendar-outbox.ts`) must persist against, with no
 * catch-all: `applied` (provider accepted write), `conflict` (anchor was stale),
 * `retryable` (transient), `permanent` (will never succeed unmodified), `reauth`
 * (credential invalid; requires user re-authorization).
 */
export type CalendarPushResult =
  | { readonly outcome: 'applied'; readonly item: ProviderItemSnapshot }
  | { readonly outcome: 'conflict'; readonly current: ProviderItemSnapshot | null }
  | { readonly outcome: 'retryable'; readonly message: string }
  | { readonly outcome: 'permanent'; readonly message: string }
  | { readonly outcome: 'reauth'; readonly message: string };

/**
 * The outcome of one {@link CalendarProviderAdapter.deleteItem} call.
 *
 * Identical to {@link CalendarPushResult} except `applied` carries no snapshot.
 */
export type CalendarDeleteResult =
  | { readonly outcome: 'applied' }
  | { readonly outcome: 'conflict'; readonly current: ProviderItemSnapshot | null }
  | { readonly outcome: 'retryable'; readonly message: string }
  | { readonly outcome: 'permanent'; readonly message: string }
  | { readonly outcome: 'reauth'; readonly message: string };

/** Input for removing one provider calendar subscription from an account's source list. */
export interface CalendarSourceRemovalInput {
  readonly credentials: CalendarProviderCredentials;
  readonly externalLayerId: string;
}

/** Provider-neutral outcome for one source-subscription removal request. */
export type CalendarSourceRemovalResult =
  | { readonly outcome: 'applied' }
  | { readonly outcome: 'retryable'; readonly message: string }
  | { readonly outcome: 'permanent'; readonly message: string }
  | { readonly outcome: 'reauth'; readonly message: string };

/** Input to {@link CalendarProviderAdapter.startWatch}: subscribe one layer to push notifications. */
export interface CalendarWatchInput {
  readonly credentials: CalendarProviderCredentials;
  readonly externalLayerId: string;
  /** The public HTTPS URL the provider will POST push-notification pings to. */
  readonly callbackUrl: string;
}

/** The result of a successful {@link CalendarProviderAdapter.startWatch} call, persisted on the layer. */
export interface CalendarWatchResult {
  readonly channelId: string;
  readonly resourceId: string;
  readonly token: string;
  readonly expiresAt: Date;
}

/**
 * The provider-neutral pull + push contract every adapter implements.
 *
 * `startWatch`/`stopWatch` are optional so poll-only providers (e.g. CalDAV) need not
 * implement push channels; callers check `typeof adapter.startWatch === 'function'`.
 */
export interface CalendarProviderAdapter {
  readonly provider: CalendarProvider;
  listLayers(input: CalendarListLayersInput): Promise<ProviderLayerSnapshot[]>;
  pullChanges(input: CalendarPullChangesInput): Promise<CalendarPullResult>;
  /** Create a provider event idempotently using the caller-supplied external id, when supported. */
  createItem?: (input: CalendarCreateInput) => Promise<CalendarPushResult>;
  /** Push a local patch to one provider event; see {@link CalendarPushResult} for outcomes. */
  pushItem(input: CalendarPushInput): Promise<CalendarPushResult>;
  /** Delete one provider event; see {@link CalendarDeleteResult} for outcomes. */
  deleteItem(input: CalendarDeleteInput): Promise<CalendarDeleteResult>;
  /** Remove a non-owned calendar from this account's source list, when supported. */
  removeSourceSubscription?: (
    input: CalendarSourceRemovalInput,
  ) => Promise<CalendarSourceRemovalResult>;
  /**
   * Subscribe one layer to provider push notifications. Declared as a property (not method
   * shorthand) so callers can extract it safely after `typeof ... === 'function'` checks.
   */
  startWatch?: (input: CalendarWatchInput) => Promise<CalendarWatchResult>;
  /** Unsubscribe a previously-registered watch channel. Absent when the provider has no push model. */
  stopWatch?: (input: CalendarStopWatchInput) => Promise<void>;
}

/** One discovered linked account for a provider, before credentials/scope are resolved. */
export interface DiscoveredCalendarConnection {
  readonly externalAccountId: string;
  readonly accountEmail: string | null;
  readonly accountName: string | null;
  readonly accountPictureUrl: string | null;
  /**
   * Provider-opaque payload threaded back into `resolveCredentials`/`captureScopeState` for
   * this same connection. The engine never inspects it.
   */
  readonly raw: unknown;
}

/** Input to {@link CalendarProviderSyncModule.discoverConnections}. */
export interface DiscoverCalendarConnectionsInput {
  readonly db: Database;
  readonly userId: string;
}

/**
 * One provider's full sync wiring: pull adapter plus connection discovery, credential
 * resolution, and scope-state capture.
 */
export interface CalendarProviderSyncModule {
  readonly adapter: CalendarProviderAdapter;
  /** Discover this user's linked accounts for the provider (e.g. Better Auth `account` rows). */
  discoverConnections(
    input: DiscoverCalendarConnectionsInput,
  ): Promise<DiscoveredCalendarConnection[]>;
  /** Resolve fresh credentials for one discovered connection. */
  resolveCredentials(
    connection: DiscoveredCalendarConnection,
  ): Promise<CalendarProviderCredentials>;
  /** Capture the connection's current OAuth scope state for persistence on every sync. */
  captureScopeState(connection: DiscoveredCalendarConnection, now: Date): CalendarScopeState;
}

/**
 * Thrown by a provider module's `resolveCredentials` when the linked account's grant is
 * invalid/expired and the user must re-authorize — as opposed to a transient failure.
 */
export class CalendarReauthRequiredError extends Error {}
