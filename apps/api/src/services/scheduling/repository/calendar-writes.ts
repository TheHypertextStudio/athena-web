/**
 * `@docket/api` — calendar mutations owned by the scheduling service.
 *
 * Enforces the repository persistence invariants: the scheduler only clears, moves, defers, or
 * displaces rows with `origin = 'scheduler'`, and every generated block carries `origin`,
 * `workShape`, and `scheduleRunId`. Imports `DateRange` from `./shared`.
 */
import type { Database } from '@docket/db';
import { calendarItem, calendarItemRelation, calendarLayer } from '@docket/db';
import { instantAt, localMinuteOfDay } from '@docket/planning/zoned-time';
import { and, eq, gte, isNotNull, lt } from 'drizzle-orm';

import type { PlannedBlock } from '../week-planner';
import type { DateRange } from './shared';

/** A persisted generated block, joined back to its workspace name for display. */
export interface PersistedBlock extends PlannedBlock {
  readonly calendarItemId: string;
  readonly organizationName: string | null;
}

/** Input payload for {@link persistPlannedBlocks}. */
export interface PersistPlannedBlocksInput {
  readonly userId: string;
  readonly runId: string;
  readonly blocks: readonly PlannedBlock[];
}

/** Input payload for {@link moveCalendarItem}. */
export interface MoveCalendarItemInput {
  readonly calendarItemId: string;
  readonly userId: string;
  readonly start: Date;
  readonly end: Date;
}

/** Input payload for {@link deferCalendarItemToDate}. */
export interface DeferCalendarItemInput {
  readonly calendarItemId: string;
  readonly userId: string;
  readonly toDate: string;
  readonly timezone: string;
}

/** Input payload for {@link displaceCalendarItem}. */
export interface DisplaceCalendarItemInput {
  readonly calendarItemId: string;
  readonly userId: string;
  readonly at: Date;
}

/** Arguments for inserting a single planned calendar block. */
interface InsertPlannedBlockInput {
  readonly userId: string;
  readonly layerId: string;
  readonly runId: string;
  readonly block: PlannedBlock;
}

/** Arguments for linking generated debrief blocks back to their anchor items. */
interface LinkDebriefRelationsInput {
  readonly userId: string;
  readonly blocks: readonly PlannedBlock[];
  readonly idByKey: ReadonlyMap<string, string>;
}

/** Resolve (creating on first use) the user's native-blocks layer. */
async function resolveNativeLayerId(db: Database, userId: string): Promise<string> {
  const rows = await db
    .select({ id: calendarLayer.id })
    .from(calendarLayer)
    .where(and(eq(calendarLayer.userId, userId), eq(calendarLayer.sourceKind, 'native_blocks')))
    .orderBy(calendarLayer.createdAt)
    .limit(1);
  const existing = rows[0];
  if (existing) return existing.id;
  const inserted = await db
    .insert(calendarLayer)
    .values({
      userId,
      connectionId: null,
      provider: 'docket',
      sourceKind: 'native_blocks',
      title: 'Docket blocks',
      selected: true,
      visibleByDefault: true,
      editableCore: true,
      primary: false,
    })
    .returning({ id: calendarLayer.id });
  const row = inserted[0];
  /* v8 ignore next -- @preserve defensive: the insert always returns a row */
  if (row === undefined) throw new Error('native layer insert returned no row');
  return row.id;
}

/** Insert one scheduler-owned native block and return its created calendar-item id. */
async function insertPlannedBlock(
  db: Database,
  input: InsertPlannedBlockInput,
): Promise<string | null> {
  const { block } = input;
  const inserted = await db
    .insert(calendarItem)
    .values({
      userId: input.userId,
      layerId: input.layerId,
      kind: 'native_block',
      provider: 'docket',
      status: 'confirmed',
      syncState: 'clean',
      connectionId: null,
      title: block.title,
      location: block.location,
      workPlaceId: block.workPlaceId,
      startsAt: new Date(block.start),
      endsAt: new Date(block.end),
      attendees: block.attendees.map((email) => ({
        email,
        displayName: null,
        responseStatus: 'needsAction',
        organizer: false,
        self: false,
        optional: false,
      })),
      workShape: block.shape,
      origin: 'scheduler',
      scheduleRunId: input.runId,
      organizationId: block.organizationId,
    })
    .returning({ id: calendarItem.id });
  const row = inserted[0];
  /* v8 ignore next -- @preserve defensive: the insert always returns a row */
  return row?.id ?? null;
}

/**
 * Link debrief blocks to what they debrief using `calendar_item_relation`.
 *
 * Uses the calendar's own relation primitive so the link is visible to every other calendar
 * surface rather than only to the planner.
 */
async function linkDebriefRelations(db: Database, input: LinkDebriefRelationsInput): Promise<void> {
  for (const block of input.blocks) {
    const sourceId =
      block.anchorCalendarItemId ??
      (block.anchorKey === null ? null : (input.idByKey.get(block.anchorKey) ?? null));
    const targetId = input.idByKey.get(block.key);
    if (sourceId === null || targetId === undefined) continue;
    await db
      .insert(calendarItemRelation)
      .values({
        sourceItemId: sourceId,
        targetItemId: targetId,
        role: 'follow_up',
        createdByUserId: input.userId,
      })
      .onConflictDoNothing();
  }
}

/**
 * Delete a previous run's blocks for a week — and only those.
 *
 * @param db - The database client.
 * @param userId - The owning user.
 * @param range - The week's instant bounds.
 * @returns how many rows were removed.
 */
export async function clearSchedulerBlocks(
  db: Database,
  userId: string,
  range: DateRange,
): Promise<number> {
  const removed = await db
    .delete(calendarItem)
    .where(
      and(
        eq(calendarItem.userId, userId),
        eq(calendarItem.origin, 'scheduler'),
        isNotNull(calendarItem.startsAt),
        gte(calendarItem.startsAt, range.start),
        lt(calendarItem.startsAt, range.end),
      ),
    )
    .returning({ id: calendarItem.id });
  return removed.length;
}

/**
 * Write a generated week to the calendar.
 *
 * @param db - The database client.
 * @param input - The owning user, run id, and placed blocks.
 * @returns the persisted blocks, each carrying its new calendar-item id.
 */
export async function persistPlannedBlocks(
  db: Database,
  input: PersistPlannedBlocksInput,
): Promise<PersistedBlock[]> {
  if (input.blocks.length === 0) return [];
  const layerId = await resolveNativeLayerId(db, input.userId);

  const idByKey = new Map<string, string>();
  const persisted: PersistedBlock[] = [];
  for (const block of input.blocks) {
    const calendarItemId = await insertPlannedBlock(db, {
      userId: input.userId,
      layerId,
      runId: input.runId,
      block,
    });
    if (calendarItemId === null) continue;
    idByKey.set(block.key, calendarItemId);
    persisted.push({ ...block, calendarItemId, organizationName: null });
  }

  await linkDebriefRelations(db, { userId: input.userId, blocks: input.blocks, idByKey });

  return persisted;
}

/**
 * Move one calendar item, used by the drift reorganization.
 *
 * @param db - The database client.
 * @param input - Item id, owning user, and new start/end instants.
 */
export async function moveCalendarItem(db: Database, input: MoveCalendarItemInput): Promise<void> {
  await db
    .update(calendarItem)
    .set({ startsAt: input.start, endsAt: input.end })
    .where(and(eq(calendarItem.id, input.calendarItemId), eq(calendarItem.userId, input.userId)));
}

/**
 * Move one of the scheduler's own blocks to another local date, keeping its clock time.
 *
 * @remarks
 * Restricted to `origin = 'scheduler'` for the same reason {@link displaceCalendarItem} is: a
 * block a person placed by hand, or one that arrived from an external calendar, is theirs to move.
 * Docket deferring it would be Docket editing someone else's calendar.
 *
 * @param db - The database client.
 * @param input - Item id, owning user, target local date, and timezone.
 * @returns the block's new bounds, or null when there was no such movable block.
 */
export async function deferCalendarItemToDate(
  db: Database,
  input: DeferCalendarItemInput,
): Promise<DateRange | null> {
  const rows = await db
    .select({ startsAt: calendarItem.startsAt, endsAt: calendarItem.endsAt })
    .from(calendarItem)
    .where(
      and(
        eq(calendarItem.id, input.calendarItemId),
        eq(calendarItem.userId, input.userId),
        eq(calendarItem.origin, 'scheduler'),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (row?.startsAt == null || row.endsAt === null) return null;

  // The clock time is preserved rather than the instant, so a block deferred across a DST
  // boundary still lands at "10am" instead of drifting an hour.
  const minuteOfDay = localMinuteOfDay(row.startsAt, input.timezone);
  const durationMinutes = Math.max(
    1,
    Math.round((row.endsAt.getTime() - row.startsAt.getTime()) / 60_000),
  );
  const start = instantAt(input.toDate, minuteOfDay, input.timezone);
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  await db
    .update(calendarItem)
    .set({ startsAt: start, endsAt: end })
    .where(and(eq(calendarItem.id, input.calendarItemId), eq(calendarItem.userId, input.userId)));
  return { start, end };
}

/**
 * Archive a scheduler-owned block the day no longer has room for, preserving it for evening review.
 *
 * @param db - The database client.
 * @param input - Item id, owning user, and archive timestamp.
 */
export async function displaceCalendarItem(
  db: Database,
  input: DisplaceCalendarItemInput,
): Promise<void> {
  await db
    .update(calendarItem)
    .set({ archivedAt: input.at })
    .where(
      and(
        eq(calendarItem.id, input.calendarItemId),
        eq(calendarItem.userId, input.userId),
        eq(calendarItem.origin, 'scheduler'),
      ),
    );
}
