/**
 * `@docket/api` — Hub scheduling preferences persistence and lookup.
 *
 * Reads and updates a Hub's `scheduling_preference` configuration with defaults, resolves
 * referenced work-place names, and lists configured Hubs for background sweeps. Imports leaf
 * helpers from `./shared`.
 */
import type { Database } from '@docket/db';
import { hub, schedulingPreference, workPlace } from '@docket/db';
import type {
  AvailabilityWindow,
  SchedulingCommitment,
  SchedulingPreferencesUpdate,
  WorkShape,
} from '@docket/planning/scheduling-contract';
import { workShapeProfile } from '@docket/planning/scheduling-contract';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { NotFoundError } from '../../../error';

import { defaultAvailabilityWindows } from '../availability';
import { DEFAULT_CHECK_IN_CADENCE_MINUTES } from '../day-loop';
import { asWorkShape, FALLBACK_TIMEZONE } from './shared';

/** A Hub's resolved scheduling configuration, defaults filled in. */
export interface ResolvedSchedulingPreferences {
  readonly hubId: string;
  readonly timezone: string;
  readonly windows: readonly AvailabilityWindow[];
  readonly commitments: readonly SchedulingCommitment[];
  readonly reflectionForMeetings: boolean;
  readonly backfillShapes: readonly WorkShape[];
  /** Fallback spacing between the day's check-ins, in minutes. */
  readonly checkInCadenceMinutes: number;
  /** Whether a drifted day is re-cut without being asked. */
  readonly autoReorganizeOnDrift: boolean;
  readonly maxUnplannedGapMinutes: number;
  readonly minTransitGapMinutes: number;
  readonly maxTransitGapMinutes: number;
  readonly configured: boolean;
}

/** Hub summary returned for background scheduling and cadence sweeps. */
export interface ConfiguredSchedulingHub {
  hubId: string;
  userId: string;
  timezone: string;
}

/** Shape of the JSON preferences object stored on `hub.preferences`. */
interface HubPreferencesJson {
  readonly timezone?: unknown;
}

/** Inputs needed to construct the upsert payload for `scheduling_preference`. */
interface PreferenceUpsertInput {
  readonly hubId: string;
  readonly current: ResolvedSchedulingPreferences;
  readonly update: SchedulingPreferencesUpdate;
  readonly normalizedCommitments: readonly SchedulingCommitment[];
}

/** Stored preference row shape inferred from Drizzle schema. */
type StoredPreferenceRow = typeof schedulingPreference.$inferSelect;

/** Stored commitment input array type from the update contract. */
type UpdateCommitments = NonNullable<SchedulingPreferencesUpdate['commitments']>;

/** The default shapes allowed to absorb slack — the ones that genuinely expand to fill time. */
const DEFAULT_BACKFILL_SHAPES: readonly WorkShape[] = [
  'deep_writing',
  'architecture_brainstorm',
  'interstitial_reading',
];

/** Read the fallback timezone stored in `hub.preferences`, if present and valid. */
async function readHubTimezone(db: Database, hubId: string): Promise<string | null> {
  const [hubRow] = await db
    .select({ preferences: hub.preferences })
    .from(hub)
    .where(eq(hub.id, hubId))
    .limit(1);
  const prefs = hubRow?.preferences as HubPreferencesJson | null | undefined;
  return typeof prefs?.timezone === 'string' ? prefs.timezone : null;
}

/** Construct default resolved preferences for a Hub with no saved scheduling row. */
function buildDefaultPreferences(
  hubId: string,
  hubTimezone: string | null,
): ResolvedSchedulingPreferences {
  return {
    hubId,
    timezone: hubTimezone ?? FALLBACK_TIMEZONE,
    windows: defaultAvailabilityWindows(),
    commitments: [],
    reflectionForMeetings: true,
    backfillShapes: DEFAULT_BACKFILL_SHAPES,
    checkInCadenceMinutes: DEFAULT_CHECK_IN_CADENCE_MINUTES,
    autoReorganizeOnDrift: true,
    maxUnplannedGapMinutes: 60,
    minTransitGapMinutes: 15,
    maxTransitGapMinutes: 120,
    configured: false,
  };
}

/** Normalize persisted availability windows into typed contract objects. */
function mapStoredWindows(rows: StoredPreferenceRow['windows']): AvailabilityWindow[] {
  return rows.map((w) => ({
    weekday: w.weekday,
    startMinute: w.startMinute,
    endMinute: w.endMinute,
    kind: w.kind as AvailabilityWindow['kind'],
    label: w.label,
  }));
}

/** Filter and normalize persisted commitments, dropping any with unrecognized work shapes. */
function mapStoredCommitments(rows: StoredPreferenceRow['commitments']): SchedulingCommitment[] {
  return rows.flatMap((c) => {
    const shape = asWorkShape(c.shape);
    if (shape === null) return [];
    return [
      {
        id: c.id,
        shape,
        title: c.title,
        organizationId: c.organizationId as SchedulingCommitment['organizationId'],
        taskId: c.taskId as SchedulingCommitment['taskId'],
        sessionsPerWeek: c.sessionsPerWeek,
        minutesPerSession: c.minutesPerSession,
        location: c.location,
        workPlaceId: (c.workPlaceId ?? null) as SchedulingCommitment['workPlaceId'],
        attendees: c.attendees,
        active: c.active,
      },
    ];
  });
}

/** Convert a persisted preference row into resolved preferences. */
function mapStoredPreferences(
  hubId: string,
  row: StoredPreferenceRow,
  hubTimezone: string | null,
): ResolvedSchedulingPreferences {
  const windows = mapStoredWindows(row.windows);
  return {
    hubId,
    timezone: row.timezone ?? hubTimezone ?? FALLBACK_TIMEZONE,
    windows: windows.length > 0 ? windows : defaultAvailabilityWindows(),
    commitments: mapStoredCommitments(row.commitments),
    reflectionForMeetings: row.reflectionForMeetings,
    backfillShapes: row.backfillShapes.flatMap((s) => {
      const shape = asWorkShape(s);
      return shape === null ? [] : [shape];
    }),
    checkInCadenceMinutes: row.checkInCadenceMinutes,
    autoReorganizeOnDrift: row.autoReorganizeOnDrift,
    maxUnplannedGapMinutes: row.maxUnplannedGapMinutes,
    minTransitGapMinutes: row.minTransitGapMinutes,
    maxTransitGapMinutes: row.maxTransitGapMinutes,
    configured: true,
  };
}

/** Assign deterministic ids to incoming commitments that arrived without one. */
function assignCommitmentIds(
  commitments: UpdateCommitments,
  newIds: readonly string[],
  hubId: string,
): SchedulingCommitment[] {
  let idCursor = 0;
  return commitments.map((c) => {
    const id = c.id ?? newIds[idCursor++] ?? `${hubId}-${String(idCursor)}`;
    return { ...c, id };
  });
}

/** Verify active work-place references and copy their canonical names onto commitments. */
async function resolveCommitmentWorkPlaces(
  db: Database,
  hubId: string,
  commitments: readonly SchedulingCommitment[],
): Promise<SchedulingCommitment[]> {
  const requestedPlaceIds = [
    ...new Set(
      commitments.flatMap((commitment) =>
        commitment.workPlaceId === null ? [] : [commitment.workPlaceId],
      ),
    ),
  ];
  const placeRows =
    requestedPlaceIds.length === 0
      ? []
      : await db
          .select({ id: workPlace.id, name: workPlace.name })
          .from(workPlace)
          .where(
            and(
              eq(workPlace.hubId, hubId),
              inArray(workPlace.id, requestedPlaceIds),
              isNull(workPlace.archivedAt),
            ),
          );
  const placeNames = new Map(placeRows.map((place) => [place.id, place.name]));
  if (placeNames.size !== requestedPlaceIds.length) {
    throw new NotFoundError('Work place not found');
  }
  return commitments.map((commitment) => ({
    ...commitment,
    location:
      commitment.workPlaceId === null
        ? commitment.location
        : (placeNames.get(commitment.workPlaceId) ?? commitment.location),
  }));
}

/** Build the database insert/update payload from merged scheduling preferences. */
function buildPreferenceUpsertValues(
  input: PreferenceUpsertInput,
): typeof schedulingPreference.$inferInsert {
  const { hubId, current, update, normalizedCommitments } = input;
  return {
    hubId,
    timezone: update.timezone ?? current.timezone,
    windows: (update.windows ?? current.windows).map((w) => ({
      weekday: w.weekday,
      startMinute: w.startMinute,
      endMinute: w.endMinute,
      kind: w.kind,
      label: w.label,
    })),
    commitments: normalizedCommitments.map((c) => ({
      id: c.id,
      shape: c.shape,
      title: c.title,
      organizationId: c.organizationId,
      taskId: c.taskId,
      sessionsPerWeek: c.sessionsPerWeek,
      minutesPerSession: c.minutesPerSession,
      location: c.location,
      workPlaceId: c.workPlaceId ?? null,
      attendees: [...c.attendees],
      active: c.active,
    })),
    reflectionForMeetings: update.reflectionForMeetings ?? current.reflectionForMeetings,
    // Only backfill-eligible shapes are stored, so an ineligible choice cannot silently linger.
    backfillShapes: (update.backfillShapes ?? current.backfillShapes).filter(
      (s) => workShapeProfile(s).backfillEligible,
    ),
    checkInCadenceMinutes: update.checkInCadenceMinutes ?? current.checkInCadenceMinutes,
    autoReorganizeOnDrift: update.autoReorganizeOnDrift ?? current.autoReorganizeOnDrift,
    maxUnplannedGapMinutes: update.maxUnplannedGapMinutes ?? current.maxUnplannedGapMinutes,
    minTransitGapMinutes: update.minTransitGapMinutes ?? current.minTransitGapMinutes,
    maxTransitGapMinutes: update.maxTransitGapMinutes ?? current.maxTransitGapMinutes,
  };
}

/**
 * Read a Hub's scheduling configuration, substituting documented defaults where unset.
 *
 * @param db - The database client.
 * @param hubId - The owning Hub.
 * @returns the resolved configuration; `configured` is false until the person saves their own.
 */
export async function loadSchedulingPreferences(
  db: Database,
  hubId: string,
): Promise<ResolvedSchedulingPreferences> {
  const [row] = await db
    .select()
    .from(schedulingPreference)
    .where(eq(schedulingPreference.hubId, hubId))
    .limit(1);
  const hubTimezone = await readHubTimezone(db, hubId);

  if (row === undefined) {
    return buildDefaultPreferences(hubId, hubTimezone);
  }
  return mapStoredPreferences(hubId, row, hubTimezone);
}

/**
 * Save a Hub's scheduling configuration, merging over whatever is there.
 *
 * @param db - The database client.
 * @param hubId - The owning Hub.
 * @param update - The partial update; every provided field replaces wholesale.
 * @param newIds - Ids to assign to commitments that arrive without one, in order.
 * @returns the resolved configuration after the write.
 * @throws {@link NotFoundError} when a referenced `workPlaceId` does not exist or is archived.
 */
export async function saveSchedulingPreferences(
  db: Database,
  hubId: string,
  update: SchedulingPreferencesUpdate,
  newIds: readonly string[],
): Promise<ResolvedSchedulingPreferences> {
  const current = await loadSchedulingPreferences(db, hubId);
  const commitments =
    update.commitments === undefined
      ? current.commitments
      : assignCommitmentIds(update.commitments, newIds, hubId);

  const normalizedCommitments = await resolveCommitmentWorkPlaces(db, hubId, commitments);
  const values = buildPreferenceUpsertValues({
    hubId,
    current,
    update,
    normalizedCommitments,
  });

  await db
    .insert(schedulingPreference)
    .values(values)
    .onConflictDoUpdate({ target: schedulingPreference.hubId, set: values });
  return loadSchedulingPreferences(db, hubId);
}

/**
 * List all Hubs that have persisted scheduling preferences so sweeps can evaluate them.
 *
 * @param db - The database client.
 * @returns configured Hub ids, owning user ids, and resolved timezones.
 */
export async function hubsWithSchedulingConfigured(
  db: Database,
): Promise<ConfiguredSchedulingHub[]> {
  const rows = await db
    .select({
      hubId: schedulingPreference.hubId,
      timezone: schedulingPreference.timezone,
      userId: hub.userId,
    })
    .from(schedulingPreference)
    .innerJoin(hub, eq(hub.id, schedulingPreference.hubId));
  return rows.map((r) => ({
    hubId: r.hubId,
    userId: r.userId,
    timezone: r.timezone ?? FALLBACK_TIMEZONE,
  }));
}
