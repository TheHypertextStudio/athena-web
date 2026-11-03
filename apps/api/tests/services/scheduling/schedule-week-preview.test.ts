import type * as DbModule from '@docket/db';
import { and, eq } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vitest';

import scheduleWeek from '../../../src/routes/schedule-week';
import { appWithSession, fakeSession, getDb, seedUserWithHub } from '../../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

it('previews a replacement against the same free time the write will use', async () => {
  const userId = await seedUserWithHub(db, schema, 'PlannerReplacementPreview');
  const app = appWithSession(scheduleWeek, fakeSession(userId));
  const preferences = await app.request('/preferences', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      timezone: 'America/Los_Angeles',
      commitments: [
        {
          shape: 'deep_writing',
          title: 'Write the weekly brief',
          organizationId: null,
          taskId: null,
          sessionsPerWeek: 2,
          minutesPerSession: 120,
          location: null,
          attendees: [],
          active: true,
        },
      ],
      backfillShapes: [],
    }),
  });
  expect(preferences.status).toBe(200);

  const request = (dryRun: boolean) =>
    app.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ weekStartDate: '2026-09-07', dryRun }),
    });
  expect((await request(false)).status).toBe(200);

  const schedulerRows = () =>
    db
      .select({ id: schema.calendarItem.id })
      .from(schema.calendarItem)
      .where(
        and(eq(schema.calendarItem.userId, userId), eq(schema.calendarItem.origin, 'scheduler')),
      );
  const before = await schedulerRows();
  expect(before.length).toBeGreaterThan(0);
  const previewResponse = await request(true);
  expect(previewResponse.status).toBe(200);
  const preview = (await previewResponse.json()) as {
    blocks: { title: string; startsAt: string; endsAt: string }[];
  };
  expect(await schedulerRows()).toEqual(before);

  const appliedResponse = await request(false);
  expect(appliedResponse.status).toBe(200);
  const applied = (await appliedResponse.json()) as typeof preview;
  const placement = (blocks: typeof preview.blocks) =>
    blocks.map(({ title, startsAt, endsAt }) => ({ title, startsAt, endsAt }));
  expect(placement(applied.blocks)).toEqual(placement(preview.blocks));
});
