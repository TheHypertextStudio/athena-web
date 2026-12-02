/**
 * Per-user Google account pull/convergence loop and primary-calendar watch
 * registration for work-location sync.
 *
 * Depends on `types.ts`, `helpers.ts`, `inbound-events.ts`, and
 * `inbound-deletes.ts`. Re-exported as the public entrypoints in `../sync-engine.ts`.
 */
import { createHash } from 'node:crypto';

import { calendarConnection, workLocationSyncAccount, type Database } from '@docket/db';
import { and, asc, eq, ne } from 'drizzle-orm';

import { normalizeGoogleWorkingLocationEvent, type GoogleWorkingLocationEvent } from '../google';
import { listWorkLocationSync, resolveWorkLocationHubId } from '../repository';
import { classifyGoogleSyncFailure } from './helpers';
import { adoptRemoteDelete } from './inbound-deletes';
import { adoptRemoteEvent } from './inbound-events';
import type {
  GoogleWorkLocationTransport,
  RegisterWorkLocationWatchesInput,
  SyncUserWorkLocationsInput,
  WorkLocationSyncTally,
} from './types';

interface SyncAccountRow {
  readonly connectionId: string;
  readonly state: string;
  readonly reason: string | null;
  readonly connectionUserId: string;
  readonly externalAccountId: string;
  readonly scopeState: typeof calendarConnection.$inferSelect.scopeState;
  readonly syncToken: string | null;
}

interface MutableSyncTally {
  accounts: number;
  imported: number;
  adopted: number;
  deleted: number;
  unsupported: number;
  errors: number;
}

interface SyncSingleAccountInput {
  readonly hubId: string;
  readonly account: SyncAccountRow;
  readonly transport: GoogleWorkLocationTransport;
  readonly now: Date | undefined;
  readonly tally: MutableSyncTally;
}

interface ApplyPulledEventsInput {
  readonly hubId: string;
  readonly connectionId: string;
  readonly events: readonly GoogleWorkingLocationEvent[];
  readonly tally: MutableSyncTally;
}

/** Skip accounts that are unsupported or paused for an actionable issue other than recurrence. */
function isAccountSyncDisabled(account: SyncAccountRow): boolean {
  return (
    account.state === 'unsupported' ||
    (account.state === 'action_required' && account.reason !== 'unsupported_recurrence')
  );
}

/** Converge one pulled page of Google working-location events and report unsupported recurrences. */
async function applyPulledEvents(
  database: Database,
  input: ApplyPulledEventsInput,
): Promise<boolean> {
  let unsupported = false;
  for (const raw of input.events) {
    const event = normalizeGoogleWorkingLocationEvent(raw);
    if (event.kind === 'ignored') continue;
    if (event.kind === 'unsupported') {
      unsupported = true;
      input.tally.unsupported += 1;
      continue;
    }
    if (event.kind === 'delete') {
      if (
        await adoptRemoteDelete(database, {
          hubId: input.hubId,
          connectionId: input.connectionId,
          event,
        })
      ) {
        input.tally.deleted += 1;
      }
      continue;
    }
    const outcome = await adoptRemoteEvent(database, {
      hubId: input.hubId,
      connectionId: input.connectionId,
      event,
    });
    if (outcome === 'imported') input.tally.imported += 1;
    if (outcome === 'adopted') input.tally.adopted += 1;
  }
  return unsupported;
}

/** Pull and converge one linked Google account, recording sync state or classifying failures. */
async function syncSingleGoogleAccount(
  database: Database,
  input: SyncSingleAccountInput,
): Promise<void> {
  const { account, tally } = input;
  if (isAccountSyncDisabled(account)) return;
  if (account.scopeState && !account.scopeState.calendarWrite) {
    await database
      .update(workLocationSyncAccount)
      .set({
        state: 'action_required',
        reason: 'missing_scope',
        updatedAt: input.now ?? new Date(),
      })
      .where(eq(workLocationSyncAccount.connectionId, account.connectionId));
    tally.errors += 1;
    return;
  }
  try {
    const pulled = await input.transport.pull({
      connectionId: account.connectionId,
      userId: account.connectionUserId,
      externalAccountId: account.externalAccountId,
      cursor: account.syncToken,
    });
    const unsupported = await applyPulledEvents(database, {
      hubId: input.hubId,
      connectionId: account.connectionId,
      events: pulled.events,
      tally,
    });
    const now = input.now ?? new Date();
    await database
      .update(workLocationSyncAccount)
      .set({
        state: unsupported ? 'action_required' : 'healthy',
        reason: unsupported ? 'unsupported_recurrence' : null,
        syncToken: pulled.nextCursor,
        bootstrapCompletedAt: now,
        lastSucceededAt: now,
        lastErrorCode: null,
        updatedAt: now,
      })
      .where(eq(workLocationSyncAccount.connectionId, account.connectionId));
    tally.accounts += 1;
  } catch (error) {
    const now = input.now ?? new Date();
    const failure = classifyGoogleSyncFailure(error);
    await database
      .update(workLocationSyncAccount)
      .set({
        state: failure.state,
        reason: failure.reason,
        lastErrorCode: failure.reason,
        updatedAt: now,
      })
      .where(eq(workLocationSyncAccount.connectionId, account.connectionId));
    tally.errors += 1;
  }
}

/** Pull and converge every supported linked Google account for one user. */
export async function syncUserWorkLocations(
  database: Database,
  input: SyncUserWorkLocationsInput,
): Promise<WorkLocationSyncTally> {
  const hubId = await resolveWorkLocationHubId(input.userId, database);
  await listWorkLocationSync(database, hubId);
  const accounts = await database
    .select({
      connectionId: workLocationSyncAccount.connectionId,
      state: workLocationSyncAccount.state,
      reason: workLocationSyncAccount.reason,
      connectionUserId: calendarConnection.userId,
      externalAccountId: calendarConnection.externalAccountId,
      scopeState: calendarConnection.scopeState,
      syncToken: workLocationSyncAccount.syncToken,
    })
    .from(workLocationSyncAccount)
    .innerJoin(calendarConnection, eq(calendarConnection.id, workLocationSyncAccount.connectionId))
    .where(
      and(
        eq(workLocationSyncAccount.hubId, hubId),
        eq(workLocationSyncAccount.provider, 'google'),
        eq(calendarConnection.userId, input.userId),
        ne(calendarConnection.status, 'disconnected'),
      ),
    )
    .orderBy(asc(calendarConnection.id));
  const tally: MutableSyncTally = {
    accounts: 0,
    imported: 0,
    adopted: 0,
    deleted: 0,
    unsupported: 0,
    errors: 0,
  };
  for (const account of accounts) {
    await syncSingleGoogleAccount(database, {
      hubId,
      account,
      transport: input.transport,
      now: input.now,
      tally,
    });
  }
  return tally;
}

/** Register or renew independent primary-calendar watches for work-location feeds. */
export async function registerWorkLocationWatches(
  database: Database,
  input: RegisterWorkLocationWatchesInput,
): Promise<number> {
  if (!input.callbackUrl || !input.transport.startWatch) return 0;
  const hubId = await resolveWorkLocationHubId(input.userId, database);
  await listWorkLocationSync(database, hubId);
  const now = input.now ?? new Date();
  const accounts = await database
    .select({ sync: workLocationSyncAccount, connection: calendarConnection })
    .from(workLocationSyncAccount)
    .innerJoin(calendarConnection, eq(calendarConnection.id, workLocationSyncAccount.connectionId))
    .where(
      and(
        eq(workLocationSyncAccount.hubId, hubId),
        eq(workLocationSyncAccount.provider, 'google'),
        eq(workLocationSyncAccount.state, 'healthy'),
        eq(calendarConnection.userId, input.userId),
        ne(calendarConnection.status, 'disconnected'),
      ),
    );
  let registered = 0;
  for (const account of accounts) {
    if (
      account.sync.watchExpiresAt &&
      account.sync.watchExpiresAt > new Date(now.getTime() + 24 * 60 * 60_000)
    ) {
      continue;
    }
    const channelId = `work-location-${account.sync.id}-${String(now.getTime())}`;
    const token = createHash('sha256')
      .update(`${channelId}:${account.connection.id}`)
      .digest('hex');
    const watch = await input.transport.startWatch({
      connectionId: account.connection.id,
      userId: account.connection.userId,
      externalAccountId: account.connection.externalAccountId,
      callbackUrl: input.callbackUrl,
      channelId,
      token,
    });
    await database
      .update(workLocationSyncAccount)
      .set({
        watchChannelId: channelId,
        watchResourceId: watch.resourceId,
        watchToken: token,
        watchExpiresAt: watch.expiresAt,
        updatedAt: now,
      })
      .where(eq(workLocationSyncAccount.id, account.sync.id));
    registered += 1;
  }
  return registered;
}
