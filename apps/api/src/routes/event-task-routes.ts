/** What each kind of calendar event gets, for the person signed in. */
import {
  EventTaskCategory,
  EventTaskSettingPatch,
  EventTaskSettingsOut,
} from '@docket/planning/event-tasks';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam } from '../lib/validate';
import { eventTaskOwner } from '../services/event-tasks/owner';
import {
  ensureEventTaskTemplates,
  loadEventTaskSettings,
  setEventTaskMode,
} from '../services/event-tasks/templates';
import { requireUserId } from './calendar-shared';

const categoryParam = z.object({ category: EventTaskCategory });

/** Every setting, creating the starting templates so each kind has tasks to edit. */
async function settingsOut(userId: string): Promise<EventTaskSettingsOut> {
  const owner = await eventTaskOwner(userId);
  const items = owner ? await ensureEventTaskTemplates(owner) : await loadEventTaskSettings(userId);
  return { organizationId: owner?.organizationId ?? null, items };
}

/** Event task settings, mounted on the me-calendar router at `/`. */
export const eventTaskRoutes = new Hono<AppEnv>()
  .get(
    '/event-tasks',
    apiDoc({
      tag: 'Me',
      summary: 'List what each kind of calendar event gets',
      response: EventTaskSettingsOut,
      description:
        'List the six kinds of calendar event Docket recognizes, what each one gets, and the work template that defines its tasks. The templates are created in the personal workspace the first time this is read, and editing one changes the tasks later events get.',
    }),
    async (c) => ok(c, EventTaskSettingsOut, await settingsOut(requireUserId(c))),
  )
  .patch(
    '/event-tasks/:category',
    apiDoc({
      tag: 'Me',
      summary: 'Change what one kind of calendar event gets',
      response: EventTaskSettingsOut,
      description:
        'Choose whether events of one kind get no tasks, the tasks their template defines, or those tasks plus further ones Athena proposes in Needs you. The change applies to events that do not have tasks yet. Existing tasks stay as they are.',
    }),
    zParam(categoryParam),
    zJson(EventTaskSettingPatch),
    async (c) => {
      const userId = requireUserId(c);
      await setEventTaskMode(userId, c.req.valid('param').category, c.req.valid('json').mode);
      return ok(c, EventTaskSettingsOut, await settingsOut(userId));
    },
  );
