/**
 * Conservative provider place matching and alias/mapping persistence for
 * inbound Google working-location events.
 *
 * Depends only on `helpers.ts` (plus DB schema and Google event types) and is
 * invoked by `inbound-events.ts` before adopting any remote schedule.
 */
import {
  workLocationProfile,
  workPlace,
  workPlaceAlias,
  workPlaceProviderMapping,
  workScheduleChange,
  type Database,
} from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';

import type { GoogleImportedPlace } from '../google';
import { normalizeProviderPlaceLabel } from './helpers';

/** Input accepted by {@link resolveImportedPlace}. */
export interface ResolveImportedPlaceInput {
  readonly hubId: string;
  readonly connectionId: string;
  readonly place: GoogleImportedPlace;
  readonly externalEventId: string;
  readonly trustedPlaceId?: string;
}

type ProviderMappingRow = typeof workPlaceProviderMapping.$inferSelect;
type WorkPlaceRow = typeof workPlace.$inferSelect;
type WorkLocationProfileRow = typeof workLocationProfile.$inferSelect;
type WorkPlaceAliasRow = typeof workPlaceAlias.$inferSelect;

interface MatchPlaceInput {
  readonly place: GoogleImportedPlace;
  readonly mappings: readonly ProviderMappingRow[];
  readonly places: readonly WorkPlaceRow[];
  readonly profile: WorkLocationProfileRow | undefined;
}

interface PersistResolvedPlaceInput {
  readonly hubId: string;
  readonly connectionId: string;
  readonly placeId: string;
  readonly normalizedLabel: string;
  readonly place: GoogleImportedPlace;
  readonly existingAlias: WorkPlaceAliasRow | undefined;
  readonly profile: WorkLocationProfileRow | undefined;
}

/** Find an existing provider-place mapping matching the remote classification or label. */
function findMatchingMapping(input: MatchPlaceInput): ProviderMappingRow | undefined {
  return input.mappings.find((mapping) => {
    if (
      input.place.providerPlaceId &&
      mapping.providerPlaceId === input.place.providerPlaceId &&
      mapping.classification === input.place.classification
    ) {
      return true;
    }
    if (
      input.place.classification === 'homeOffice' &&
      mapping.placeId === input.profile?.homePlaceId
    ) {
      return true;
    }
    const candidatePlace = input.places.find((candidate) => candidate.id === mapping.placeId);
    return (
      mapping.classification === input.place.classification &&
      candidatePlace?.name === input.place.suggestedName
    );
  });
}

/** Match the trusted bound place only when its normalized name still agrees with Google's label. */
function findTrustedPlace(
  places: readonly WorkPlaceRow[],
  trustedPlaceId: string | undefined,
  normalizedLabel: string,
): WorkPlaceRow | undefined {
  if (!trustedPlaceId) return undefined;
  return places.find(
    (place) =>
      place.id === trustedPlaceId && normalizeProviderPlaceLabel(place.name) === normalizedLabel,
  );
}

/** Queue a pending unmatched-place change rather than inventing a saved place automatically. */
async function recordUnmatchedPlaceChange(
  database: Database,
  input: ResolveImportedPlaceInput,
  normalizedLabel: string,
): Promise<void> {
  const payload = {
    kind: 'unmatched_place' as const,
    label: input.place.suggestedName,
    normalizedLabel,
    externalEventId: input.externalEventId,
  };
  await database
    .insert(workScheduleChange)
    .values({
      hubId: input.hubId,
      connectionId: input.connectionId,
      provider: 'google',
      kind: 'unmatched_place',
      state: 'pending',
      dedupeKey: `google:event:${input.externalEventId}`,
      payload,
    })
    .onConflictDoUpdate({
      target: [workScheduleChange.connectionId, workScheduleChange.dedupeKey],
      set: {
        payload,
        updatedAt: new Date(),
      },
    });
}

/** Record an approved alias, refresh provider metadata, and backfill home place when needed. */
async function persistResolvedPlaceMetadata(
  database: Database,
  input: PersistResolvedPlaceInput,
): Promise<void> {
  if (!input.existingAlias) {
    await database
      .insert(workPlaceAlias)
      .values({
        hubId: input.hubId,
        connectionId: input.connectionId,
        provider: 'google',
        normalizedLabel: input.normalizedLabel,
        displayLabel: input.place.suggestedName,
        placeId: input.placeId,
      })
      .onConflictDoNothing({
        target: [workPlaceAlias.connectionId, workPlaceAlias.normalizedLabel],
      });
  }
  await database
    .insert(workPlaceProviderMapping)
    .values({
      hubId: input.hubId,
      placeId: input.placeId,
      connectionId: input.connectionId,
      provider: 'google',
      classification: input.place.classification,
      providerPlaceId: input.place.providerPlaceId,
      metadata: input.place.metadata,
    })
    .onConflictDoUpdate({
      target: [workPlaceProviderMapping.placeId, workPlaceProviderMapping.connectionId],
      set: {
        classification: input.place.classification,
        providerPlaceId: input.place.providerPlaceId,
        metadata: input.place.metadata,
        updatedAt: new Date(),
      },
    });
  if (input.place.classification === 'homeOffice' && !input.profile?.homePlaceId) {
    await database
      .insert(workLocationProfile)
      .values({ hubId: input.hubId, homePlaceId: input.placeId })
      .onConflictDoUpdate({
        target: workLocationProfile.hubId,
        set: { homePlaceId: input.placeId, updatedAt: new Date() },
      });
  }
}

/** Resolve one provider place without turning an untrusted free-form label into saved-place data. */
export async function resolveImportedPlace(
  database: Database,
  input: ResolveImportedPlaceInput,
): Promise<string | null> {
  const normalizedLabel = normalizeProviderPlaceLabel(input.place.suggestedName);
  const [mappings, places, profileRows, aliases] = await Promise.all([
    database
      .select()
      .from(workPlaceProviderMapping)
      .where(eq(workPlaceProviderMapping.connectionId, input.connectionId)),
    database
      .select()
      .from(workPlace)
      .where(and(eq(workPlace.hubId, input.hubId), isNull(workPlace.archivedAt))),
    database
      .select()
      .from(workLocationProfile)
      .where(eq(workLocationProfile.hubId, input.hubId))
      .limit(1),
    database
      .select()
      .from(workPlaceAlias)
      .where(
        and(
          eq(workPlaceAlias.connectionId, input.connectionId),
          eq(workPlaceAlias.normalizedLabel, normalizedLabel),
        ),
      )
      .limit(1),
  ]);
  const profile = profileRows[0];
  const mapped = findMatchingMapping({ place: input.place, mappings, places, profile });
  const trusted = findTrustedPlace(places, input.trustedPlaceId, normalizedLabel);
  const placeId = mapped?.placeId ?? aliases[0]?.placeId ?? trusted?.id ?? null;
  if (!placeId) {
    await recordUnmatchedPlaceChange(database, input, normalizedLabel);
    return null;
  }
  await persistResolvedPlaceMetadata(database, {
    hubId: input.hubId,
    connectionId: input.connectionId,
    placeId,
    normalizedLabel,
    place: input.place,
    existingAlias: aliases[0],
    profile,
  });
  return placeId;
}
