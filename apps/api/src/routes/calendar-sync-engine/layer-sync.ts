/**
 * Per-layer calendar sync execution for both full connection sweeps and push-hint webhooks.
 *
 * Owns `runLayerSync` (the single lease-guarded pull + apply + cursor-persistence path)
 * and `syncSingleLayer` (the bounded webhook/targeted sync entrypoint).
 */
import { calendarConnection, calendarLayer, type Database } from '@docket/db';
import { CalendarProvider } from '@docket/planning/calendar-contract';
import { and, eq, isNull } from 'drizzle-orm';

import {
  calendarOccurrenceDate,
  materializeCalendarProcessBindings,
} from '../../lib/recurrence/calendar-binding';

import type {
  CalendarProviderAdapter,
  CalendarProviderCredentials,
  CalendarProviderSyncModule,
  CalendarPullResult,
  CalendarPullWindow,
  ProviderItemSnapshot,
} from './contracts';
import { upsertProviderItem } from './item-persistence';
import { claimLayerLease, releaseLayerLease } from './layer-persistence';

/** Identifies one layer to sync, independent of which caller got here. */
export interface LayerSyncTarget {
  readonly id: string;
  readonly externalLayerId: string;
  readonly syncToken: string | null;
}

/** The item-level tally of one {@link runLayerSync} attempt. */
export interface LayerSyncTally {
  readonly created: number;
  readonly updated: number;
  readonly archived: number;
  readonly errors: readonly string[];
}

/** Input to {@link runLayerSync}. */
export interface RunLayerSyncInput {
  readonly userId: string;
  readonly connectionId: string;
  readonly provider: CalendarProvider;
  readonly adapter: CalendarProviderAdapter;
  readonly credentials: CalendarProviderCredentials;
  readonly target: LayerSyncTarget;
  readonly editableCore: boolean;
  readonly now: Date;
}

/** Options for {@link syncSingleLayer}. */
export interface SyncSingleLayerOptions {
  readonly userId: string;
  readonly layerId: string;
  /** Same provider -> sync-module map `syncCalendarConnections` takes. */
  readonly adapters: Partial<Record<CalendarProvider, CalendarProviderSyncModule>>;
  /** Reference time; defaults to `new Date()`. Threaded through for deterministic tests. */
  readonly now?: Date;
}

/** The item-level tally of one {@link syncSingleLayer} attempt. */
export interface SyncSingleLayerResult {
  readonly created: number;
  readonly updated: number;
  readonly archived: number;
}

interface MutableLayerSyncTally {
  created: number;
  updated: number;
  archived: number;
  readonly errors: string[];
}

const NOOP_LAYER_SYNC_RESULT: SyncSingleLayerResult = { created: 0, updated: 0, archived: 0 };

/** The sync pull window: 30 days back, 180 days forward of `now`. */
function windowBounds(now: Date): CalendarPullWindow {
  const timeMin = new Date(now);
  timeMin.setUTCDate(timeMin.getUTCDate() - 30);
  const timeMax = new Date(now);
  timeMax.setUTCDate(timeMax.getUTCDate() + 180);
  return { timeMin, timeMax };
}

/** Pull incremental or full changes, falling back immediately to a full pull if the cursor is stale. */
async function pullLayerWithCursorRecovery(input: RunLayerSyncInput): Promise<CalendarPullResult> {
  const window = windowBounds(input.now);
  const pull = await input.adapter.pullChanges({
    credentials: input.credentials,
    externalLayerId: input.target.externalLayerId,
    cursor: input.target.syncToken,
    window,
    layerEditableCore: input.editableCore,
  });
  if (!pull.cursorInvalid) return pull;

  return input.adapter.pullChanges({
    credentials: input.credentials,
    externalLayerId: input.target.externalLayerId,
    cursor: null,
    window,
    layerEditableCore: input.editableCore,
  });
}

/** Dual-write one pulled snapshot, update tally counters, and materialize recurrence bindings. */
async function applyPulledItem(
  db: Database,
  input: RunLayerSyncInput,
  snapshot: ProviderItemSnapshot,
  tally: MutableLayerSyncTally,
): Promise<void> {
  const outcome = await upsertProviderItem(db, {
    userId: input.userId,
    connectionId: input.connectionId,
    layerId: input.target.id,
    externalCalendarId: input.target.externalLayerId,
    provider: input.provider,
    snapshot,
    now: input.now,
  });
  if (outcome === 'created') tally.created += 1;
  else if (outcome === 'updated') tally.updated += 1;
  else if (outcome === 'archived') tally.archived += 1;

  if (outcome === 'created' || outcome === 'updated') {
    const processResult = await materializeCalendarProcessBindings(db, {
      calendarLayerId: input.target.id,
      externalSeriesId: snapshot.recurringEventId ?? snapshot.externalEventId,
      externalOccurrenceKey: snapshot.externalEventId,
      scheduledFor: calendarOccurrenceDate(snapshot),
    });
    tally.errors.push(...processResult.errors);
  }
}

/**
 * Claim one layer's sync lease, pull + apply its changes, persist the new cursor, and
 * release the lease in a `finally` — the single per-layer sync implementation shared by
 * full connection sweeps and single-layer push-hint syncs.
 *
 * @returns `null` when another run already holds the layer's lease (skipped, not an
 *   error); otherwise the item-level tally for this attempt.
 */
export async function runLayerSync(
  db: Database,
  input: RunLayerSyncInput,
): Promise<LayerSyncTally | null> {
  const claimed = await claimLayerLease(db, input.target.id, input.now);
  if (!claimed) return null;

  const tally: MutableLayerSyncTally = { created: 0, updated: 0, archived: 0, errors: [] };
  try {
    const pull = await pullLayerWithCursorRecovery(input);
    for (const itemSnapshot of pull.items) {
      await applyPulledItem(db, input, itemSnapshot, tally);
    }
    await db
      .update(calendarLayer)
      .set({ syncToken: pull.nextCursor, lastSyncedAt: input.now, lastError: null })
      .where(eq(calendarLayer.id, input.target.id));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Calendar layer sync failed';
    await db
      .update(calendarLayer)
      .set({ lastError: message })
      .where(eq(calendarLayer.id, input.target.id));
    tally.errors.push(`${input.target.externalLayerId}: ${message}`);
  } finally {
    await releaseLayerLease(db, input.target.id);
  }
  return tally;
}

/**
 * Sync one provider-backed layer, bypassing full connection discovery — the bounded,
 * fast path a push-notification hint (`calendar-webhook.ts`) or targeted re-sync triggers.
 *
 * Returns a zero tally (and never throws) when the layer is missing, unowned, local-only,
 * lacks a registered module, or fails credential resolution so webhook handlers can safely
 * call this unconditionally and return 200.
 */
export async function syncSingleLayer(
  db: Database,
  opts: SyncSingleLayerOptions,
): Promise<SyncSingleLayerResult> {
  const now = opts.now ?? new Date();

  const rows = await db
    .select({ layer: calendarLayer, connection: calendarConnection })
    .from(calendarLayer)
    .innerJoin(calendarConnection, eq(calendarConnection.id, calendarLayer.connectionId))
    .where(
      and(
        eq(calendarLayer.id, opts.layerId),
        eq(calendarLayer.userId, opts.userId),
        isNull(calendarLayer.removedAt),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (row === undefined) return NOOP_LAYER_SYNC_RESULT;
  if (row.layer.externalLayerId === null) return NOOP_LAYER_SYNC_RESULT;

  const provider = CalendarProvider.parse(row.layer.provider);
  const mod = opts.adapters[provider];
  if (mod === undefined) return NOOP_LAYER_SYNC_RESULT;

  const discovered = await mod.discoverConnections({ db, userId: opts.userId });
  const match = discovered.find((d) => d.externalAccountId === row.connection.externalAccountId);
  if (match === undefined) return NOOP_LAYER_SYNC_RESULT;

  let credentials: CalendarProviderCredentials;
  try {
    credentials = await mod.resolveCredentials(match);
  } catch {
    return NOOP_LAYER_SYNC_RESULT;
  }

  const result = await runLayerSync(db, {
    userId: opts.userId,
    connectionId: row.connection.id,
    provider,
    adapter: mod.adapter,
    credentials,
    target: {
      id: row.layer.id,
      externalLayerId: row.layer.externalLayerId,
      syncToken: row.layer.syncToken,
    },
    editableCore: row.layer.editableCore,
    now,
  });
  if (result === null) return NOOP_LAYER_SYNC_RESULT;

  return { created: result.created, updated: result.updated, archived: result.archived };
}
