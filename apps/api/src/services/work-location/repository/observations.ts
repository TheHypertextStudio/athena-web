/**
 * Transient foreground-device observations and manual current-location overrides
 * for the work-location repository.
 *
 * Depends only on `shared.ts` for Hub ownership and active-place checks.
 */
import { workLocationObservation, type Database } from '@docket/db';
import { addCalendarDays } from '@docket/planning/calendar-date';
import type {
  WorkLocationCurrentUpdate,
  WorkLocationObservationCreate,
} from '@docket/planning/work-location-contract';
import { instantAt, localDateString } from '@docket/planning/zoned-time';
import { and, eq, lte } from 'drizzle-orm';

import { ConflictError } from '../../../error';
import { ownedHub, requirePlace } from './shared';

/** Foreground device observations stay valid for 15 minutes unless refreshed. */
const DEVICE_OBSERVATION_TTL_MS = 15 * 60_000;

/**
 * Insert a coordinate-free, server-stamped foreground-device observation.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param input - Device observation payload identifying an owned place and accuracy.
 * @param now - Reference timestamp used for stamping and purging expired observations.
 * @throws {NotFoundError} When the referenced saved place is missing or archived.
 */
export async function recordDeviceWorkLocation(
  database: Database,
  hubId: string,
  input: WorkLocationObservationCreate,
  now = new Date(),
): Promise<void> {
  await requirePlace(database, hubId, input.placeId);
  await database.delete(workLocationObservation).where(lte(workLocationObservation.expiresAt, now));
  await database.insert(workLocationObservation).values({
    hubId,
    placeId: input.placeId,
    source: 'device',
    accuracyMeters: input.accuracyMeters,
    observedAt: now,
    expiresAt: new Date(now.getTime() + DEVICE_OBSERVATION_TTL_MS),
  });
}

/**
 * Replace the Hub's manual current-location override.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param input - Manual override payload specifying place id and optional expiration.
 * @param now - Reference timestamp used to validate expiration and stamp `observedAt`.
 * @throws {NotFoundError} When the Hub or referenced saved place does not exist.
 * @throws {ConflictError} When the resolved expiration is not strictly in the future.
 */
export async function setManualCurrentWorkLocation(
  database: Database,
  hubId: string,
  input: WorkLocationCurrentUpdate,
  now = new Date(),
): Promise<void> {
  await requirePlace(database, hubId, input.placeId);
  const { timezone } = await ownedHub(database, hubId);
  const expiresAt = input.expiresAt
    ? new Date(input.expiresAt)
    : instantAt(addCalendarDays(localDateString(now, timezone), 1), 0, timezone);
  if (expiresAt <= now)
    throw new ConflictError('Current-location override must end in the future', 'end_in_past');
  await database.transaction(async (tx) => {
    await tx
      .delete(workLocationObservation)
      .where(
        and(eq(workLocationObservation.hubId, hubId), eq(workLocationObservation.source, 'manual')),
      );
    await tx.insert(workLocationObservation).values({
      hubId,
      placeId: input.placeId,
      source: 'manual',
      accuracyMeters: null,
      observedAt: now,
      expiresAt,
    });
  });
}

/**
 * Clear the Hub's manual current-location override.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @throws {NotFoundError} When `hubId` does not exist.
 */
export async function clearManualCurrentWorkLocation(
  database: Database,
  hubId: string,
): Promise<void> {
  await ownedHub(database, hubId);
  await database
    .delete(workLocationObservation)
    .where(
      and(eq(workLocationObservation.hubId, hubId), eq(workLocationObservation.source, 'manual')),
    );
}
