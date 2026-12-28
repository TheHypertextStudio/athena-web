/**
 * `@docket/api` — Task Activity change values name the entity they point at.
 *
 * @remarks
 * Display strings are resolved when a change is written so history never rewrites itself. Beside
 * them, a reference value records the entity it named (`fromRef` / `toRef`), so clients can open
 * the person, project, program, milestone, cycle or task a change set. Scalars never carry one.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import {
  appWithActor,
  getDb,
  one,
  seedTaskAccessOrg as seedBaseOrg,
} from '../support/routes-harness';
import type * as TaskAuditModule from '../../src/lib/task-audit';
import type tasksRouter from '../../src/routes/tasks';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let tasks!: typeof tasksRouter;
let taskAudit!: typeof TaskAuditModule;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  tasks = (await import('../../src/routes/tasks')).default;
  taskAudit = await import('../../src/lib/task-audit');
});

/** A valid ULID-shaped id that no seeded row uses. */
const MISSING_ULID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

/** The change part of one Activity entry, as the endpoint returns it. */
interface ChangeRefOut {
  readonly kind: string;
  readonly id: string;
}

interface ChangeOut {
  readonly field: string;
  readonly toRef?: ChangeRefOut | null;
  readonly fromRef?: ChangeRefOut | null;
}

describe('Task Activity value references', () => {
  it('records the entity a resolved reference names, and none for scalars', async () => {
    const { orgId, humanActorId } = await seedBaseOrg(db, schema);
    const changes = await taskAudit.resolveTaskChangeLabels(orgId, [
      { field: 'assigneeId', label: 'Owner', fromRaw: null, toRaw: humanActorId },
      { field: 'title', label: 'Title', fromRaw: 'Old', toRaw: 'New' },
    ]);
    expect(changes[0]?.toRef).toEqual({ kind: 'actor', id: humanActorId });
    expect(changes[0]).not.toHaveProperty('fromRef');
    expect(changes[1]).not.toHaveProperty('toRef');
  });

  it('records no reference for an id that no longer resolves', async () => {
    const { orgId } = await seedBaseOrg(db, schema);
    const changes = await taskAudit.resolveTaskChangeLabels(orgId, [
      { field: 'projectId', label: 'Project', fromRaw: null, toRaw: MISSING_ULID },
    ]);
    expect(changes[0]).not.toHaveProperty('toRef');
  });

  it('reads the references back from the Activity endpoint', async () => {
    const { orgId, teamId, humanActorId } = await seedBaseOrg(db, schema);
    const app = appWithActor(tasks, orgId, ['contribute', 'assign'], humanActorId);
    await db
      .update(schema.grant)
      .set({ capabilities: ['contribute', 'assign'] })
      .where(eq(schema.grant.subjectId, humanActorId));
    const created = await app.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'T', teamId }),
    });
    const { id } = (await created.json()) as { id: string };
    const patched = await app.request(`/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ assigneeId: humanActorId }),
    });
    expect(patched.status).toBe(200);

    const res = await app.request(`/${id}/activity`, { method: 'GET' });
    const { items } = (await res.json()) as { items: { change: ChangeOut | null }[] };
    const owner = one(items.filter((entry) => entry.change?.field === 'assigneeId'));
    expect(owner.change?.toRef).toEqual({ kind: 'actor', id: humanActorId });
  });
});
