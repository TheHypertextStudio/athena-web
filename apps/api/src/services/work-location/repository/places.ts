/**
 * Hub-owned persistence for saved work places, account-scoped provider mappings,
 * retirement guards, and the independent home-place designation.
 *
 * Depends only on `shared.ts` for Hub authorization and active-place guards.
 */
import {
  calendarConnection,
  workLocationAssertion,
  workLocationException,
  workLocationProfile,
  workPlace,
  workPlaceProviderMapping,
  workScheduleException,
  workSchedulePlan,
  type Database,
} from '@docket/db';
import { addCalendarDays } from '@docket/planning/calendar-date';
import {
  WorkLocationProfileOut,
  WorkPlaceCreate,
  WorkPlaceListOut,
  WorkPlaceOut,
  type WorkLocationProfileUpdate,
  type WorkLocationSchedule,
  type WorkPlaceUpdate,
  type WorkScheduleSegment,
} from '@docket/planning/work-location-contract';
import { instantAt, localDateString } from '@docket/planning/zoned-time';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import { ConflictError, NotFoundError } from '../../../error';
import { ownedHub, persisted, requirePlace } from './shared';

/** Transaction handle accepted by Drizzle write helpers. */
type WorkPlaceTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Validate that every provider mapping belongs to the Hub owner's linked accounts. */
async function requireOwnedMappings(
  database: Database,
  hubId: string,
  mappings: NonNullable<WorkPlaceCreate['providerMappings']>,
): Promise<void> {
  if (mappings.length === 0) return;
  const { userId } = await ownedHub(database, hubId);
  const ids = [...new Set(mappings.map((mapping) => mapping.connectionId))];
  const rows = await database
    .select({ id: calendarConnection.id })
    .from(calendarConnection)
    .where(and(eq(calendarConnection.userId, userId), inArray(calendarConnection.id, ids)));
  if (rows.length !== ids.length) throw new NotFoundError('Calendar connection not found');
}

/** Load account-aware mappings for a set of places. */
async function mappingsByPlace(
  database: Database,
  hubId: string,
  placeIds: readonly string[],
): Promise<Map<string, WorkPlaceOut['providerMappings']>> {
  const grouped = new Map<string, WorkPlaceOut['providerMappings']>();
  if (placeIds.length === 0) return grouped;
  const rows = await database
    .select()
    .from(workPlaceProviderMapping)
    .where(
      and(
        eq(workPlaceProviderMapping.hubId, hubId),
        inArray(workPlaceProviderMapping.placeId, [...placeIds]),
      ),
    );
  for (const row of rows) {
    const mapping = {
      provider: row.provider,
      connectionId: row.connectionId,
      classification: row.classification,
      providerPlaceId: row.providerPlaceId,
      metadata: row.metadata,
    } as WorkPlaceOut['providerMappings'][number];
    grouped.set(row.placeId, [...(grouped.get(row.placeId) ?? []), mapping]);
  }
  return grouped;
}

/** Insert provider mappings for one saved place inside an open transaction. */
async function insertProviderMappings(
  tx: WorkPlaceTransaction,
  hubId: string,
  placeId: string,
  mappings: NonNullable<WorkPlaceCreate['providerMappings']>,
): Promise<void> {
  if (mappings.length === 0) return;
  await tx.insert(workPlaceProviderMapping).values(
    mappings.map((mapping) => ({
      hubId,
      placeId,
      connectionId: mapping.connectionId,
      provider: mapping.provider,
      classification: mapping.classification,
      providerPlaceId: mapping.providerPlaceId,
      metadata: mapping.metadata,
    })),
  );
}

/** Project one database place row onto its owner-visible DTO. */
function placeOut(
  row: typeof workPlace.$inferSelect,
  providerMappings: WorkPlaceOut['providerMappings'],
): WorkPlaceOut {
  const hasGeofence =
    row.geofenceLatitude !== null &&
    row.geofenceLongitude !== null &&
    row.geofenceRadiusMeters !== null;
  return WorkPlaceOut.parse({
    id: row.id,
    name: row.name,
    address: row.address,
    geofence: hasGeofence
      ? {
          latitude: row.geofenceLatitude,
          longitude: row.geofenceLongitude,
          radiusMeters: row.geofenceRadiusMeters,
        }
      : null,
    providerMappings,
    sort: row.sort,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

/** Build the partial column update payload without clobbering omitted fields. */
function buildPlacePatch(input: WorkPlaceUpdate): Partial<typeof workPlace.$inferInsert> {
  const patch: Partial<typeof workPlace.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) patch.name = input.name;
  if (input.address !== undefined) patch.address = input.address;
  if (input.sort !== undefined) patch.sort = input.sort;
  if (input.geofence !== undefined) {
    patch.geofenceLatitude = input.geofence?.latitude ?? null;
    patch.geofenceLongitude = input.geofence?.longitude ?? null;
    patch.geofenceRadiusMeters = input.geofence?.radiusMeters ?? null;
  }
  return patch;
}

/** Whether an assertion still describes now or any future instant. */
function scheduleHasCurrentOrFuture(schedule: WorkLocationSchedule, now: Date): boolean {
  switch (schedule.type) {
    case 'one_off_timed':
      return new Date(schedule.endsAt) > now;
    case 'one_off_all_day':
      return instantAt(addCalendarDays(schedule.date, 1), 0, schedule.timezone) > now;
    case 'weekly_all_day':
    case 'weekly_timed':
      return (
        schedule.effectiveUntil === null ||
        instantAt(addCalendarDays(schedule.effectiveUntil, 1), 0, schedule.timezone) > now
      );
  }
}

/** Whether a segment list assigns any work to one saved place. */
function segmentsReferencePlace(
  segments: readonly WorkScheduleSegment[],
  placeId: string,
): boolean {
  return segments.some(
    (segment) => segment.location.type === 'saved_place' && segment.location.placeId === placeId,
  );
}

/** Reject retirement while a canonical plan or dated replacement still uses one place. */
async function requireNoCanonicalScheduleReference(
  database: Database,
  hubId: string,
  placeId: string,
  now: Date,
): Promise<void> {
  const [plans, exceptions] = await Promise.all([
    database
      .select({
        id: workSchedulePlan.id,
        timezone: workSchedulePlan.timezone,
        effectiveUntil: workSchedulePlan.effectiveUntil,
        cycleDays: workSchedulePlan.cycleDays,
      })
      .from(workSchedulePlan)
      .where(eq(workSchedulePlan.hubId, hubId)),
    database
      .select({
        planVersionId: workScheduleException.planVersionId,
        date: workScheduleException.date,
        segments: workScheduleException.segments,
      })
      .from(workScheduleException)
      .where(eq(workScheduleException.hubId, hubId)),
  ]);
  const currentOrFuturePlans = new Map(
    plans
      .filter(
        (plan) =>
          plan.effectiveUntil === null ||
          plan.effectiveUntil >= localDateString(now, plan.timezone),
      )
      .map((plan) => [plan.id, plan] as const),
  );
  const planUsesPlace = [...currentOrFuturePlans.values()].some((plan) =>
    plan.cycleDays.some((day) => segmentsReferencePlace(day.segments, placeId)),
  );
  const datedChangeUsesPlace = exceptions.some((exception) => {
    const plan = currentOrFuturePlans.get(exception.planVersionId);
    return (
      plan !== undefined &&
      exception.date >= localDateString(now, plan.timezone) &&
      segmentsReferencePlace(exception.segments, placeId)
    );
  });
  if (planUsesPlace || datedChangeUsesPlace) {
    throw new ConflictError(
      'Move this place out of the current and future work schedule first',
      'place_in_use',
    );
  }
}

/** Reject retirement while active/future assertions or future replacements still point here. */
async function requireNoAssertionPlaceReferences(
  database: Database,
  hubId: string,
  placeId: string,
  now: Date,
): Promise<void> {
  const assertions = await database
    .select({
      id: workLocationAssertion.id,
      placeId: workLocationAssertion.placeId,
      schedule: workLocationAssertion.schedule,
    })
    .from(workLocationAssertion)
    .where(and(eq(workLocationAssertion.hubId, hubId), isNull(workLocationAssertion.archivedAt)));
  const relevant = assertions.filter(
    (assertion) =>
      assertion.placeId === placeId && scheduleHasCurrentOrFuture(assertion.schedule, now),
  );
  if (relevant.length > 0) {
    throw new ConflictError(
      'Retire or move active and future work-location assertions first',
      'place_in_use',
    );
  }
  if (assertions.length === 0) return;
  const replacements = await database
    .select({ assertionId: workLocationException.assertionId, date: workLocationException.date })
    .from(workLocationException)
    .where(
      and(
        eq(workLocationException.hubId, hubId),
        eq(workLocationException.replacementPlaceId, placeId),
        inArray(
          workLocationException.assertionId,
          assertions.map((assertion) => assertion.id),
        ),
      ),
    );
  if (replacements.some((replacement) => replacement.date >= now.toISOString().slice(0, 10))) {
    throw new ConflictError(
      'Move future work-location occurrence replacements first',
      'place_in_use',
    );
  }
}

/**
 * Return every active saved place and the independent home designation.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @returns Ordered saved places and the Hub's optional home place id.
 * @throws {NotFoundError} When `hubId` does not exist.
 */
export async function listWorkPlaces(database: Database, hubId: string): Promise<WorkPlaceListOut> {
  await ownedHub(database, hubId);
  const [rows, profileRows] = await Promise.all([
    database
      .select()
      .from(workPlace)
      .where(and(eq(workPlace.hubId, hubId), isNull(workPlace.archivedAt)))
      .orderBy(asc(workPlace.sort), asc(workPlace.createdAt)),
    database
      .select({ homePlaceId: workLocationProfile.homePlaceId })
      .from(workLocationProfile)
      .where(eq(workLocationProfile.hubId, hubId))
      .limit(1),
  ]);
  const mappings = await mappingsByPlace(
    database,
    hubId,
    rows.map((row) => row.id),
  );
  return WorkPlaceListOut.parse({
    items: rows.map((row) => placeOut(row, mappings.get(row.id) ?? [])),
    profile: { homePlaceId: profileRows[0]?.homePlaceId ?? null },
  });
}

/**
 * Create one arbitrary saved place and any explicitly supplied provider mappings.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param input - Place fields and optional account-scoped provider mappings.
 * @returns The created saved place DTO.
 * @throws {NotFoundError} When `hubId` or any mapped calendar connection is missing.
 */
export async function createWorkPlace(
  database: Database,
  hubId: string,
  input: WorkPlaceCreate,
): Promise<WorkPlaceOut> {
  const parsed = WorkPlaceCreate.parse(input);
  const providerMappings = parsed.providerMappings;
  await requireOwnedMappings(database, hubId, providerMappings);
  const row = await database.transaction(async (tx) => {
    const created = persisted(
      await tx
        .insert(workPlace)
        .values({
          hubId,
          name: parsed.name,
          address: parsed.address,
          geofenceLatitude: parsed.geofence?.latitude ?? null,
          geofenceLongitude: parsed.geofence?.longitude ?? null,
          geofenceRadiusMeters: parsed.geofence?.radiusMeters ?? null,
          sort: parsed.sort,
        })
        .returning()
        .then((rows) => rows[0]),
      'create place',
    );
    await insertProviderMappings(tx, hubId, created.id, providerMappings);
    return created;
  });
  return placeOut(row, providerMappings);
}

/**
 * Replace only the supplied saved-place fields and account mappings.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param placeId - Saved place id to update.
 * @param input - Partial place fields and optional replacement mapping list.
 * @returns The updated saved place DTO.
 * @throws {NotFoundError} When the place or any supplied calendar connection is missing.
 */
export async function updateWorkPlace(
  database: Database,
  hubId: string,
  placeId: string,
  input: WorkPlaceUpdate,
): Promise<WorkPlaceOut> {
  await requirePlace(database, hubId, placeId);
  if (input.providerMappings) await requireOwnedMappings(database, hubId, input.providerMappings);
  await database.transaction(async (tx) => {
    await tx
      .update(workPlace)
      .set(buildPlacePatch(input))
      .where(and(eq(workPlace.hubId, hubId), eq(workPlace.id, placeId)));
    if (input.providerMappings) {
      await tx
        .delete(workPlaceProviderMapping)
        .where(
          and(
            eq(workPlaceProviderMapping.hubId, hubId),
            eq(workPlaceProviderMapping.placeId, placeId),
          ),
        );
      await insertProviderMappings(tx, hubId, placeId, input.providerMappings);
    }
  });
  const result = await listWorkPlaces(database, hubId);
  return persisted(
    result.items.find((place) => place.id === placeId),
    'read updated place',
  );
}

/**
 * Soft-retire a place unless designations or current/future schedule data still refer to it.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param placeId - Saved place id to archive.
 * @param now - Reference timestamp used to judge active and future schedule references.
 * @throws {NotFoundError} When the place is missing or already archived.
 * @throws {ConflictError} When the home designation, canonical schedule, or assertions still use the place.
 */
export async function archiveWorkPlace(
  database: Database,
  hubId: string,
  placeId: string,
  now = new Date(),
): Promise<void> {
  await requirePlace(database, hubId, placeId);
  const profile = (
    await database
      .select({ homePlaceId: workLocationProfile.homePlaceId })
      .from(workLocationProfile)
      .where(eq(workLocationProfile.hubId, hubId))
      .limit(1)
  )[0];
  if (profile?.homePlaceId === placeId) {
    throw new ConflictError(
      'Remove the home designation before retiring this place',
      'place_is_home',
    );
  }
  await requireNoCanonicalScheduleReference(database, hubId, placeId, now);
  await requireNoAssertionPlaceReferences(database, hubId, placeId, now);
  await database
    .update(workPlace)
    .set({ archivedAt: now, updatedAt: now })
    .where(and(eq(workPlace.hubId, hubId), eq(workPlace.id, placeId)));
}

/**
 * Replace the optional singular home designation with an owned active place or null.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param input - Profile payload specifying the new `homePlaceId` or `null`.
 * @returns Updated profile DTO.
 * @throws {NotFoundError} When `hubId` or the referenced active place does not exist.
 */
export async function updateWorkLocationProfile(
  database: Database,
  hubId: string,
  input: WorkLocationProfileUpdate,
): Promise<WorkLocationProfileOut> {
  await ownedHub(database, hubId);
  if (input.homePlaceId !== null) await requirePlace(database, hubId, input.homePlaceId);
  const row = persisted(
    await database
      .insert(workLocationProfile)
      .values({ hubId, homePlaceId: input.homePlaceId })
      .onConflictDoUpdate({
        target: workLocationProfile.hubId,
        set: { homePlaceId: input.homePlaceId, updatedAt: new Date() },
      })
      .returning({ homePlaceId: workLocationProfile.homePlaceId })
      .then((rows) => rows[0]),
    'update profile',
  );
  return WorkLocationProfileOut.parse(row);
}
