/** Task creation retries recover the original task instead of creating a second one. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as DbModule from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppEnv } from '../../src/context';
import * as receipts from '../../src/lib/idempotency';
import type tasksRouter from '../../src/routes/tasks';
import { appWithAuthenticatedActor, getDb, seedTaskAccessOrg } from '../support/routes-harness';

let schema: typeof DbModule;
let tasks: typeof tasksRouter;
beforeAll(async () => {
  schema = await getDb();
  tasks = (await import('../../src/routes/tasks')).default;
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function fixture() {
  const org = await seedTaskAccessOrg(schema.db, schema);
  const base = `/v1/orgs/${org.orgId}/tasks`;
  const router = new Hono<AppEnv>();
  router.use('*', receipts.idempotency);
  router.route(base, tasks);
  const app = await appWithAuthenticatedActor(
    schema.db,
    schema,
    router,
    org.orgId,
    ['contribute'],
    org.humanActorId,
  );
  const input = { title: 'Call the venue', teamId: org.teamId };
  const request = (key: string | null, data: unknown = input) =>
    app.request(base, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key === null ? {} : { 'Idempotency-Key': key }),
      },
      body: JSON.stringify(data),
    });
  return { org, request };
}

/** Active tasks in the organization. */
async function activeTasks(organizationId: string) {
  return schema.db
    .select()
    .from(schema.task)
    .where(and(eq(schema.task.organizationId, organizationId), isNull(schema.task.archivedAt)));
}

describe('task creation receipts', () => {
  it('replays a lost response with the original task', async () => {
    const f = await fixture();
    const first = await f.request('capture-01');
    expect(first.status).toBe(201);
    const original = (await first.json()) as { id: string; title: string };

    const retry = await f.request('capture-01');
    expect(retry.status).toBe(201);
    expect(retry.headers.get('Idempotency-Replayed')).toBe('true');
    expect(await retry.json()).toMatchObject({ id: original.id, title: 'Call the venue' });
    expect(await activeTasks(f.org.orgId)).toHaveLength(1);
  });

  it('refuses a reused key for a different task', async () => {
    const f = await fixture();
    expect((await f.request('capture-02')).status).toBe(201);
    const changed = await f.request('capture-02', {
      title: 'Something else',
      teamId: f.org.teamId,
    });
    expect(changed.status).toBe(422);
    expect(await activeTasks(f.org.orgId)).toHaveLength(1);
  });

  it('creates separate tasks without a key', async () => {
    const f = await fixture();
    expect((await f.request(null)).status).toBe(201);
    expect((await f.request(null)).status).toBe(201);
    expect(await activeTasks(f.org.orgId)).toHaveLength(2);
  });

  it('rolls back the task when its receipt cannot commit', async () => {
    const f = await fixture();
    vi.spyOn(receipts, 'completeIdempotencyInTransaction').mockRejectedValueOnce(
      new Error('Receipt persistence failed'),
    );
    expect((await f.request('capture-03')).status).toBe(500);
    expect(await activeTasks(f.org.orgId)).toHaveLength(0);
    expect((await f.request('capture-03')).status).toBe(201);
    expect(await activeTasks(f.org.orgId)).toHaveLength(1);
  });

  it('does not replay a task that has since been archived', async () => {
    const f = await fixture();
    const first = (await (await f.request('capture-04')).json()) as { id: string };
    await schema.db
      .update(schema.task)
      .set({ archivedAt: new Date() })
      .where(eq(schema.task.id, first.id));
    const retry = await f.request('capture-04');
    expect(retry.status).toBe(404);
    expect(JSON.stringify(await retry.json())).not.toContain(first.id);
  });
});
