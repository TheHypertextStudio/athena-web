/** `GET /tasks?omit=description`: a list that leaves the long text in the database. */
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import type tasksRouter from '../../src/routes/tasks';
import { appWithActor, getDb, seedTaskAccessOrg } from '../support/routes-harness';

let schema!: typeof DbModule;
let tasks!: typeof tasksRouter;

beforeAll(async () => {
  schema = await getDb();
  tasks = (await import('../../src/routes/tasks')).default;
});

interface TaskPageItem {
  readonly id: string;
  readonly description: string | null;
}

interface TaskPage {
  readonly items: readonly TaskPageItem[];
  readonly nextCursor: string | null;
}

describe('leaving descriptions out of the task list', () => {
  it('changes nothing but the descriptions, and only when asked', async () => {
    const { orgId, teamId, humanActorId } = await seedTaskAccessOrg(schema.db, schema);
    const app = appWithActor(tasks, orgId, ['contribute'], humanActorId);
    for (const title of ['first', 'second']) {
      const created = await app.request('/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, teamId, description: `${title} text` }),
      });
      expect(created.status).toBe(201);
    }
    const read = async (query: string): Promise<TaskPage> =>
      (await (await app.request(`/?${query}`)).json()) as TaskPage;

    const complete = await read('limit=10');
    expect(complete.items.map((item) => item.description).sort()).toEqual([
      'first text',
      'second text',
    ]);

    const page = await read('limit=1&omit=description');
    const rest = await read(`limit=1&omit=description&cursor=${page.nextCursor ?? ''}`);
    expect([...page.items, ...rest.items]).toEqual(
      complete.items.map((item) => ({ ...item, description: null })),
    );
  });

  it('refuses a field it cannot leave out', async () => {
    const { orgId, humanActorId } = await seedTaskAccessOrg(schema.db, schema);
    const app = appWithActor(tasks, orgId, ['view'], humanActorId);

    expect((await app.request('/?omit=title')).status).toBe(422);
  });
});
