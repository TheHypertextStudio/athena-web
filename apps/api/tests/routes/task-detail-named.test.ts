/**
 * `@docket/api` — the Task detail aggregate names the entities its page shows.
 *
 * @remarks
 * A Task page shows its people, project, program, milestone, cycle and parent beside the body.
 * The aggregate names them in `references.named`, so a client paints them from one request
 * instead of fetching each entity or the whole organization roster.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import { appWithActor, getDb, one, seedTaskAccessOrg } from '../support/routes-harness';
import type tasksRouter from '../../src/routes/tasks';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let tasks!: typeof tasksRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  tasks = (await import('../../src/routes/tasks')).default;
});

describe('Task detail aggregate named references', () => {
  it('names the owner and project, and nothing the Task does not refer to', async () => {
    const { orgId, teamId, humanActorId, statusId } = await seedTaskAccessOrg(db, schema);
    await db
      .update(schema.grant)
      .set({ capabilities: ['contribute', 'assign'] })
      .where(eq(schema.grant.subjectId, humanActorId));
    const writer = appWithActor(tasks, orgId, ['contribute', 'assign'], humanActorId);
    const grace = one(
      await db
        .insert(schema.actor)
        .values({ organizationId: orgId, kind: 'human', displayName: 'Grace' })
        .returning({ id: schema.actor.id }),
    );
    const site = one(
      await db
        .insert(schema.project)
        .values({
          organizationId: orgId,
          name: 'Website redesign',
          status: 'planned',
          statusId: statusId('project', 'planned'),
        })
        .returning({ id: schema.project.id }),
    );
    const created = await writer.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'T', teamId, assigneeId: grace.id, projectId: site.id }),
    });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };

    const response = await writer.request(`/${id}/aggregate-detail`);
    expect(response.status).toBe(200);
    const { references } = (await response.json()) as {
      references: { named: { kind: string; id: string; name: string }[] };
    };
    expect(references.named).toEqual([
      { kind: 'actor', id: grace.id, name: 'Grace' },
      { kind: 'project', id: site.id, name: 'Website redesign' },
    ]);
  });
});
