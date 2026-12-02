/**
 * Provider sync-account state materialization, readiness read models, and
 * outbound projection write queueing for the work-location repository.
 *
 * Depends on `shared.ts` for Hub ownership and `assertions.ts` for re-reading
 * active assertions when places or the home designation change.
 */
import {
  calendarConnection,
  workLocationSyncAccount,
  workLocationWrite,
  type Database,
} from '@docket/db';
import {
  WorkLocationProjectionOut,
  WorkLocationSyncOut,
  type WorkLocationAssertionOut,
} from '@docket/planning/work-location-contract';
import { and, asc, eq, ne } from 'drizzle-orm';

import {
  GOOGLE_WORK_LOCATION_CAPABILITIES,
  MICROSOFT_WORK_LOCATION_CAPABILITIES,
} from '../provider-contract';
import { listWorkLocationAssertions } from './assertions';
import { ownedHub } from './shared';

/** Outbound provider projection operation stored in `workLocationWrite`. */
export type WorkLocationProjectionOperation = 'create' | 'update' | 'delete';

/** Optional trailing arguments accepted by {@link enqueueWorkLocationProjection}. */
export type WorkLocationProjectionTrailingArgs = [
  exceptionDate?: string | null | undefined,
  excludeConnectionId?: string | null | undefined,
];

/** Derived provider sync state and capability snapshot for a calendar connection. */
interface AccountSyncStatus {
  readonly supported: boolean;
  readonly state: 'pending' | 'action_required' | 'unsupported';
  readonly reason: 'unsupported_account' | 'reauth_required' | 'missing_scope' | null;
  readonly capabilities: typeof GOOGLE_WORK_LOCATION_CAPABILITIES;
}

/** Derive initial or refreshed account-level sync readiness from connection facts. */
function deriveAccountSyncStatus(
  connection: typeof calendarConnection.$inferSelect,
): AccountSyncStatus {
  const supported = connection.provider === 'google';
  const capabilities =
    connection.provider === 'microsoft'
      ? MICROSOFT_WORK_LOCATION_CAPABILITIES
      : GOOGLE_WORK_LOCATION_CAPABILITIES;
  if (!supported) {
    return { supported, state: 'unsupported', reason: 'unsupported_account', capabilities };
  }
  if (connection.status === 'reauth_required') {
    return { supported, state: 'action_required', reason: 'reauth_required', capabilities };
  }
  const missingWriteScope = connection.scopeState !== null && !connection.scopeState.calendarWrite;
  if (missingWriteScope) {
    return { supported, state: 'action_required', reason: 'missing_scope', capabilities };
  }
  return { supported, state: 'pending', reason: null, capabilities };
}

/** Materialize one location-sync state row for every linked calendar account. */
async function ensureWorkLocationSyncAccounts(database: Database, hubId: string): Promise<void> {
  const { userId } = await ownedHub(database, hubId);
  const connections = await database
    .select()
    .from(calendarConnection)
    .where(
      and(eq(calendarConnection.userId, userId), ne(calendarConnection.status, 'disconnected')),
    );
  if (connections.length === 0) return;

  const statuses = connections.map((connection) => ({
    connection,
    status: deriveAccountSyncStatus(connection),
  }));

  await database
    .insert(workLocationSyncAccount)
    .values(
      statuses.map(({ connection, status }) => ({
        hubId,
        connectionId: connection.id,
        provider: connection.provider,
        state: status.state,
        reason: status.reason,
        capabilities: status.capabilities,
      })),
    )
    .onConflictDoNothing({ target: workLocationSyncAccount.connectionId });

  // Reauthorization and scope changes are account facts, not sticky sync outcomes. Refresh those
  // states without disturbing healthy cursors or an unsupported-recurrence decision that still
  // needs the user to choose a conversion.
  for (const { connection, status } of statuses) {
    if (!status.supported || status.state === 'action_required') {
      await database
        .update(workLocationSyncAccount)
        .set({ state: status.state, reason: status.reason, updatedAt: new Date() })
        .where(eq(workLocationSyncAccount.connectionId, connection.id));
    }
  }
}

/**
 * Return capability, bootstrap, delivery, and action-required state for every linked account.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @returns Sync readiness flag and per-account delivery summaries.
 * @throws {NotFoundError} When `hubId` does not exist.
 */
export async function listWorkLocationSync(
  database: Database,
  hubId: string,
): Promise<WorkLocationSyncOut> {
  await ensureWorkLocationSyncAccounts(database, hubId);
  const { userId } = await ownedHub(database, hubId);
  const [accounts, writes] = await Promise.all([
    database
      .select({
        connectionId: workLocationSyncAccount.connectionId,
        provider: workLocationSyncAccount.provider,
        accountEmail: calendarConnection.accountEmail,
        accountName: calendarConnection.accountName,
        state: workLocationSyncAccount.state,
        reason: workLocationSyncAccount.reason,
        capabilities: workLocationSyncAccount.capabilities,
        bootstrapCompletedAt: workLocationSyncAccount.bootstrapCompletedAt,
        lastSucceededAt: workLocationSyncAccount.lastSucceededAt,
      })
      .from(workLocationSyncAccount)
      .innerJoin(
        calendarConnection,
        eq(calendarConnection.id, workLocationSyncAccount.connectionId),
      )
      .where(
        and(
          eq(workLocationSyncAccount.hubId, hubId),
          eq(calendarConnection.userId, userId),
          ne(calendarConnection.status, 'disconnected'),
        ),
      )
      .orderBy(asc(calendarConnection.createdAt)),
    database
      .select({ connectionId: workLocationWrite.connectionId, status: workLocationWrite.status })
      .from(workLocationWrite)
      .where(eq(workLocationWrite.hubId, hubId)),
  ]);
  const ready = accounts.every(
    (account) =>
      account.state === 'unsupported' ||
      account.state === 'action_required' ||
      (account.state === 'healthy' && account.bootstrapCompletedAt !== null),
  );
  return WorkLocationSyncOut.parse({
    ready,
    accounts: accounts.map((account) => ({
      connectionId: account.connectionId,
      provider: account.provider,
      accountLabel: account.accountEmail ?? account.accountName,
      state: account.state,
      reason: account.reason,
      capabilities: account.capabilities,
      bootstrapCompletedAt: account.bootstrapCompletedAt?.toISOString() ?? null,
      lastSucceededAt: account.lastSucceededAt?.toISOString() ?? null,
      pendingWrites: writes.filter(
        (write) => write.connectionId === account.connectionId && write.status !== 'applied',
      ).length,
    })),
  });
}

/**
 * Compact mutation-facing projection state derived from the account sync read model.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @returns Per-account projection state summaries.
 * @throws {NotFoundError} When `hubId` does not exist.
 */
export async function workLocationProjectionStates(
  database: Database,
  hubId: string,
): Promise<WorkLocationProjectionOut[]> {
  const sync = await listWorkLocationSync(database, hubId);
  return sync.accounts.map((account) =>
    WorkLocationProjectionOut.parse({
      connectionId: account.connectionId,
      provider: account.provider,
      state: account.state,
      reason: account.reason,
    }),
  );
}

/**
 * Queue one canonical assertion revision for every writable linked provider account.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param assertion - Canonical assertion DTO whose revision is being projected.
 * @param operation - Outbound write operation (`create`, `update`, or `delete`).
 * @param trailing - Optional `exceptionDate` and `excludeConnectionId` filter.
 * @returns Updated per-account projection states.
 * @throws {NotFoundError} When `hubId` does not exist.
 */
export async function enqueueWorkLocationProjection(
  database: Database,
  hubId: string,
  assertion: WorkLocationAssertionOut,
  operation: WorkLocationProjectionOperation,
  ...trailing: WorkLocationProjectionTrailingArgs
): Promise<WorkLocationProjectionOut[]> {
  const [exceptionDate = null, excludeConnectionId = null] = trailing;
  await ensureWorkLocationSyncAccounts(database, hubId);
  const accounts = await database
    .select({ sync: workLocationSyncAccount })
    .from(workLocationSyncAccount)
    .innerJoin(calendarConnection, eq(calendarConnection.id, workLocationSyncAccount.connectionId))
    .where(
      and(eq(workLocationSyncAccount.hubId, hubId), ne(calendarConnection.status, 'disconnected')),
    );
  const writable = accounts.filter(
    ({ sync: account }) =>
      account.capabilities.writes &&
      account.state !== 'unsupported' &&
      account.state !== 'action_required' &&
      account.connectionId !== excludeConnectionId,
  );
  if (writable.length > 0) {
    await database.insert(workLocationWrite).values(
      writable.map(({ sync: account }) => ({
        hubId,
        assertionId: assertion.id,
        exceptionDate,
        connectionId: account.connectionId,
        provider: account.provider,
        operation,
        canonicalRevision: assertion.revision,
        payload: { assertionId: assertion.id, revision: assertion.revision },
      })),
    );
  }
  return workLocationProjectionStates(database, hubId);
}

/**
 * Re-project active assertions using a place whose name or provider mapping changed.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param placeId - Updated saved place id.
 * @returns Updated per-account projection states.
 */
export async function enqueuePlaceWorkLocationProjections(
  database: Database,
  hubId: string,
  placeId: string,
): Promise<WorkLocationProjectionOut[]> {
  const assertions = (await listWorkLocationAssertions(database, hubId)).items.filter(
    (assertion) => assertion.placeId === placeId,
  );
  for (const assertion of assertions) {
    await enqueueWorkLocationProjection(database, hubId, assertion, 'update');
  }
  return workLocationProjectionStates(database, hubId);
}

/**
 * Re-project active assertions after the independent home designation changes.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @returns Updated per-account projection states.
 */
export async function enqueueProfileWorkLocationProjections(
  database: Database,
  hubId: string,
): Promise<WorkLocationProjectionOut[]> {
  const assertions = (await listWorkLocationAssertions(database, hubId)).items;
  for (const assertion of assertions) {
    await enqueueWorkLocationProjection(database, hubId, assertion, 'update');
  }
  return workLocationProjectionStates(database, hubId);
}
