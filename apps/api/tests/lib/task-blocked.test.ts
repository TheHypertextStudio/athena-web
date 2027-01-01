/**
 * `@docket/api` — tests for the shared "is this Task blocked" rule.
 *
 * @remarks
 * Every surface reads this rule, so the cases here cover what a person would expect to see: a
 * closed blocker stops mattering, a subtask waits with its parent, and no arrangement of parents
 * and blockers leaves work that can never start.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { eq, sql } from 'drizzle-orm';

import type * as Rule from '../../src/lib/task-blocked';
import { getDb, one, seedBaseOrg } from '../support/routes-harness';

type TaskPatch = Partial<typeof DbModule.task.$inferInsert>;

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let rule!: typeof Rule;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  rule = await import('../../src/lib/task-blocked');
});

/** A small workspace whose Tasks are named, so each case reads as the situation it describes. */
async function workspace() {
  const { orgId, teamId, statusId } = await seedBaseOrg(db, schema);
  const names = new Map<string, string>();
  const add = async (title: string, patch: TaskPatch = {}) => {
    const row = one(
      await db
        .insert(schema.task)
        .values({
          organizationId: orgId,
          title,
          teamId,
          state: 'todo',
          statusId: statusId('task', 'todo'),
          ...patch,
        })
        .returning({ id: schema.task.id }),
    );
    names.set(row.id, title);
    return row.id;
  };
  type Id = Awaited<ReturnType<typeof add>>;
  const blocks = async (blockingTaskId: Id, blockedTaskId: Id) => {
    await db
      .insert(schema.taskDependency)
      .values({ organizationId: orgId, blockingTaskId, blockedTaskId });
  };
  const blocked = async () => {
    const ids = await rule.loadBlockedTaskIds(db, [orgId], [...names.keys()]);
    return [...ids].map((id) => names.get(id)).sort();
  };
  const blocking = async () => {
    const rows = await db
      .select({ title: schema.task.title })
      .from(schema.task)
      .where(
        sql`${eq(schema.task.organizationId, orgId)} and ${rule.taskIsBlockingSql(sql`${schema.task.id}`)}`,
      );
    return rows.map((row) => row.title).sort();
  };
  const close = async (id: Id, column: 'completedAt' | 'canceledAt' | 'archivedAt') => {
    await db
      .update(schema.task)
      .set({ [column]: new Date() })
      .where(eq(schema.task.id, id));
  };
  return { orgId, add, blocks, blocked, blocking, close };
}

describe('blockedTaskIdsSql', () => {
  it('blocks an open task that waits on another open task', async () => {
    const w = await workspace();
    const venue = await w.add('Book venue');
    const invite = await w.add('Send invitations');
    await w.blocks(venue, invite);
    expect(await w.blocked()).toEqual(['Send invitations']);
    expect(await w.blocking()).toEqual(['Book venue']);
  });

  it.each(['completedAt', 'canceledAt', 'archivedAt'] as const)(
    'frees the waiting task once its blocker has %s set',
    async (column) => {
      const w = await workspace();
      const venue = await w.add('Book venue');
      const invite = await w.add('Send invitations');
      await w.blocks(venue, invite);
      await w.close(venue, column);
      expect(await w.blocked()).toEqual([]);
      expect(await w.blocking()).toEqual([]);
    },
  );

  it('does not call a finished task blocked or blocking', async () => {
    const w = await workspace();
    const venue = await w.add('Book venue');
    const invite = await w.add('Send invitations');
    await w.blocks(venue, invite);
    await w.close(invite, 'completedAt');
    expect(await w.blocked()).toEqual([]);
    expect(await w.blocking()).toEqual([]);
  });

  it('blocks the subtasks of a blocked task at every depth', async () => {
    const w = await workspace();
    const venue = await w.add('Book venue');
    const invite = await w.add('Send invitations');
    const design = await w.add('Design card', { parentTaskId: invite });
    await w.add('Pick paper', { parentTaskId: design });
    await w.add('Order cake');
    await w.blocks(venue, invite);
    expect(await w.blocked()).toEqual(['Design card', 'Pick paper', 'Send invitations']);
  });

  it('stops passing a blocker down from a parent that is already closed', async () => {
    const w = await workspace();
    const venue = await w.add('Book venue');
    const invite = await w.add('Send invitations');
    await w.add('Design card', { parentTaskId: invite });
    await w.blocks(venue, invite);
    await w.close(invite, 'completedAt');
    expect(await w.blocked()).toEqual([]);
  });

  it('keeps subtasks free when their parent waits on one of them', async () => {
    const w = await workspace();
    const invite = await w.add('Send invitations');
    const design = await w.add('Design card', { parentTaskId: invite });
    await w.add('Write addresses', { parentTaskId: invite });
    await w.blocks(design, invite);
    expect(await w.blocked()).toEqual(['Send invitations']);
  });

  it('keeps work startable when the blocker of a parent waits on work inside that parent', async () => {
    const w = await workspace();
    const invite = await w.add('Send invitations');
    const count = await w.add('Count guests', { parentTaskId: invite });
    const venue = await w.add('Book venue');
    await w.blocks(venue, invite);
    await w.blocks(count, venue);
    expect(await w.blocked()).toEqual(['Book venue', 'Send invitations']);
  });

  it('keeps work startable when two parents each wait on a subtask of the other', async () => {
    const w = await workspace();
    const food = await w.add('Food');
    const menu = await w.add('Choose menu', { parentTaskId: food });
    const room = await w.add('Room');
    const seats = await w.add('Plan seats', { parentTaskId: room });
    await w.blocks(seats, food);
    await w.blocks(menu, room);
    expect(await w.blocked()).toEqual(['Food', 'Room']);
  });

  it('reads only the workspaces it is given', async () => {
    const w = await workspace();
    await w.blocks(await w.add('Book venue'), await w.add('Send invitations'));
    const other = await workspace();
    await other.blocks(await other.add('Order cake'), await other.add('Pick it up'));
    const titles = await db
      .select({ title: schema.task.title })
      .from(schema.task)
      .where(sql`${schema.task.id} in ${rule.blockedTaskIdsSql([other.orgId])}`);
    expect(titles).toEqual([{ title: 'Pick it up' }]);
  });

  it('returns nothing for an empty list', async () => {
    expect(await rule.loadBlockedTaskIds(db, [], [])).toEqual(new Set());
  });
});
