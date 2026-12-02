/**
 * Hub-owned persistence for explicit canonical work-location assertions and
 * weekly occurrence exceptions.
 *
 * Depends only on `shared.ts`; sibling modules `resolution` and `sync` consume
 * `listWorkLocationAssertions` from here.
 */
import { workLocationAssertion, workLocationException, type Database } from '@docket/db';
import { mondayWeekdayIndex } from '@docket/planning/calendar-date';
import {
  WorkLocationAssertionListOut,
  WorkLocationAssertionOut,
  WorkLocationOccurrenceException,
  type WorkLocationAssertionCreate,
  type WorkLocationSchedule,
} from '@docket/planning/work-location-contract';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import { ConflictError, NotFoundError } from '../../../error';
import { ownedHub, persisted, requireAssertion, requirePlace } from './shared';

/** Partial field patch accepted by {@link updateWorkLocationAssertion}. */
export interface WorkLocationAssertionPatch {
  /** Replacement saved place id when moving an assertion to another place. */
  readonly placeId?: string | undefined;
  /** Replacement schedule definition when editing timing or recurrence. */
  readonly schedule?: WorkLocationSchedule | undefined;
}

/** Load all occurrence exceptions for a set of assertions. */
async function exceptionsByAssertion(
  database: Database,
  hubId: string,
  assertionIds: readonly string[],
): Promise<Map<string, WorkLocationOccurrenceException[]>> {
  const grouped = new Map<string, WorkLocationOccurrenceException[]>();
  if (assertionIds.length === 0) return grouped;
  const rows = await database
    .select()
    .from(workLocationException)
    .where(
      and(
        eq(workLocationException.hubId, hubId),
        inArray(workLocationException.assertionId, [...assertionIds]),
      ),
    )
    .orderBy(asc(workLocationException.date));
  for (const row of rows) {
    const exception = WorkLocationOccurrenceException.parse(
      row.action === 'cancel'
        ? { action: 'cancel', date: row.date }
        : {
            action: 'replace',
            date: row.date,
            placeId: row.replacementPlaceId,
            schedule: row.replacementSchedule,
          },
    );
    grouped.set(row.assertionId, [...(grouped.get(row.assertionId) ?? []), exception]);
  }
  return grouped;
}

/** Project one assertion row and its exceptions onto the public canonical DTO. */
function assertionOut(
  row: typeof workLocationAssertion.$inferSelect,
  exceptions: readonly WorkLocationOccurrenceException[],
): WorkLocationAssertionOut {
  return WorkLocationAssertionOut.parse({
    id: row.id,
    placeId: row.placeId,
    schedule: row.schedule,
    exceptions,
    origin: row.origin,
    originProvider: row.originProvider,
    originConnectionId: row.originConnectionId,
    revision: row.revision,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

/** Re-read one updated active assertion DTO after a revision-bumping write. */
async function readUpdatedAssertion(
  database: Database,
  hubId: string,
  assertionId: string,
  operation: string,
): Promise<WorkLocationAssertionOut> {
  return persisted(
    (await listWorkLocationAssertions(database, hubId)).items.find(
      (candidate) => candidate.id === assertionId,
    ),
    operation,
  );
}

/** Enforce that an occurrence exception targets a real date on a weekly assertion. */
function validateWeeklyOccurrence(
  assertion: typeof workLocationAssertion.$inferSelect,
  date: string,
  exception: WorkLocationOccurrenceException,
): void {
  if (assertion.schedule.type !== 'weekly_all_day' && assertion.schedule.type !== 'weekly_timed') {
    throw new ConflictError('Only weekly assertions have occurrence exceptions');
  }
  if (date !== exception.date) throw new ConflictError('Occurrence date does not match the route');
  const afterEnd =
    assertion.schedule.effectiveUntil !== null && date > assertion.schedule.effectiveUntil;
  if (
    date < assertion.schedule.effectiveFrom ||
    afterEnd ||
    !assertion.schedule.weekdays.includes(mondayWeekdayIndex(date))
  ) {
    throw new ConflictError('That date is not an occurrence of this weekly assertion');
  }
}

/**
 * Return every active explicit assertion owned by a Hub.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @returns List of active canonical assertions with their occurrence exceptions.
 * @throws {NotFoundError} When `hubId` does not exist.
 */
export async function listWorkLocationAssertions(
  database: Database,
  hubId: string,
): Promise<WorkLocationAssertionListOut> {
  await ownedHub(database, hubId);
  const rows = await database
    .select()
    .from(workLocationAssertion)
    .where(and(eq(workLocationAssertion.hubId, hubId), isNull(workLocationAssertion.archivedAt)))
    .orderBy(asc(workLocationAssertion.createdAt));
  const exceptions = await exceptionsByAssertion(
    database,
    hubId,
    rows.map((row) => row.id),
  );
  return WorkLocationAssertionListOut.parse({
    items: rows.map((row) => assertionOut(row, exceptions.get(row.id) ?? [])),
  });
}

/**
 * Create one explicit one-off or weekly canonical assertion.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param input - Saved place id and schedule definition.
 * @returns The created assertion DTO.
 * @throws {NotFoundError} When the referenced saved place does not exist.
 */
export async function createWorkLocationAssertion(
  database: Database,
  hubId: string,
  input: WorkLocationAssertionCreate,
): Promise<WorkLocationAssertionOut> {
  await requirePlace(database, hubId, input.placeId);
  const row = persisted(
    await database
      .insert(workLocationAssertion)
      .values({ hubId, placeId: input.placeId, schedule: input.schedule })
      .returning()
      .then((rows) => rows[0]),
    'create assertion',
  );
  return assertionOut(row, []);
}

/**
 * Patch one owned assertion and advance its canonical revision.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param assertionId - Canonical assertion id to update.
 * @param input - Partial place or schedule replacement fields.
 * @returns The updated assertion DTO at its incremented revision.
 * @throws {NotFoundError} When the assertion or replacement place is missing.
 */
export async function updateWorkLocationAssertion(
  database: Database,
  hubId: string,
  assertionId: string,
  input: WorkLocationAssertionPatch,
): Promise<WorkLocationAssertionOut> {
  const existing = await requireAssertion(database, hubId, assertionId);
  if (input.placeId) await requirePlace(database, hubId, input.placeId);
  await database
    .update(workLocationAssertion)
    .set({
      placeId: input.placeId ?? existing.placeId,
      schedule: input.schedule ?? existing.schedule,
      revision: existing.revision + 1,
      updatedAt: new Date(),
    })
    .where(and(eq(workLocationAssertion.hubId, hubId), eq(workLocationAssertion.id, assertionId)));
  return readUpdatedAssertion(database, hubId, assertionId, 'read updated assertion');
}

/**
 * Soft-delete one owned assertion so bound provider deletes may be fanned out.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param assertionId - Canonical assertion id to archive.
 * @returns The archived assertion DTO at its incremented revision.
 * @throws {NotFoundError} When the assertion is missing or already archived.
 */
export async function archiveWorkLocationAssertion(
  database: Database,
  hubId: string,
  assertionId: string,
): Promise<WorkLocationAssertionOut> {
  const existing = await requireAssertion(database, hubId, assertionId);
  const now = new Date();
  const updated = persisted(
    await database
      .update(workLocationAssertion)
      .set({ archivedAt: now, updatedAt: now, revision: existing.revision + 1 })
      .where(and(eq(workLocationAssertion.hubId, hubId), eq(workLocationAssertion.id, assertionId)))
      .returning()
      .then((rows) => rows[0]),
    'archive assertion',
  );
  const exceptions = await exceptionsByAssertion(database, hubId, [assertionId]);
  return assertionOut(updated, exceptions.get(assertionId) ?? []);
}

/**
 * Create or replace one weekly occurrence exception and advance the series revision.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param assertionId - Weekly assertion id.
 * @param date - Civil occurrence date (`YYYY-MM-DD`) in the series schedule.
 * @param exception - Cancellation or replacement exception payload.
 * @returns The updated parent assertion DTO including the saved exception.
 * @throws {NotFoundError} When the assertion or replacement place is missing.
 * @throws {ConflictError} When the assertion is not weekly or `date` is not an occurrence.
 */
export async function setWorkLocationOccurrence(
  database: Database,
  hubId: string,
  assertionId: string,
  date: string,
  exception: WorkLocationOccurrenceException,
): Promise<WorkLocationAssertionOut> {
  const assertion = await requireAssertion(database, hubId, assertionId);
  validateWeeklyOccurrence(assertion, date, exception);
  if (exception.action === 'replace') {
    await requirePlace(database, hubId, exception.placeId);
    // `date` names the original weekly occurrence. The one-off replacement owns its target date,
    // which may differ when a person drags that occurrence to another day. The DTO has already
    // validated the replacement as one finite one-off schedule, while the checks above prove that
    // the exception key still identifies a real occurrence in this series.
  }
  await database.transaction(async (tx) => {
    await tx
      .insert(workLocationException)
      .values({
        hubId,
        assertionId,
        date,
        action: exception.action,
        replacementPlaceId: exception.action === 'replace' ? exception.placeId : null,
        replacementSchedule: exception.action === 'replace' ? exception.schedule : null,
      })
      .onConflictDoUpdate({
        target: [workLocationException.assertionId, workLocationException.date],
        set: {
          action: exception.action,
          replacementPlaceId: exception.action === 'replace' ? exception.placeId : null,
          replacementSchedule: exception.action === 'replace' ? exception.schedule : null,
          updatedAt: new Date(),
        },
      });
    await tx
      .update(workLocationAssertion)
      .set({ revision: assertion.revision + 1, updatedAt: new Date() })
      .where(
        and(eq(workLocationAssertion.hubId, hubId), eq(workLocationAssertion.id, assertionId)),
      );
  });
  return readUpdatedAssertion(database, hubId, assertionId, 'read occurrence update');
}

/**
 * Remove one occurrence exception and advance the owning series revision.
 *
 * @param database - Drizzle database handle.
 * @param hubId - Owning Hub id.
 * @param assertionId - Weekly assertion id.
 * @param date - Civil occurrence date (`YYYY-MM-DD`) whose exception should be cleared.
 * @returns The updated parent assertion DTO with the exception removed.
 * @throws {NotFoundError} When the assertion or occurrence exception does not exist.
 */
export async function clearWorkLocationOccurrence(
  database: Database,
  hubId: string,
  assertionId: string,
  date: string,
): Promise<WorkLocationAssertionOut> {
  const assertion = await requireAssertion(database, hubId, assertionId);
  const removed = await database
    .delete(workLocationException)
    .where(
      and(
        eq(workLocationException.hubId, hubId),
        eq(workLocationException.assertionId, assertionId),
        eq(workLocationException.date, date),
      ),
    )
    .returning({ id: workLocationException.id });
  if (!removed[0]) throw new NotFoundError('Work location occurrence exception not found');
  await database
    .update(workLocationAssertion)
    .set({ revision: assertion.revision + 1, updatedAt: new Date() })
    .where(and(eq(workLocationAssertion.hubId, hubId), eq(workLocationAssertion.id, assertionId)));
  return readUpdatedAssertion(database, hubId, assertionId, 'read restored occurrence');
}
