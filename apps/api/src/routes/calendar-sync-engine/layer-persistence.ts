/**
 * Connection, layer, lease, and source-removal persistence for the calendar sync engine.
 *
 * Owns atomic layer sync leases (`claimLayerLease` / `releaseLayerLease`), connection
 * lookup/upsert, dual-write layer persistence (`calendar_list` + `calendar_layer`), and
 * soft-removal/reconciliation when a provider stops reporting a source calendar.
 */
import { calendarConnection, calendarLayer, calendarList, type Database } from '@docket/db';
import type { CalendarProvider, CalendarScopeState } from '@docket/planning/calendar-contract';
import { and, eq, isNull, lt, or } from 'drizzle-orm';

import type {
  CalendarProviderAdapter,
  CalendarProviderCredentials,
  ProviderLayerSnapshot,
} from './contracts';

/** A held layer lease is valid for this long before another run may reclaim it. */
export const LEASE_TTL_MS = 5 * 60 * 1000;

/** Lookup key for a persisted `calendar_connection` row. */
export interface FindConnectionIdInput {
  readonly userId: string;
  readonly provider: CalendarProvider;
  readonly externalAccountId: string;
}

/** Input to {@link upsertConnection}. */
export interface UpsertConnectionInput {
  readonly userId: string;
  readonly provider: CalendarProvider;
  readonly externalAccountId: string;
  readonly accountEmail: string | null;
  readonly accountName: string | null;
  readonly accountPictureUrl: string | null;
  readonly scopeState: CalendarScopeState;
  readonly now: Date;
}

/** Input to {@link upsertProviderLayer}. */
export interface UpsertProviderLayerInput {
  readonly userId: string;
  readonly connectionId: string;
  readonly provider: CalendarProvider;
  readonly snapshot: ProviderLayerSnapshot;
  readonly now: Date;
}

/** Result of {@link upsertProviderLayer}. */
export interface UpsertProviderLayerResult {
  readonly id: string;
  readonly selected: boolean;
  readonly syncToken: string | null;
}

/** Input to {@link softRemoveProviderLayer}. */
export interface SoftRemoveProviderLayerInput {
  readonly layerId: string;
  readonly credentials: CalendarProviderCredentials;
  readonly adapter: CalendarProviderAdapter;
  readonly now: Date;
}

/** Input to {@link reconcileMissingProviderLayers}. */
export interface ReconcileMissingProviderLayersInput {
  readonly connectionId: string;
  readonly credentials: CalendarProviderCredentials;
  readonly adapter: CalendarProviderAdapter;
  readonly reportedExternalLayerIds: ReadonlySet<string>;
  readonly now: Date;
}

/**
 * Atomically claim one calendar layer's sync lease.
 *
 * Uses a conditional `UPDATE ... WHERE sync_lease_expires_at IS NULL OR < now RETURNING id`
 * to prevent overlapping full sweeps and webhook hints from syncing the same layer at once.
 *
 * @returns `true` if this caller now holds the lease, `false` if another run holds a fresh one.
 */
export async function claimLayerLease(db: Database, layerId: string, now: Date): Promise<boolean> {
  const claimed = await db
    .update(calendarLayer)
    .set({ syncLeaseExpiresAt: new Date(now.getTime() + LEASE_TTL_MS) })
    .where(
      and(
        eq(calendarLayer.id, layerId),
        or(isNull(calendarLayer.syncLeaseExpiresAt), lt(calendarLayer.syncLeaseExpiresAt, now)),
      ),
    )
    .returning({ id: calendarLayer.id });
  return claimed.length > 0;
}

/** Release one calendar layer's sync lease (always called, including on error). */
export async function releaseLayerLease(db: Database, layerId: string): Promise<void> {
  await db
    .update(calendarLayer)
    .set({ syncLeaseExpiresAt: null })
    .where(eq(calendarLayer.id, layerId));
}

/** Find an existing `calendar_connection` id for `(userId, provider, externalAccountId)`. */
export async function findConnectionId(
  db: Database,
  input: FindConnectionIdInput,
): Promise<string | null> {
  const rows = await db
    .select({ id: calendarConnection.id })
    .from(calendarConnection)
    .where(
      and(
        eq(calendarConnection.userId, input.userId),
        eq(calendarConnection.provider, input.provider),
        eq(calendarConnection.externalAccountId, input.externalAccountId),
      ),
    )
    .limit(1);
  return rows[0]?.id ?? null;
}

/**
 * Upsert the `calendar_connection` row for one linked account, capturing the freshly
 * resolved scope state on every sync.
 */
export async function upsertConnection(
  db: Database,
  input: UpsertConnectionInput,
): Promise<string> {
  const existingId = await findConnectionId(db, input);
  const values = {
    accountEmail: input.accountEmail,
    accountName: input.accountName,
    accountPictureUrl: input.accountPictureUrl,
    status: 'connected' as const,
    scopeState: input.scopeState,
    lastSyncedAt: input.now,
    lastError: null,
  };
  if (existingId !== null) {
    await db.update(calendarConnection).set(values).where(eq(calendarConnection.id, existingId));
    return existingId;
  }
  const inserted = await db
    .insert(calendarConnection)
    .values({
      userId: input.userId,
      provider: input.provider,
      externalAccountId: input.externalAccountId,
      ...values,
    })
    .returning({ id: calendarConnection.id });
  const row = inserted[0];
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!row) throw new Error('calendar connection insert returned no row');
  return row.id;
}

/** Upsert the legacy `calendar_list` row, preserving user visibility preferences on update. */
async function upsertLegacyCalendarList(
  db: Database,
  input: UpsertProviderLayerInput,
): Promise<{ id: string; selected: boolean }> {
  const { snapshot } = input;
  const listValues = {
    title: snapshot.title,
    description: snapshot.description,
    timezone: snapshot.timezone,
    color: snapshot.color,
    accessRole: snapshot.accessRole,
    primary: snapshot.primary,
    lastSyncedAt: input.now,
    lastError: null,
    removedAt: null,
  };

  const existingList = await db
    .select({ id: calendarList.id, selected: calendarList.selected })
    .from(calendarList)
    .where(
      and(
        eq(calendarList.connectionId, input.connectionId),
        eq(calendarList.externalCalendarId, snapshot.externalLayerId),
      ),
    )
    .limit(1);

  if (existingList[0]) {
    await db.update(calendarList).set(listValues).where(eq(calendarList.id, existingList[0].id));
    return existingList[0];
  }

  const inserted = await db
    .insert(calendarList)
    .values({
      userId: input.userId,
      connectionId: input.connectionId,
      externalCalendarId: snapshot.externalLayerId,
      ...listValues,
      selected: true,
      visibleByDefault: true,
    })
    .returning({ id: calendarList.id, selected: calendarList.selected });
  const insertedRow = inserted[0];
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!insertedRow) throw new Error('calendar list insert returned no row');
  return insertedRow;
}

/** Upsert the layered `calendar_layer` row reusing the `calendar_list` id. */
async function upsertLayeredCalendarLayer(
  db: Database,
  input: UpsertProviderLayerInput,
  listId: string,
): Promise<string | null> {
  const { snapshot } = input;
  const layerValues = {
    sourceIdentityNamespace: snapshot.sourceIdentity.namespace,
    sourceIdentityValue: snapshot.sourceIdentity.value,
    sourceRelationship: snapshot.sourceRelationship,
    sourceManagement: snapshot.sourceManagement,
    suggestedGroupKey: snapshot.suggestedGroupKey,
    title: snapshot.title,
    description: snapshot.description,
    timezone: snapshot.timezone,
    color: snapshot.color,
    accessRole: snapshot.accessRole,
    primary: snapshot.primary,
    editableCore: snapshot.editableCore,
    lastSyncedAt: input.now,
    lastError: null,
    removedAt: null,
  };

  const existingLayer = await db
    .select({ id: calendarLayer.id, syncToken: calendarLayer.syncToken })
    .from(calendarLayer)
    .where(eq(calendarLayer.id, listId))
    .limit(1);

  if (existingLayer[0]) {
    await db.update(calendarLayer).set(layerValues).where(eq(calendarLayer.id, listId));
    return existingLayer[0].syncToken;
  }

  await db.insert(calendarLayer).values({
    id: listId,
    userId: input.userId,
    connectionId: input.connectionId,
    provider: input.provider,
    sourceKind: 'provider_calendar',
    externalLayerId: snapshot.externalLayerId,
    ...layerValues,
    selected: true,
    visibleByDefault: true,
  });
  return null;
}

/**
 * Dual-write one synced provider calendar: `calendar_list` (legacy) then `calendar_layer`
 * (reusing the list row's id), preserving `selected`/`visibleByDefault` on conflict so
 * visibility preferences stay owned by `/me/calendar`.
 *
 * @returns The shared row id, whether the layer is selected, and its current `syncToken`.
 */
export async function upsertProviderLayer(
  db: Database,
  input: UpsertProviderLayerInput,
): Promise<UpsertProviderLayerResult> {
  const row = await upsertLegacyCalendarList(db, input);
  const syncToken = await upsertLayeredCalendarLayer(db, input, row.id);
  return { id: row.id, selected: row.selected, syncToken };
}

/** Best-effort provider watch shutdown before soft-removing a layer. */
async function stopLayerWatchIfRegistered(
  adapter: CalendarProviderAdapter,
  credentials: CalendarProviderCredentials,
  watchChannelId: string | null,
  watchResourceId: string | null,
): Promise<string | null> {
  const stopWatch = adapter.stopWatch;
  if (typeof stopWatch !== 'function' || watchChannelId === null || watchResourceId === null) {
    return null;
  }
  try {
    await stopWatch({
      credentials,
      channelId: watchChannelId,
      resourceId: watchResourceId,
    });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : 'Watch cleanup failed';
  }
}

/**
 * Stop one source watch and soft-remove its legacy and layered rows atomically.
 *
 * @returns A provider watch-cleanup error for diagnostics, or null. Local removal still
 *   succeeds when best-effort watch shutdown fails.
 */
export async function softRemoveProviderLayer(
  db: Database,
  input: SoftRemoveProviderLayerInput,
): Promise<string | null> {
  const rows = await db
    .select({
      id: calendarLayer.id,
      externalLayerId: calendarLayer.externalLayerId,
      watchChannelId: calendarLayer.watchChannelId,
      watchResourceId: calendarLayer.watchResourceId,
    })
    .from(calendarLayer)
    .where(and(eq(calendarLayer.id, input.layerId), isNull(calendarLayer.removedAt)))
    .limit(1);
  const layer = rows[0];
  if (!layer) return null;

  const cleanupError = await stopLayerWatchIfRegistered(
    input.adapter,
    input.credentials,
    layer.watchChannelId,
    layer.watchResourceId,
  );

  await db.transaction(async (tx) => {
    await tx
      .update(calendarList)
      .set({ removedAt: input.now })
      .where(eq(calendarList.id, layer.id));
    await tx
      .update(calendarLayer)
      .set({
        removedAt: input.now,
        syncToken: null,
        syncLeaseExpiresAt: null,
        watchChannelId: null,
        watchResourceId: null,
        watchToken: null,
        watchExpiresAt: null,
        watchRegisteredAt: null,
      })
      .where(eq(calendarLayer.id, layer.id));
  });
  return cleanupError;
}

/**
 * Soft-remove active provider layers absent from one complete provider list response.
 *
 * Provider disappearance never deletes Docket rows because items can carry task links,
 * relations, and write history; a later list response revives the same list/layer ids.
 */
export async function reconcileMissingProviderLayers(
  db: Database,
  input: ReconcileMissingProviderLayersInput,
): Promise<readonly string[]> {
  const activeLayers = await db
    .select({ id: calendarLayer.id, externalLayerId: calendarLayer.externalLayerId })
    .from(calendarLayer)
    .where(
      and(
        eq(calendarLayer.connectionId, input.connectionId),
        eq(calendarLayer.sourceKind, 'provider_calendar'),
        isNull(calendarLayer.removedAt),
      ),
    );
  const missing = activeLayers.filter(
    (layer) =>
      layer.externalLayerId !== null && !input.reportedExternalLayerIds.has(layer.externalLayerId),
  );
  const errors: string[] = [];
  for (const layer of missing) {
    const cleanupError = await softRemoveProviderLayer(db, {
      layerId: layer.id,
      credentials: input.credentials,
      adapter: input.adapter,
      now: input.now,
    });
    if (cleanupError && layer.externalLayerId) {
      errors.push(`${layer.externalLayerId}: ${cleanupError}`);
    }
  }
  return errors;
}
