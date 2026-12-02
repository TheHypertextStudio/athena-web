/**
 * `@docket/api` — provider-neutral calendar sync engine entrypoint.
 *
 * Re-exports the adapter contracts, persistence helpers, per-layer sync, full connection
 * sweep, and push-watch registration from `./calendar-sync-engine/*` without changing any
 * public types or runtime behavior.
 */
export {
  type CalendarCreateInput,
  type CalendarDeleteInput,
  type CalendarDeleteResult,
  type CalendarListLayersInput,
  type CalendarProviderAdapter,
  type CalendarProviderCredentials,
  type CalendarProviderSyncModule,
  type CalendarPullChangesInput,
  type CalendarPullResult,
  type CalendarPullWindow,
  type CalendarPushInput,
  type CalendarPushResult,
  CalendarReauthRequiredError,
  type CalendarSourceRemovalInput,
  type CalendarSourceRemovalResult,
  type CalendarStopWatchInput,
  type CalendarWatchInput,
  type CalendarWatchResult,
  type DiscoverCalendarConnectionsInput,
  type DiscoveredCalendarConnection,
  type ProviderItemSnapshot,
  type ProviderLayerSnapshot,
} from './calendar-sync-engine/contracts';
export {
  type SyncCalendarConnectionsOptions,
  syncCalendarConnections,
} from './calendar-sync-engine/connection-sync';
export { archiveProviderItem } from './calendar-sync-engine/item-persistence';
export {
  claimLayerLease,
  LEASE_TTL_MS,
  softRemoveProviderLayer,
} from './calendar-sync-engine/layer-persistence';
export {
  type SyncSingleLayerOptions,
  type SyncSingleLayerResult,
  syncSingleLayer,
} from './calendar-sync-engine/layer-sync';
export {
  type RegisterOrRenewWatchesOptions,
  registerOrRenewWatches,
  type WatchRegistrationTally,
} from './calendar-sync-engine/watches';
