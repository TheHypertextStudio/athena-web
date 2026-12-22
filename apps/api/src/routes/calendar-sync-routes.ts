/** Sync the caller's calendars on request, then bring the tasks made from their events up to date. */
import { db } from '@docket/db';
import { CalendarSyncResultOut } from '@docket/planning/calendar-contract';
import { Hono } from 'hono';

import { countCalendarWriteState, drainDueCalendarItemWrites } from '../calendar/calendar-outbox';
import type { AppEnv } from '../context';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { refreshEventTasks } from '../services/event-tasks/reconcile';
import { requireUserId } from './calendar-shared';
import { syncCalendarConnections } from './calendar-sync-engine';
import { createDefaultCalendarSyncModules } from './calendar-sync-modules';

/** The on-demand calendar sync, mounted on the me-calendar router at `/`. */
export const calendarSyncRoutes = new Hono<AppEnv>().post(
  '/sync',
  apiDoc({
    tag: 'Me',
    summary: 'Sync Google Calendar',
    response: CalendarSyncResultOut,
    description:
      'Synchronize every linked calendar account, currently Google, and retry provider changes whose backoff period has elapsed. The response reports the completed account work and any failures.',
  }),
  async (c) => {
    const userId = requireUserId(c);
    const syncModules = createDefaultCalendarSyncModules();
    const pullResult = await syncCalendarConnections(db, { userId, adapters: syncModules });
    const now = new Date();
    const eventTaskErrors = await refreshEventTasks(userId, now);
    const drainResult = await drainDueCalendarItemWrites(db, { userId, now, syncModules });
    const { writesPending, conflicts } = await countCalendarWriteState(db, userId);
    return ok(c, CalendarSyncResultOut, {
      ...pullResult,
      errors: [...pullResult.errors, ...eventTaskErrors],
      writesApplied: drainResult.applied,
      writesPending,
      conflicts,
    });
  },
);
