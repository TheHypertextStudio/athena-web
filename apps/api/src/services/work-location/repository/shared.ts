/**
 * Shared Hub ownership checks and active-entity persistence guards for the
 * work-location repository.
 *
 * Sibling submodules (`places`, `assertions`, `observations`, `resolution`, `sync`)
 * import these leaf helpers without forming circular dependencies.
 */
import { db, hub, workLocationAssertion, workPlace, type Database } from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';

import { NotFoundError } from '../../../error';

/** Resolved owner and timezone context for an authorized personal Hub. */
export interface OwnedHubContext {
  /** Authenticated user id that owns the Hub. */
  readonly userId: string;
  /** IANA timezone configured in Hub preferences, defaulting to `UTC`. */
  readonly timezone: string;
}

/**
 * Require the row or result that a successful persistence operation must return.
 *
 * @param value - Value returned by a write or follow-up read query.
 * @param operation - Short operation label included in the diagnostic error.
 * @returns The defined persistence result.
 * @throws {Error} When the database write or follow-up read yields `undefined`.
 */
export function persisted<T>(value: T | undefined, operation: string): T {
  if (value === undefined) throw new Error(`Work-location persistence failed: ${operation}`);
  return value;
}

/**
 * Resolve one Hub and its owner without accepting either from a public DTO.
 *
 * @param database - Drizzle database or transaction handle.
 * @param hubId - Personal Hub id to authorize and inspect.
 * @returns The Hub owner's user id and configured IANA timezone.
 * @throws {NotFoundError} When no Hub matches `hubId`.
 */
export async function ownedHub(database: Database, hubId: string): Promise<OwnedHubContext> {
  const row = (
    await database
      .select({ userId: hub.userId, preferences: hub.preferences })
      .from(hub)
      .where(eq(hub.id, hubId))
      .limit(1)
  )[0];
  if (!row) throw new NotFoundError('Hub not found');
  return { userId: row.userId, timezone: row.preferences.timezone ?? 'UTC' };
}

/**
 * Resolve an authenticated user's personal Hub id for the public route layer.
 *
 * @param userId - Authenticated user id.
 * @param database - Optional Drizzle database handle, defaulting to the shared pool.
 * @returns The personal Hub id owned by `userId`.
 * @throws {NotFoundError} When the user has no personal Hub row.
 */
export async function resolveWorkLocationHubId(
  userId: string,
  database: Database = db,
): Promise<string> {
  const row = (
    await database.select({ id: hub.id }).from(hub).where(eq(hub.userId, userId)).limit(1)
  )[0];
  if (!row) throw new NotFoundError('Hub not found');
  return row.id;
}

/**
 * Require an active saved place owned by the Hub.
 *
 * @param database - Drizzle database or transaction handle.
 * @param hubId - Owning Hub id.
 * @param placeId - Saved place id to load.
 * @returns The active saved place row.
 * @throws {NotFoundError} When the place is missing, archived, or owned by another Hub.
 */
export async function requirePlace(
  database: Database,
  hubId: string,
  placeId: string,
): Promise<typeof workPlace.$inferSelect> {
  const row = (
    await database
      .select()
      .from(workPlace)
      .where(
        and(eq(workPlace.hubId, hubId), eq(workPlace.id, placeId), isNull(workPlace.archivedAt)),
      )
      .limit(1)
  )[0];
  if (!row) throw new NotFoundError('Work place not found');
  return row;
}

/**
 * Require an active assertion owned by the Hub.
 *
 * @param database - Drizzle database or transaction handle.
 * @param hubId - Owning Hub id.
 * @param assertionId - Canonical assertion id to load.
 * @returns The active assertion row.
 * @throws {NotFoundError} When the assertion is missing, archived, or owned by another Hub.
 */
export async function requireAssertion(
  database: Database,
  hubId: string,
  assertionId: string,
): Promise<typeof workLocationAssertion.$inferSelect> {
  const row = (
    await database
      .select()
      .from(workLocationAssertion)
      .where(
        and(
          eq(workLocationAssertion.hubId, hubId),
          eq(workLocationAssertion.id, assertionId),
          isNull(workLocationAssertion.archivedAt),
        ),
      )
      .limit(1)
  )[0];
  if (!row) throw new NotFoundError('Work location assertion not found');
  return row;
}
