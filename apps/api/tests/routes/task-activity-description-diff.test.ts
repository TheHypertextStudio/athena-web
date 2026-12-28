/**
 * `@docket/api` — verifies task description edits beyond 140 characters stay intact for diffs.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import { appWithActor, getDb, seedTaskAccessOrg as seedBaseOrg } from '../support/routes-harness';
import type tasksRouter from '../../src/routes/tasks';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let tasks!: typeof tasksRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  tasks = (await import('../../src/routes/tasks')).default;
});

interface ActivityEntryChange {
  readonly field: string;
  readonly from: string | null;
  readonly to: string | null;
}

interface ActivityEntry {
  readonly change: ActivityEntryChange | null;
}

describe('task activity description diffs', () => {
  it('preserves description edits beyond 140 characters so Activity diffs remain accurate', async () => {
    const { orgId, teamId, humanActorId } = await seedBaseOrg(db, schema);
    const app = appWithActor(tasks, orgId, ['contribute'], humanActorId);
    const prefix = `${'Shared opening context for the launch brief. '.repeat(5)}\n\n`;
    const original = `${prefix}Ship the beta on Tuesday morning.`;
    const updated = `${prefix}Ship the release candidate on Friday morning.`;

    const createRes = await app.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'T', teamId, description: original }),
    });
    expect(createRes.status).toBe(201);
    const { id } = (await createRes.json()) as { id: string };

    const patchRes = await app.request(`/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ description: updated }),
    });
    expect(patchRes.status).toBe(200);

    const activityRes = await app.request(`/${id}/activity`, { method: 'GET' });
    expect(activityRes.status).toBe(200);
    const { items } = (await activityRes.json()) as { items: ActivityEntry[] };
    const descriptionChange = items.find((entry) => entry.change?.field === 'description');
    expect(descriptionChange?.change?.from).toBe(original);
    expect(descriptionChange?.change?.to).toBe(updated);
  });
});
