/**
 * Item dual-write and archival persistence for the calendar sync engine.
 *
 * Owns `archiveProviderItem` (shared with the outbound write outbox) and
 * `upsertProviderItem` (dual-writing `calendar_event` and `calendar_item` while
 * clearing prior local write conflicts on inbound provider updates).
 */
import { calendarEvent, calendarItem, type Database } from '@docket/db';
import type { CalendarProvider } from '@docket/planning/calendar-contract';
import { and, eq } from 'drizzle-orm';

import type { ProviderItemSnapshot } from './contracts';

/** Input to {@link upsertProviderItem}. */
export interface UpsertProviderItemInput {
  readonly userId: string;
  readonly connectionId: string;
  readonly layerId: string;
  readonly externalCalendarId: string;
  readonly provider: CalendarProvider;
  readonly snapshot: ProviderItemSnapshot;
  readonly now: Date;
}

/** Persistence outcome of one {@link upsertProviderItem} call. */
export type UpsertProviderItemOutcome = 'created' | 'updated' | 'archived' | 'skipped';

/**
 * Archive both the legacy `calendar_event` row and the layered `calendar_item` row
 * (they share an id) for one provider item — used both by an inbound cancelled/tombstone
 * pull and by the write outbox's applied delete.
 *
 * Never touches `title` so cancelled/tombstone payloads with an empty title do not
 * overwrite a known title on archive.
 */
export async function archiveProviderItem(db: Database, itemId: string, now: Date): Promise<void> {
  await db
    .update(calendarEvent)
    .set({ archivedAt: now, status: 'cancelled' })
    .where(eq(calendarEvent.id, itemId));
  await db
    .update(calendarItem)
    .set({ archivedAt: now, status: 'cancelled' })
    .where(eq(calendarItem.id, itemId));
}

/** Upsert the legacy `calendar_event` row and return the shared id and outcome. */
async function upsertLegacyCalendarEvent(
  db: Database,
  input: UpsertProviderItemInput,
  existingId: string | undefined,
  title: string,
): Promise<{ itemId: string; outcome: 'created' | 'updated' }> {
  const { snapshot } = input;
  const eventValues = {
    status: snapshot.status,
    title,
    description: snapshot.description,
    location: snapshot.location,
    htmlLink: snapshot.htmlLink,
    startsAt: snapshot.startsAt,
    endsAt: snapshot.endsAt,
    allDayStartDate: snapshot.allDayStartDate,
    allDayEndDate: snapshot.allDayEndDate,
    organizer: snapshot.organizer,
    attendees: snapshot.attendees,
    updatedExternalAt: snapshot.updatedExternalAt,
    etag: snapshot.externalEtag,
    recurringEventId: snapshot.recurringEventId,
    archivedAt: null,
  };

  if (existingId) {
    await db.update(calendarEvent).set(eventValues).where(eq(calendarEvent.id, existingId));
    return { itemId: existingId, outcome: 'updated' };
  }

  const inserted = await db
    .insert(calendarEvent)
    .values({
      userId: input.userId,
      connectionId: input.connectionId,
      calendarId: input.layerId,
      externalCalendarId: input.externalCalendarId,
      externalEventId: snapshot.externalEventId,
      ...eventValues,
    })
    .returning({ id: calendarEvent.id });
  const row = inserted[0];
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!row) throw new Error('calendar event insert returned no row');
  return { itemId: row.id, outcome: 'created' };
}

/** Upsert the layered `calendar_item` row reusing the `calendar_event` id. */
async function upsertLayeredCalendarItem(
  db: Database,
  input: UpsertProviderItemInput,
  itemId: string,
  title: string,
): Promise<void> {
  const { snapshot } = input;
  const itemValues = {
    layerId: input.layerId,
    connectionId: input.connectionId,
    kind: 'provider_event',
    provider: input.provider,
    externalCalendarId: input.externalCalendarId,
    externalEventId: snapshot.externalEventId,
    eventIdentityNamespace: snapshot.eventIdentity.namespace,
    eventIdentityValue: snapshot.eventIdentity.value,
    occurrenceIdentity: snapshot.occurrenceIdentity,
    recurringEventId: snapshot.recurringEventId,
    recurrenceInstanceKey: snapshot.occurrenceIdentity,
    status: snapshot.status,
    title,
    description: snapshot.description,
    location: snapshot.location,
    htmlLink: snapshot.htmlLink,
    startsAt: snapshot.startsAt,
    endsAt: snapshot.endsAt,
    allDayStartDate: snapshot.allDayStartDate,
    allDayEndDate: snapshot.allDayEndDate,
    timezone: snapshot.timezone ?? null,
    endTimezone: snapshot.endTimezone ?? null,
    organizer: snapshot.organizer,
    attendees: snapshot.attendees,
    providerRaw: snapshot.raw,
    permissions: snapshot.permissions,
    updatedExternalAt: snapshot.updatedExternalAt,
    externalEtag: snapshot.externalEtag,
    syncState: 'clean',
    // The provider wins on inbound sync: any prior unresolved write conflict on this item
    // is superseded by the fresh provider snapshot.
    conflict: null,
    archivedAt: null,
  };

  const existingItem = await db
    .select({ id: calendarItem.id })
    .from(calendarItem)
    .where(eq(calendarItem.id, itemId))
    .limit(1);
  if (existingItem[0]) {
    await db.update(calendarItem).set(itemValues).where(eq(calendarItem.id, itemId));
  } else {
    await db.insert(calendarItem).values({ id: itemId, userId: input.userId, ...itemValues });
  }
}

/**
 * Dual-write one synced provider item: `calendar_event` (legacy) then `calendar_item`
 * (reusing the event row's id). A cancelled snapshot archives both rows via
 * {@link archiveProviderItem}; a non-cancelled upsert resets `conflict` to `null` and
 * `syncState` to `'clean'`.
 */
export async function upsertProviderItem(
  db: Database,
  input: UpsertProviderItemInput,
): Promise<UpsertProviderItemOutcome> {
  const { snapshot } = input;
  const existing = await db
    .select({ id: calendarEvent.id })
    .from(calendarEvent)
    .where(
      and(
        eq(calendarEvent.calendarId, input.layerId),
        eq(calendarEvent.externalEventId, snapshot.externalEventId),
      ),
    )
    .limit(1);

  if (snapshot.cancelled) {
    if (!existing[0]) return 'skipped';
    await archiveProviderItem(db, existing[0].id, input.now);
    return 'archived';
  }

  // Documented fallback (repo lint permits a documented `||`/`??` default): an adapter may
  // report an empty title for a real (non-cancelled) event; the legacy sync always showed
  // a placeholder rather than a blank row.
  const title = snapshot.title.length > 0 ? snapshot.title : '(no title)';
  const { itemId, outcome } = await upsertLegacyCalendarEvent(db, input, existing[0]?.id, title);
  await upsertLayeredCalendarItem(db, input, itemId, title);
  return outcome;
}
