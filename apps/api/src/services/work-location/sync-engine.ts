/**
 * Canonical Google work-location import, convergence, watch registration, and
 * retryable projection drain entrypoint.
 *
 * Re-exports the public types, normalization helper, and sync/drain/watch
 * operations from `./sync-engine/` with zero runtime changes.
 */
export type {
  GoogleWorkLocationTransport,
  WorkLocationDrainTally,
  WorkLocationSyncTally,
} from './sync-engine/types';
export { normalizeProviderPlaceLabel } from './sync-engine/helpers';
export { registerWorkLocationWatches, syncUserWorkLocations } from './sync-engine/account-sync';
export { drainWorkLocationWrites } from './sync-engine/outbound-drain';
