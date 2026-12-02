/**
 * Full multi-provider calendar connection sweep for the calendar sync engine.
 *
 * Iterates registered {@link CalendarProviderSyncModule} adapters, discovers linked
 * accounts, updates connection scope state, reconciles removed source layers, and drives
 * `runLayerSync` across every selected layer while isolating per-connection failures.
 */
import { calendarConnection, type Database } from '@docket/db';
import { CalendarProvider, type CalendarSyncResultOut } from '@docket/planning/calendar-contract';
import { eq } from 'drizzle-orm';
import type { z } from 'zod';

import {
  type CalendarProviderCredentials,
  type CalendarProviderSyncModule,
  CalendarReauthRequiredError,
  type DiscoveredCalendarConnection,
} from './contracts';
import {
  findConnectionId,
  reconcileMissingProviderLayers,
  upsertConnection,
  upsertProviderLayer,
} from './layer-persistence';
import { runLayerSync } from './layer-sync';

/** Options for {@link syncCalendarConnections}. */
export interface SyncCalendarConnectionsOptions {
  readonly userId: string;
  /** Reference time for the run; defaults to `new Date()`. Threaded through for deterministic tests. */
  readonly now?: Date;
  /**
   * The provider -> sync-module map to run. Assembled outside the engine (in
   * `calendar-sync-modules.ts`) so the engine stays provider-free.
   */
  readonly adapters: Partial<Record<CalendarProvider, CalendarProviderSyncModule>>;
}

interface SyncRunCounts {
  connections: number;
  calendars: number;
  eventsCreated: number;
  eventsUpdated: number;
  eventsDeleted: number;
  readonly errors: string[];
  layers: number;
  itemsCreated: number;
  itemsUpdated: number;
  itemsArchived: number;
  writesApplied: number;
  writesPending: number;
  conflicts: number;
}

interface SyncConnectionContext {
  readonly userId: string;
  readonly provider: CalendarProvider;
  readonly mod: CalendarProviderSyncModule;
  readonly now: Date;
  readonly counts: SyncRunCounts;
}

function createEmptyCounts(): SyncRunCounts {
  return {
    connections: 0,
    calendars: 0,
    eventsCreated: 0,
    eventsUpdated: 0,
    eventsDeleted: 0,
    errors: [],
    layers: 0,
    itemsCreated: 0,
    itemsUpdated: 0,
    itemsArchived: 0,
    // Pull-only engine never drains the write outbox; `/me/calendar/sync` folds in
    // real outbox counters after this function returns.
    writesApplied: 0,
    writesPending: 0,
    conflicts: 0,
  };
}

/** List provider calendars, soft-remove missing ones, and sync each selected layer. */
async function syncConnectionLayers(
  db: Database,
  ctx: SyncConnectionContext,
  connectionId: string,
  credentials: CalendarProviderCredentials,
): Promise<void> {
  const { counts, mod, now, provider, userId } = ctx;
  const layerSnapshots = await mod.adapter.listLayers({ credentials });
  counts.errors.push(
    ...(await reconcileMissingProviderLayers(db, {
      connectionId,
      credentials,
      adapter: mod.adapter,
      reportedExternalLayerIds: new Set(layerSnapshots.map((snapshot) => snapshot.externalLayerId)),
      now,
    })),
  );

  for (const snapshot of layerSnapshots) {
    const layerRow = await upsertProviderLayer(db, {
      userId,
      connectionId,
      provider,
      snapshot,
      now,
    });
    counts.calendars += 1;
    counts.layers += 1;
    if (!layerRow.selected) continue;

    const result = await runLayerSync(db, {
      userId,
      connectionId,
      provider,
      adapter: mod.adapter,
      credentials,
      target: {
        id: layerRow.id,
        externalLayerId: snapshot.externalLayerId,
        syncToken: layerRow.syncToken,
      },
      editableCore: snapshot.editableCore,
      now,
    });
    if (result === null) continue;

    counts.eventsCreated += result.created;
    counts.itemsCreated += result.created;
    counts.eventsUpdated += result.updated;
    counts.itemsUpdated += result.updated;
    counts.eventsDeleted += result.archived;
    counts.itemsArchived += result.archived;
    counts.errors.push(...result.errors);
  }
}

/** Sync one discovered connection, isolating credential/API errors onto its connection row. */
async function syncDiscoveredConnection(
  db: Database,
  ctx: SyncConnectionContext,
  connection: DiscoveredCalendarConnection,
): Promise<void> {
  const existingConnectionId = await findConnectionId(db, {
    userId: ctx.userId,
    provider: ctx.provider,
    externalAccountId: connection.externalAccountId,
  });

  try {
    const credentials = await ctx.mod.resolveCredentials(connection);
    const scopeState = ctx.mod.captureScopeState(connection, ctx.now);
    const connectionId = await upsertConnection(db, {
      userId: ctx.userId,
      provider: ctx.provider,
      externalAccountId: connection.externalAccountId,
      accountEmail: connection.accountEmail,
      accountName: connection.accountName,
      accountPictureUrl: connection.accountPictureUrl,
      scopeState,
      now: ctx.now,
    });
    ctx.counts.connections += 1;

    await syncConnectionLayers(db, ctx, connectionId, credentials);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Calendar sync failed';
    ctx.counts.errors.push(`${connection.externalAccountId}: ${message}`);
    if (existingConnectionId !== null) {
      const needsReauth = err instanceof CalendarReauthRequiredError;
      await db
        .update(calendarConnection)
        .set({ status: needsReauth ? 'reauth_required' : 'error', lastError: message })
        .where(eq(calendarConnection.id, existingConnectionId));
    }
  }
}

/**
 * Sync every linked calendar account/layer/item for one user, across every provider with
 * a registered {@link CalendarProviderSyncModule}.
 *
 * Isolates failures per connection so one account needing re-authorization never aborts
 * sibling accounts or providers.
 */
export async function syncCalendarConnections(
  db: Database,
  opts: SyncCalendarConnectionsOptions,
): Promise<z.input<typeof CalendarSyncResultOut>> {
  const now = opts.now ?? new Date();
  const counts = createEmptyCounts();

  for (const [providerKey, mod] of Object.entries(opts.adapters)) {
    const provider = CalendarProvider.parse(providerKey);
    const discovered = await mod.discoverConnections({ db, userId: opts.userId });
    const ctx: SyncConnectionContext = { userId: opts.userId, provider, mod, now, counts };

    for (const connection of discovered) {
      await syncDiscoveredConnection(db, ctx, connection);
    }
  }

  return counts;
}
