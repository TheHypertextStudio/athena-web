/**
 * Leaf type contracts for the canonical Google work-location sync engine.
 *
 * Sibling modules (`helpers`, `bindings`, `place-resolution`, `inbound-*`,
 * `outbound-drain`, `account-sync`) import shared transport, tally, and
 * normalized event/binding types from here without forming cycles.
 */
import type { Database, workLocationAssertion, workLocationExternalBinding } from '@docket/db';
import type {
  WorkLocationAssertionOut,
  WorkLocationSchedule,
} from '@docket/planning/work-location-contract';

import type {
  GoogleImportedPlace,
  GoogleWorkingLocationEvent,
  NormalizedGoogleWorkingLocation,
  mapGoogleWorkingLocationAssertion,
} from '../google';

/** Input accepted by {@link GoogleWorkLocationTransport.pull}. */
export interface GoogleTransportPullInput {
  readonly connectionId: string;
  readonly userId: string;
  readonly externalAccountId: string;
  readonly cursor: string | null;
}

/** Page result returned by {@link GoogleWorkLocationTransport.pull}. */
export interface GoogleTransportPullResult {
  readonly events: readonly GoogleWorkingLocationEvent[];
  readonly nextCursor: string | null;
}

/** Input accepted by {@link GoogleWorkLocationTransport.upsert}. */
export interface GoogleTransportUpsertInput {
  readonly connectionId: string;
  readonly userId: string;
  readonly externalAccountId: string;
  readonly externalEventId: string;
  readonly externalEtag: string | null;
  readonly body: Readonly<Record<string, unknown>>;
}

/** Input accepted by {@link GoogleWorkLocationTransport.delete}. */
export interface GoogleTransportDeleteInput {
  readonly connectionId: string;
  readonly userId: string;
  readonly externalAccountId: string;
  readonly externalEventId: string;
  readonly externalEtag: string | null;
}

/** Input accepted by {@link GoogleWorkLocationTransport.findInstance}. */
export interface GoogleTransportFindInstanceInput {
  readonly connectionId: string;
  readonly userId: string;
  readonly externalAccountId: string;
  readonly masterExternalEventId: string;
  readonly occurrenceDate: string;
  readonly timezone: string;
}

/** Input accepted by {@link GoogleWorkLocationTransport.startWatch}. */
export interface GoogleTransportStartWatchInput {
  readonly connectionId: string;
  readonly userId: string;
  readonly externalAccountId: string;
  readonly callbackUrl: string;
  readonly channelId: string;
  readonly token: string;
}

/** Channel metadata returned by {@link GoogleWorkLocationTransport.startWatch}. */
export interface GoogleTransportWatchResult {
  readonly resourceId: string;
  readonly expiresAt: Date;
}

/** Google transport used by the canonical engine; production and fixtures share this seam. */
export interface GoogleWorkLocationTransport {
  pull(input: GoogleTransportPullInput): Promise<GoogleTransportPullResult>;
  upsert(input: GoogleTransportUpsertInput): Promise<GoogleWorkingLocationEvent>;
  delete(input: GoogleTransportDeleteInput): Promise<void>;
  findInstance(input: GoogleTransportFindInstanceInput): Promise<GoogleWorkingLocationEvent | null>;
  startWatch?(input: GoogleTransportStartWatchInput): Promise<GoogleTransportWatchResult>;
}

/** Per-user import result suitable for sweep observability without place labels. */
export interface WorkLocationSyncTally {
  readonly accounts: number;
  readonly imported: number;
  readonly adopted: number;
  readonly deleted: number;
  readonly unsupported: number;
  readonly errors: number;
}

/** Per-user outbox result suitable for sweep observability without payload data. */
export interface WorkLocationDrainTally {
  readonly applied: number;
  readonly retried: number;
  readonly failed: number;
}

/** Input accepted by {@link syncUserWorkLocations}. */
export interface SyncUserWorkLocationsInput {
  readonly userId: string;
  readonly transport: GoogleWorkLocationTransport;
  readonly now?: Date;
}

/** Input accepted by {@link drainWorkLocationWrites}. */
export interface DrainWorkLocationWritesInput {
  readonly userId: string;
  readonly transport: GoogleWorkLocationTransport;
  readonly now?: Date;
}

/** Input accepted by {@link registerWorkLocationWatches}. */
export interface RegisterWorkLocationWatchesInput {
  readonly userId: string;
  readonly transport: GoogleWorkLocationTransport;
  readonly callbackUrl: string | null;
  readonly now?: Date;
}

/** Product-owned account state and reason derived from a Google API error. */
export interface GoogleSyncFailureClassification {
  readonly state: 'retrying' | 'unsupported' | 'action_required';
  readonly reason: 'provider_unavailable' | 'unsupported_account' | 'reauth_required';
}

/** Schedule and place fields hashed to detect echoed outbound projections. */
export interface CanonicalHashInput {
  readonly schedule: WorkLocationSchedule;
  readonly place: GoogleImportedPlace;
}

/** Dated one-off schedule variants permitted on work-location exception rows. */
export type WorkLocationOneOffSchedule = Extract<
  WorkLocationSchedule,
  { readonly type: 'one_off_all_day' | 'one_off_timed' }
>;

/** Normalized Google working-location event representing an active schedule or exception. */
export type RemoteScheduleEvent = Extract<
  NormalizedGoogleWorkingLocation,
  { kind: 'assertion' | 'exception' }
>;

/** Normalized Google working-location event representing a remote tombstone. */
export type RemoteDeleteEvent = Extract<NormalizedGoogleWorkingLocation, { kind: 'delete' }>;

/** Persisted external-binding row linking a provider event to a canonical assertion. */
export type RemoteBinding = typeof workLocationExternalBinding.$inferSelect;

/** Persisted canonical work-location assertion row. */
export type WorkLocationAssertionRow = typeof workLocationAssertion.$inferSelect;

/** Result of converging one remote assertion or exception into canonical state. */
export type RemoteAdoptionOutcome = 'imported' | 'adopted' | 'acknowledged' | 'unmatched';

/** Resolved assertion payload ready to be mapped into a Google working-location write. */
export interface ProviderAssertionSnapshot {
  readonly assertion: WorkLocationAssertionOut;
  readonly providerAssertion: Parameters<typeof mapGoogleWorkingLocationAssertion>[0];
  readonly place: GoogleImportedPlace;
}

/** Shared database handle type alias re-exported for sibling sync-engine modules. */
export type SyncDatabase = Database;
