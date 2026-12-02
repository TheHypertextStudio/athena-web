/**
 * Assembles the active canonical evidence bundle required by the pure
 * work-location resolver (`@docket/planning/work-location-resolution`).
 *
 * Depends on `shared.ts` for Hub ownership and `assertions.ts` for active
 * canonical assertion reads.
 */
import {
  calendarItem,
  timeContext,
  timeInterval,
  timeRecord,
  workLocationObservation,
  workPlace,
  workScheduleException,
  workSchedulePlan,
  type Database,
} from '@docket/db';
import {
  WorkScheduleExceptionOut,
  WorkSchedulePlanOut,
} from '@docket/planning/work-location-contract';
import type { WorkLocationResolutionState } from '@docket/planning/work-location-resolution';
import { instantAt } from '@docket/planning/zoned-time';
import { and, asc, desc, eq, isNull, lte, ne } from 'drizzle-orm';

import { listWorkLocationAssertions } from './assertions';
import { ownedHub } from './shared';

/** Minimal calendar-item projection needed to build work-block evidence. */
interface CalendarItemWorkBlockRow {
  readonly id: string;
  readonly placeId: string | null;
  readonly startsAt: Date | null;
  readonly endsAt: Date | null;
  readonly allDayStartDate: string | null;
  readonly allDayEndDate: string | null;
  readonly timezone: string | null;
}

/** Minimal active time-interval projection needed for live time-context evidence. */
interface ActiveTimeContextRow {
  readonly placeId: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date | null;
}

/** Convert active calendar items with assigned saved places into timed resolution blocks. */
function mapResolutionWorkBlocks(
  itemRows: readonly CalendarItemWorkBlockRow[],
  timezone: string,
): WorkLocationResolutionState['workBlocks'] {
  return itemRows.flatMap((item) => {
    if (!item.placeId) return [];
    if (item.startsAt && item.endsAt) {
      return [{ id: item.id, placeId: item.placeId, startsAt: item.startsAt, endsAt: item.endsAt }];
    }
    if (item.allDayStartDate && item.allDayEndDate) {
      const zone = item.timezone ?? timezone;
      return [
        {
          id: item.id,
          placeId: item.placeId,
          startsAt: instantAt(item.allDayStartDate, 0, zone),
          endsAt: instantAt(item.allDayEndDate, 0, zone),
        },
      ];
    }
    return [];
  });
}

/** Filter active time-context rows down to those anchored to a saved work place. */
function mapActiveTimeContexts(
  timeRows: readonly ActiveTimeContextRow[],
): WorkLocationResolutionState['activeTimeContexts'] {
  return timeRows.flatMap((row) =>
    row.placeId ? [{ placeId: row.placeId, startsAt: row.startsAt, endsAt: row.endsAt }] : [],
  );
}

/** Parse versioned default plans alongside their dated replacement exceptions. */
function mapResolutionPlans(
  planRows: readonly (typeof workSchedulePlan.$inferSelect)[],
  scheduleExceptions: readonly (typeof workScheduleException.$inferSelect)[],
): WorkLocationResolutionState['plans'] {
  return planRows.map((plan) => ({
    plan: WorkSchedulePlanOut.parse({
      id: plan.id,
      anchorDate: plan.anchorDate,
      timezone: plan.timezone,
      effectiveFrom: plan.effectiveFrom,
      effectiveUntil: plan.effectiveUntil,
      cycleDays: plan.cycleDays,
      revision: plan.revision,
      createdAt: plan.createdAt.toISOString(),
      updatedAt: plan.updatedAt.toISOString(),
    }),
    exceptions: scheduleExceptions
      .filter((exception) => exception.planVersionId === plan.id)
      .map((exception) =>
        WorkScheduleExceptionOut.parse({
          id: exception.id,
          planVersionId: exception.planVersionId,
          date: exception.date,
          segments: exception.segments,
          origin: exception.origin as 'docket' | 'provider',
          createdAt: exception.createdAt.toISOString(),
          updatedAt: exception.updatedAt.toISOString(),
        }),
      ),
  }));
}

/** Load all canonical place, assertion, observation, block, and schedule tables in parallel. */
async function loadResolutionEvidence(database: Database, hubId: string, userId: string) {
  return Promise.all([
    database
      .select({ id: workPlace.id, name: workPlace.name })
      .from(workPlace)
      .where(and(eq(workPlace.hubId, hubId), isNull(workPlace.archivedAt))),
    listWorkLocationAssertions(database, hubId),
    database
      .select()
      .from(workLocationObservation)
      .where(eq(workLocationObservation.hubId, hubId))
      .orderBy(desc(workLocationObservation.observedAt)),
    database
      .select({
        id: calendarItem.id,
        placeId: calendarItem.workPlaceId,
        startsAt: calendarItem.startsAt,
        endsAt: calendarItem.endsAt,
        allDayStartDate: calendarItem.allDayStartDate,
        allDayEndDate: calendarItem.allDayEndDate,
        timezone: calendarItem.timezone,
      })
      .from(calendarItem)
      .where(
        and(
          eq(calendarItem.userId, userId),
          isNull(calendarItem.archivedAt),
          ne(calendarItem.status, 'cancelled'),
        ),
      ),
    database
      .select({
        placeId: calendarItem.workPlaceId,
        startsAt: timeInterval.startedAt,
        endsAt: timeInterval.endedAt,
      })
      .from(timeInterval)
      .innerJoin(timeRecord, eq(timeRecord.id, timeInterval.timeRecordId))
      .innerJoin(timeContext, eq(timeContext.timeRecordId, timeRecord.id))
      .innerJoin(calendarItem, eq(calendarItem.id, timeContext.docketEntityId))
      .where(
        and(
          eq(timeInterval.hubId, hubId),
          eq(timeInterval.mode, 'human_active'),
          isNull(timeInterval.endedAt),
          isNull(timeInterval.supersededById),
          eq(timeContext.role, 'planning_context'),
          eq(calendarItem.userId, userId),
        ),
      ),
    database
      .select()
      .from(workSchedulePlan)
      .where(eq(workSchedulePlan.hubId, hubId))
      .orderBy(asc(workSchedulePlan.effectiveFrom)),
    database
      .select()
      .from(workScheduleException)
      .where(eq(workScheduleException.hubId, hubId))
      .orderBy(asc(workScheduleException.date)),
  ]);
}

/**
 * Load all active canonical evidence required by the pure resolver.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param now - Reference timestamp used to expire stale observations before reading.
 * @returns Normalized evidence state consumed by `resolveWorkLocationPoint` and range resolvers.
 * @throws {NotFoundError} When `hubId` does not exist.
 */
export async function loadWorkLocationResolutionState(
  database: Database,
  hubId: string,
  now = new Date(),
): Promise<WorkLocationResolutionState> {
  const { userId, timezone } = await ownedHub(database, hubId);
  await database.delete(workLocationObservation).where(lte(workLocationObservation.expiresAt, now));
  const [placeRows, assertionList, observations, itemRows, timeRows, planRows, scheduleExceptions] =
    await loadResolutionEvidence(database, hubId, userId);

  return {
    timezone,
    places: placeRows,
    assertions: assertionList.items.map((assertion) => ({
      id: assertion.id,
      placeId: assertion.placeId,
      schedule: assertion.schedule,
      exceptions: assertion.exceptions,
      revision: assertion.revision,
      updatedAt: new Date(assertion.updatedAt),
      tieBreaker: assertion.originConnectionId ?? assertion.id,
    })),
    observations: observations.map((observation) => ({
      source: observation.source as 'manual' | 'device',
      placeId: observation.placeId,
      accuracyMeters: observation.accuracyMeters,
      observedAt: observation.observedAt,
      expiresAt: observation.expiresAt,
    })),
    workBlocks: mapResolutionWorkBlocks(itemRows, timezone),
    activeTimeContexts: mapActiveTimeContexts(timeRows),
    plans: mapResolutionPlans(planRows, scheduleExceptions),
  };
}
