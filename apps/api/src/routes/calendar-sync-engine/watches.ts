/**
 * Push-notification watch channel registration and renewal for the calendar sync engine.
 *
 * Registers or renews provider push watches per selected layer when the adapter supports
 * `startWatch` and the caller configures a callback URL, isolating per-layer watch errors
 * so one failing channel never aborts sibling layers or users.
 */
import { calendarLayer, type Database } from '@docket/db';
import { CalendarProvider } from '@docket/planning/calendar-contract';
import { and, eq, isNull } from 'drizzle-orm';

import type {
  CalendarProviderCredentials,
  CalendarProviderSyncModule,
  CalendarWatchInput,
  CalendarWatchResult,
  DiscoveredCalendarConnection,
} from './contracts';
import { findConnectionId } from './layer-persistence';

/** A layer's watch renews when it expires within this long — padding for scheduler jitter. */
const WATCH_RENEWAL_WINDOW_MS = 30 * 60 * 1000;

/** Options for {@link registerOrRenewWatches}. */
export interface RegisterOrRenewWatchesOptions {
  readonly userId: string;
  readonly now: Date;
  /** Same provider -> sync-module map `syncCalendarConnections` takes. */
  readonly adapters: Partial<Record<CalendarProvider, CalendarProviderSyncModule>>;
  /**
   * Resolve the registered push-notification callback URL for one provider, or `null`/
   * empty when unconfigured. Reading env belongs to the caller (`calendar-sync-sweep.ts`).
   */
  readonly callbackUrlFor: (provider: CalendarProvider) => string | null;
}

/** The tally of one {@link registerOrRenewWatches} pass. */
export interface WatchRegistrationTally {
  /** Watch channels newly registered or renewed (`startWatch` calls that succeeded). */
  readonly registered: number;
  /** Per-layer watch registration failures, tallied without throwing. */
  readonly errors: readonly string[];
}

interface DueWatchLayerRow {
  readonly id: string;
  readonly externalLayerId: string | null;
  readonly watchExpiresAt: Date | null;
  readonly watchRegisteredAt: Date | null;
}

interface RegisterLayerWatchInput {
  readonly layerId: string;
  readonly externalLayerId: string;
  readonly credentials: CalendarProviderCredentials;
  readonly callbackUrl: string;
  readonly now: Date;
  readonly startWatch: (input: CalendarWatchInput) => Promise<CalendarWatchResult>;
}

interface SyncConnectionWatchesInput {
  readonly userId: string;
  readonly provider: CalendarProvider;
  readonly mod: CalendarProviderSyncModule;
  readonly connection: DiscoveredCalendarConnection;
  readonly callbackUrl: string;
  readonly now: Date;
  readonly startWatch: (input: CalendarWatchInput) => Promise<CalendarWatchResult>;
  readonly errors: string[];
}

function isWatchDue(layer: DueWatchLayerRow, now: Date): boolean {
  return (
    layer.watchRegisteredAt === null ||
    layer.watchExpiresAt === null ||
    layer.watchExpiresAt.getTime() - now.getTime() <= WATCH_RENEWAL_WINDOW_MS
  );
}

/** Register one layer's watch channel and persist its metadata, isolating transient errors. */
async function registerLayerWatch(
  db: Database,
  input: RegisterLayerWatchInput,
  errors: string[],
): Promise<boolean> {
  try {
    const watch = await input.startWatch({
      credentials: input.credentials,
      externalLayerId: input.externalLayerId,
      callbackUrl: input.callbackUrl,
    });
    await db
      .update(calendarLayer)
      .set({
        watchChannelId: watch.channelId,
        watchResourceId: watch.resourceId,
        watchToken: watch.token,
        watchExpiresAt: watch.expiresAt,
        watchRegisteredAt: input.now,
      })
      .where(eq(calendarLayer.id, input.layerId));
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Watch registration failed';
    errors.push(`${input.externalLayerId}: ${message}`);
    return false;
  }
}

/** Register or renew due watches for every selected layer on one discovered connection. */
async function syncConnectionWatches(
  db: Database,
  input: SyncConnectionWatchesInput,
): Promise<number> {
  const connectionId = await findConnectionId(db, {
    userId: input.userId,
    provider: input.provider,
    externalAccountId: input.connection.externalAccountId,
  });
  if (connectionId === null) return 0;

  let credentials: CalendarProviderCredentials;
  try {
    credentials = await input.mod.resolveCredentials(input.connection);
  } catch {
    return 0;
  }

  const layers = await db
    .select({
      id: calendarLayer.id,
      externalLayerId: calendarLayer.externalLayerId,
      watchExpiresAt: calendarLayer.watchExpiresAt,
      watchRegisteredAt: calendarLayer.watchRegisteredAt,
    })
    .from(calendarLayer)
    .where(
      and(
        eq(calendarLayer.connectionId, connectionId),
        eq(calendarLayer.selected, true),
        isNull(calendarLayer.removedAt),
      ),
    );

  let registered = 0;
  for (const layer of layers) {
    if (layer.externalLayerId === null || !isWatchDue(layer, input.now)) continue;
    const ok = await registerLayerWatch(
      db,
      {
        layerId: layer.id,
        externalLayerId: layer.externalLayerId,
        credentials,
        callbackUrl: input.callbackUrl,
        now: input.now,
        startWatch: input.startWatch,
      },
      input.errors,
    );
    if (ok) registered += 1;
  }
  return registered;
}

/**
 * Register or renew a push-notification watch channel for every selected layer whose
 * adapter supports push, across every provider with a registered
 * {@link CalendarProviderSyncModule}.
 *
 * Skips providers without `startWatch` or a non-empty `callbackUrlFor(provider)` result,
 * skips connections that have not synced or need reauth, and leaves fresh watches untouched.
 */
export async function registerOrRenewWatches(
  db: Database,
  opts: RegisterOrRenewWatchesOptions,
): Promise<WatchRegistrationTally> {
  let registered = 0;
  const errors: string[] = [];

  for (const [providerKey, mod] of Object.entries(opts.adapters)) {
    const provider = CalendarProvider.parse(providerKey);
    const startWatch = mod.adapter.startWatch;
    if (typeof startWatch !== 'function') continue;

    const callbackUrl = opts.callbackUrlFor(provider);
    if (!callbackUrl) continue;

    const discovered = await mod.discoverConnections({ db, userId: opts.userId });
    for (const connection of discovered) {
      registered += await syncConnectionWatches(db, {
        userId: opts.userId,
        provider,
        mod,
        connection,
        callbackUrl,
        now: opts.now,
        startWatch,
        errors,
      });
    }
  }

  return { registered, errors };
}
