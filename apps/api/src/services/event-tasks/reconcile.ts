/**
 * `@docket/api` — keep a person's event tasks in step with their calendar.
 *
 * @remarks
 * This runs after calendar sync and compares the calendar with what was already made, rather than
 * reacting to each changed event. A repeated sync therefore changes nothing, a missed one is
 * corrected by the next, and an event gets its tasks on the day it comes within the horizon even
 * when nothing about it changed.
 */
import {
  calendarConnection,
  calendarItem,
  calendarLayer,
  db,
  eventTaskGeneration,
  user,
} from '@docket/db';
import {
  classifyEvent,
  EVENT_TASK_HORIZON_DAYS,
  type EventTaskCategory,
} from '@docket/planning/event-tasks';
import { addDays } from '@docket/planning/zoned-time';
import { and, asc, eq, gte, inArray, isNull, lte, ne, or } from 'drizzle-orm';

import { ruleProvenance, runWithProvenance } from '../../lib/provenance/context';
import { calendarOccurrenceDate } from '../../lib/recurrence/calendar-binding';
import {
  generateEventTasks,
  moveEventTasks,
  restoreEventTasks,
  retireEventTasks,
  type GenerationRow,
} from './generate';
import { eventTaskOwner } from './owner';
import { suggestEventTasks } from './suggest';
import {
  ensureEventTaskTemplates,
  loadEventTaskSettings,
  type EventTaskSetting,
} from './templates';

const DAY_MS = 24 * 60 * 60 * 1000;

type ItemRow = typeof calendarItem.$inferSelect;
type LayerRow = typeof calendarLayer.$inferSelect;

/** One event on a calendar the person shows, with its identity and day worked out. */
interface LiveEvent {
  readonly key: string;
  readonly date: string;
  readonly item: ItemRow;
  readonly calendarTitle: string;
}

/** What one pass changed. */
export interface EventTaskTally {
  readonly generated: number;
  readonly moved: number;
  readonly retired: number;
  readonly restored: number;
}

const NOTHING: EventTaskTally = { generated: 0, moved: 0, retired: 0, restored: 0 };

/** Name the occurrence rather than the row, so one event on two calendars counts once. */
function eventKey(item: ItemRow): string {
  return item.eventIdentityNamespace && item.eventIdentityValue
    ? [item.eventIdentityNamespace, item.eventIdentityValue, item.occurrenceIdentity ?? ''].join(
        '\n',
      )
    : `item\n${item.id}`;
}

function liveEvent(item: ItemRow, layer: LayerRow): LiveEvent | null {
  if (item.startsAt === null && item.allDayStartDate === null) return null;
  return {
    key: eventKey(item),
    date: calendarOccurrenceDate(item, layer.timezone ?? 'UTC'),
    item,
    calendarTitle: layer.title,
  };
}

/** Rows for events that are still happening on a calendar that is still connected. */
function happening(userId: string) {
  return and(
    eq(calendarItem.userId, userId),
    eq(calendarItem.kind, 'provider_event'),
    ne(calendarItem.status, 'cancelled'),
    isNull(calendarItem.archivedAt),
    isNull(calendarLayer.removedAt),
  );
}

/** Upcoming events on the calendars the person shows, one per occurrence, soonest first. */
async function upcomingEvents(userId: string, now: Date): Promise<LiveEvent[]> {
  const today = now.toISOString().slice(0, 10);
  const rows = await db
    .select({ item: calendarItem, layer: calendarLayer })
    .from(calendarItem)
    .innerJoin(calendarLayer, eq(calendarLayer.id, calendarItem.layerId))
    .where(
      and(
        happening(userId),
        eq(calendarLayer.selected, true),
        or(
          and(
            gte(calendarItem.startsAt, now),
            lte(calendarItem.startsAt, new Date(now.getTime() + EVENT_TASK_HORIZON_DAYS * DAY_MS)),
          ),
          and(
            gte(calendarItem.allDayStartDate, today),
            lte(calendarItem.allDayStartDate, addDays(today, EVENT_TASK_HORIZON_DAYS)),
          ),
        ),
      ),
    )
    .orderBy(asc(calendarItem.startsAt), asc(calendarItem.id));
  const byKey = new Map<string, LiveEvent>();
  for (const { item, layer } of rows) {
    const event = liveEvent(item, layer);
    if (event && !byKey.has(event.key)) byKey.set(event.key, event);
  }
  return [...byKey.values()];
}

/** The events behind existing tasks that are still happening, wherever they moved to. */
async function eventsBehind(
  userId: string,
  generations: readonly GenerationRow[],
): Promise<Map<string, LiveEvent>> {
  const values = generations.flatMap(({ eventKey: key }) => key.split('\n')[1] ?? []);
  if (values.length === 0) return new Map();
  const rows = await db
    .select({ item: calendarItem, layer: calendarLayer })
    .from(calendarItem)
    .innerJoin(calendarLayer, eq(calendarLayer.id, calendarItem.layerId))
    .where(
      and(
        happening(userId),
        or(inArray(calendarItem.eventIdentityValue, values), inArray(calendarItem.id, values)),
      ),
    );
  return new Map(
    rows.flatMap(({ item, layer }) => {
      const event = liveEvent(item, layer);
      return event ? [[event.key, event] as const] : [];
    }),
  );
}

async function ownEmails(userId: string): Promise<string[]> {
  const [accounts, users] = await Promise.all([
    db
      .select({ email: calendarConnection.accountEmail })
      .from(calendarConnection)
      .where(eq(calendarConnection.userId, userId)),
    db.select({ email: user.email }).from(user).where(eq(user.id, userId)),
  ]);
  return [...accounts, ...users].flatMap(({ email }) => (email ? [email] : []));
}

/** Follow one event that already has tasks: gone, back, or on another day. */
async function followEvent(
  generation: GenerationRow,
  event: LiveEvent | undefined,
  now: Date,
): Promise<Partial<EventTaskTally>> {
  if (!event) {
    if (generation.retiredAt) return {};
    await retireEventTasks(generation, now);
    return { retired: 1 };
  }
  const restored = generation.retiredAt ? 1 : 0;
  const current = restored ? await restoreEventTasks(generation) : generation;
  if (current.eventDate === event.date) return { restored };
  await moveEventTasks(current, event.date);
  return { restored, moved: 1 };
}

/** The new events that should get tasks, with the category each one falls in. */
async function eventsToGenerate(
  userId: string,
  events: readonly LiveEvent[],
  settings: readonly EventTaskSetting[],
): Promise<readonly { event: LiveEvent; category: EventTaskCategory }[]> {
  if (events.length === 0) return [];
  const on = new Set(settings.filter((row) => row.mode !== 'off').map((row) => row.category));
  const emails = await ownEmails(userId);
  return events.flatMap((event) => {
    const { title, description, allDayStartDate, attendees } = event.item;
    const found = classifyEvent({
      title,
      description,
      calendarTitle: event.calendarTitle,
      allDay: allDayStartDate !== null,
      attendees,
      ownEmails: emails,
    });
    return found && on.has(found.category) ? [{ event, category: found.category }] : [];
  });
}

async function generateNew(
  userId: string,
  events: readonly LiveEvent[],
): Promise<readonly GenerationRow[]> {
  const wanted = await eventsToGenerate(userId, events, await loadEventTaskSettings(userId));
  const owner = wanted.length > 0 ? await eventTaskOwner(userId) : null;
  if (!owner) return [];
  const settings = await ensureEventTaskTemplates(owner, [
    ...new Set(wanted.map(({ category }) => category)),
  ]);
  const made: GenerationRow[] = [];
  for (const { event, category } of wanted) {
    const setting = settings.find((row) => row.category === category);
    if (!setting?.templateId) continue;
    const generation = await generateEventTasks(owner, {
      eventKey: event.key,
      calendarItemId: event.item.id,
      title: event.item.title,
      date: event.date,
      startsAt: event.item.startsAt,
      endsAt: event.item.endsAt,
      category,
      templateId: setting.templateId,
    });
    if (!generation) continue;
    made.push(generation);
    if (setting.mode === 'tasks_and_suggestions') {
      const { title, description, location } = event.item;
      await suggestEventTasks(owner, generation, {
        title,
        description,
        location,
        date: event.date,
      });
    }
  }
  return made;
}

async function reconcile(userId: string, now: Date): Promise<EventTaskTally> {
  const yesterday = addDays(now.toISOString().slice(0, 10), -1);
  // An event that has already happened keeps its tasks as they are. A day of slack covers
  // timezones behind UTC.
  const generations = await db
    .select()
    .from(eventTaskGeneration)
    .where(
      and(eq(eventTaskGeneration.userId, userId), gte(eventTaskGeneration.eventDate, yesterday)),
    );
  const [upcoming, behind] = await Promise.all([
    upcomingEvents(userId, now),
    eventsBehind(userId, generations),
  ]);
  const tally = { ...NOTHING };
  for (const generation of generations) {
    const change = await followEvent(generation, behind.get(generation.eventKey), now);
    tally.retired += change.retired ?? 0;
    tally.restored += change.restored ?? 0;
    tally.moved += change.moved ?? 0;
  }
  const known = new Set(generations.map((row) => row.eventKey));
  const made = await generateNew(
    userId,
    upcoming.filter((event) => !known.has(event.key)),
  );
  return { ...tally, generated: made.length };
}

/** Bring one person's event tasks up to date with their calendar. */
export async function reconcileEventTasks(userId: string, now: Date): Promise<EventTaskTally> {
  return runWithProvenance(ruleProvenance('calendar_link'), () => reconcile(userId, now));
}

/**
 * Update event tasks after a calendar sync, reporting a failure instead of throwing it.
 *
 * @returns what went wrong, or an empty list. The calendar itself has already synced.
 */
export async function refreshEventTasks(userId: string, now: Date): Promise<readonly string[]> {
  try {
    await reconcileEventTasks(userId, now);
    return [];
  } catch (error) {
    console.error('[event-tasks] reconcile failed', { userId, error });
    return [`Event tasks: ${error instanceof Error ? error.message : 'could not be updated'}`];
  }
}
