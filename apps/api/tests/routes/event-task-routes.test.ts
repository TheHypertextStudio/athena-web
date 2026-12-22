/** The Calendar settings for event tasks: what each kind gets, and the template behind it. */
import type { EventTaskSettingsOut } from '@docket/planning/event-tasks';
import { beforeAll, describe, expect, it } from 'vitest';

import type { eventTaskRoutes } from '../../src/routes/event-task-routes';
import { dueTasks, providerEvent, seedOwner } from '../support/event-task-fixtures';
import { appWithSession, fakeSession, getDb, seedUserWithHub } from '../support/routes-harness';

let routes: typeof eventTaskRoutes;

beforeAll(async () => {
  routes = (await import('../../src/routes/event-task-routes')).eventTaskRoutes;
});

async function read(userId: string): Promise<EventTaskSettingsOut> {
  const res = await appWithSession(routes, fakeSession(userId)).request('/event-tasks');
  expect(res.status).toBe(200);
  return (await res.json()) as EventTaskSettingsOut;
}

function choose(userId: string, category: string, mode: string) {
  return appWithSession(routes, fakeSession(userId)).request(`/event-tasks/${category}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
}

describe('/me/calendar/event-tasks', () => {
  it('starts with internal meetings off, everything else on, and a template for each', async () => {
    const owner = await seedOwner('SettingsReader');
    const settings = await read(owner.userId);
    expect(settings.organizationId).toBe(owner.orgId);
    expect(settings.items.map((item) => [item.category, item.mode])).toEqual([
      ['meeting', 'off'],
      ['external_meeting', 'tasks'],
      ['social_event', 'tasks'],
      ['travel', 'tasks'],
      ['deadline', 'tasks'],
      ['appointment', 'tasks'],
    ]);
    expect(settings.items.every((item) => item.templateId !== null)).toBe(true);
    expect(await read(owner.userId)).toEqual(settings);
  });

  it('turns a kind off for later events and keeps its template', async () => {
    const owner = await seedOwner('SettingsChanger');
    const before = await read(owner.userId);
    const res = await choose(owner.userId, 'social_event', 'off');
    expect(res.status).toBe(200);
    const after = (await res.json()) as EventTaskSettingsOut;
    expect(after.items).toEqual(
      before.items.map((item) =>
        item.category === 'social_event' ? { ...item, mode: 'off' } : item,
      ),
    );
    await owner.sync([providerEvent()]);
    expect(await dueTasks(owner)).toEqual([]);
  });

  it('refuses a kind or a choice that does not exist', async () => {
    const owner = await seedOwner('SettingsRefuser');
    expect((await choose(owner.userId, 'party', 'tasks')).status).toBe(422);
    expect((await choose(owner.userId, 'travel', 'always')).status).toBe(422);
  });

  it('has no templates to offer someone without a personal workspace', async () => {
    const schema = await getDb();
    const settings = await read(await seedUserWithHub(schema.db, schema, 'SettingsHomeless'));
    expect(settings.organizationId).toBeNull();
    expect(settings.items.every((item) => item.templateId === null)).toBe(true);
  });
});
