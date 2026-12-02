/**
 * `@docket/api` — read-only queries over calendar items and supporting organization labels.
 *
 * Supplies busy windows for availability calculation, ordered day blocks for the daily directive
 * loop, and shaped week blocks (with follow-up debrief links) for the weekly plan response.
 * Imports leaf helpers from `./shared`.
 */
import type { Database } from '@docket/db';
import { calendarItem, calendarItemRelation, organization } from '@docket/db';
import type { WorkShape } from '@docket/planning/scheduling-contract';
import { addDays, instantAt, localDateString } from '@docket/planning/zoned-time';
import { and, eq, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm';

import type { BusyItem } from '../availability';
import type { DateRange } from './shared';
import { asWorkShape, extractAttendeeLabels } from './shared';

/** One block on the wire, read straight off the calendar rather than from a cached plan. */
export interface CalendarWeekBlock {
  readonly calendarItemId: string;
  readonly shape: WorkShape;
  readonly title: string;
  readonly start: number;
  readonly end: number;
  readonly date: string;
  readonly organizationId: string | null;
  readonly location: string | null;
  readonly workPlaceId: string | null;
  readonly attendees: readonly string[];
  readonly origin: string;
  readonly anchorCalendarItemId: string | null;
}

/** One scheduler-visible block returned for a single local day. */
export interface LoadedDayBlock {
  calendarItemId: string;
  title: string;
  shape: WorkShape | null;
  start: number;
  end: number;
  done: boolean;
  schedulerOwned: boolean;
  location: string | null;
}

/**
 * Read everything already on the calendar in a window.
 *
 * @param db - The database client.
 * @param userId - The owning user.
 * @param range - The instant range to read.
 * @returns busy items, including their location and attendees so travel and debriefs can be
 *   inferred from real commitments rather than declared by hand.
 */
export async function loadBusyItems(
  db: Database,
  userId: string,
  range: DateRange,
): Promise<BusyItem[]> {
  const rows = await db
    .select({
      id: calendarItem.id,
      title: calendarItem.title,
      startsAt: calendarItem.startsAt,
      endsAt: calendarItem.endsAt,
      location: calendarItem.location,
      attendees: calendarItem.attendees,
      workShape: calendarItem.workShape,
      origin: calendarItem.origin,
      status: calendarItem.status,
    })
    .from(calendarItem)
    .where(
      and(
        eq(calendarItem.userId, userId),
        isNotNull(calendarItem.startsAt),
        isNotNull(calendarItem.endsAt),
        gte(calendarItem.startsAt, range.start),
        lt(calendarItem.startsAt, range.end),
        sql`${calendarItem.archivedAt} is null`,
      ),
    );

  return rows.flatMap((r) => {
    /* v8 ignore next -- @preserve defensive: the query above filters both columns isNotNull */
    if (r.startsAt === null || r.endsAt === null) return [];
    if (r.status === 'cancelled') return [];
    return [
      {
        id: r.id,
        title: r.title,
        start: r.startsAt.getTime(),
        end: r.endsAt.getTime(),
        location: r.location,
        attendees: extractAttendeeLabels(r.attendees),
        workShape: r.workShape,
        schedulerOwned: r.origin === 'scheduler',
      },
    ];
  });
}

/**
 * Resolve workspace names for a set of organization ids, for display on generated blocks.
 *
 * @param db - The database client.
 * @param ids - Organization ids to look up (duplicates are ignored).
 * @returns a map from organization id to display name.
 */
export async function loadOrganizationNames(
  db: Database,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await db
    .select({ id: organization.id, name: organization.name })
    .from(organization)
    .where(inArray(organization.id, unique));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/**
 * Read one day's scheduler-visible blocks, ordered by start time.
 *
 * @param db - The database client.
 * @param userId - The owning user.
 * @param date - Local `YYYY-MM-DD` date.
 * @param timezone - Hub IANA timezone.
 * @returns non-cancelled blocks starting on that local day.
 */
export async function loadDayBlocks(
  db: Database,
  userId: string,
  date: string,
  timezone: string,
): Promise<LoadedDayBlock[]> {
  const start = instantAt(date, 0, timezone);
  const end = instantAt(addDays(date, 1), 0, timezone);
  const rows = await db
    .select({
      id: calendarItem.id,
      title: calendarItem.title,
      startsAt: calendarItem.startsAt,
      endsAt: calendarItem.endsAt,
      workShape: calendarItem.workShape,
      origin: calendarItem.origin,
      status: calendarItem.status,
      location: calendarItem.location,
    })
    .from(calendarItem)
    .where(
      and(
        eq(calendarItem.userId, userId),
        isNotNull(calendarItem.startsAt),
        isNotNull(calendarItem.endsAt),
        gte(calendarItem.startsAt, start),
        lt(calendarItem.startsAt, end),
        sql`${calendarItem.archivedAt} is null`,
      ),
    )
    .orderBy(calendarItem.startsAt);

  return rows.flatMap((r) => {
    /* v8 ignore next -- @preserve defensive: the query above filters both columns isNotNull */
    if (r.startsAt === null || r.endsAt === null) return [];
    if (r.status === 'cancelled') return [];
    return [
      {
        calendarItemId: r.id,
        title: r.title,
        shape: asWorkShape(r.workShape),
        start: r.startsAt.getTime(),
        end: r.endsAt.getTime(),
        // A block is "done" once it has been marked free — the calendar's own completion signal.
        done: r.status === 'free',
        schedulerOwned: r.origin === 'scheduler',
        location: r.location,
      },
    ];
  });
}

/** Resolve `follow_up` source item ids keyed by target debrief calendar-item id. */
async function loadFollowUpAnchors(
  db: Database,
  targetIds: readonly string[],
): Promise<Map<string, string>> {
  const anchorByTarget = new Map<string, string>();
  if (targetIds.length === 0) return anchorByTarget;
  const relations = await db
    .select()
    .from(calendarItemRelation)
    .where(
      and(
        inArray(calendarItemRelation.targetItemId, [...targetIds]),
        eq(calendarItemRelation.role, 'follow_up'),
      ),
    );
  for (const relation of relations) {
    anchorByTarget.set(relation.targetItemId, relation.sourceItemId);
  }
  return anchorByTarget;
}

/**
 * Read a week's shaped blocks off the calendar, with their debrief links resolved.
 *
 * @remarks
 * Only rows carrying a `work_shape` come back: an ordinary meeting synced from a provider is
 * part of the week's *busy* time (and shows on the calendar), but it is not a block the planner
 * shaped, and reporting it as one would make the coverage figure meaningless.
 *
 * @param db - The database client.
 * @param userId - The owning user.
 * @param bounds - The week's instant bounds.
 * @param timezone - IANA timezone, so each block reports the local date it falls on.
 * @returns the week's shaped blocks, ordered by start.
 */
export async function loadWeekBlocks(
  db: Database,
  userId: string,
  bounds: DateRange,
  timezone: string,
): Promise<CalendarWeekBlock[]> {
  const rows = await db
    .select()
    .from(calendarItem)
    .where(
      and(
        eq(calendarItem.userId, userId),
        isNotNull(calendarItem.startsAt),
        isNotNull(calendarItem.endsAt),
        isNotNull(calendarItem.workShape),
        gte(calendarItem.startsAt, bounds.start),
        lt(calendarItem.startsAt, bounds.end),
        sql`${calendarItem.archivedAt} is null`,
      ),
    )
    .orderBy(calendarItem.startsAt);

  const anchorByTarget = await loadFollowUpAnchors(
    db,
    rows.map((r) => r.id),
  );

  return rows.flatMap((row) => {
    const shape = asWorkShape(row.workShape);
    if (shape === null || row.startsAt === null || row.endsAt === null) return [];
    return [
      {
        calendarItemId: row.id,
        shape,
        title: row.title,
        start: row.startsAt.getTime(),
        end: row.endsAt.getTime(),
        date: localDateString(row.startsAt, timezone),
        organizationId: row.organizationId,
        location: row.location,
        workPlaceId: row.workPlaceId,
        attendees: extractAttendeeLabels(row.attendees),
        origin: row.origin,
        anchorCalendarItemId: anchorByTarget.get(row.id) ?? null,
      },
    ];
  });
}
