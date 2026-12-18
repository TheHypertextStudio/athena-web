/**
 * `@docket/api` — undecided Athena proposals leave Needs you as history, never silently.
 */
import { eq, inArray } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import type { retireStaleProposals as RetireStaleProposals } from '../../src/agent/proposal-retirement';
import {
  getDb,
  one,
  seedBaseOrg,
  seedPendingProposal,
  seedTask,
  seedUserWithHub,
} from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let retireStaleProposals!: typeof RetireStaleProposals;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  retireStaleProposals = (await import('../../src/agent/proposal-retirement')).retireStaleProposals;
});

const NOW = new Date('2026-12-18T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
let seq = 0;

/** A fresh owner with a Task to propose on. */
async function seedOwnerTask(title: string): Promise<{ userId: string; taskId: string }> {
  const userId = await seedUserWithHub(db, schema, `Owner${String(++seq)}`);
  const org = await seedBaseOrg(db, schema);
  const task = await seedTask(db, schema, org.statusId, {
    organizationId: org.orgId,
    teamId: org.teamId,
    title,
    state: 'todo',
  });
  return { userId, taskId: task.id };
}

/** An Athena session on `taskId` parked on one proposal made `ago` before {@link NOW}. */
async function proposeAt(
  userId: string,
  taskId: string,
  ago: number,
  summary: string,
): Promise<string> {
  const sessionId = one(
    await db
      .insert(schema.agentSession)
      .values({
        executorKind: 'athena',
        ownerUserId: userId,
        taskId,
        kind: 'job',
        trigger: 'delegation',
        status: 'awaiting_approval',
        createdAt: new Date(NOW.getTime() - ago),
      })
      .returning({ id: schema.agentSession.id }),
  ).id;
  await seedPendingProposal(db, schema, {
    sessionId,
    group: `g${String(++seq)}`,
    summary,
    at: new Date(NOW.getTime() - ago),
  });
  return sessionId;
}

async function actionsOf(sessionIds: readonly string[]) {
  return db
    .select()
    .from(schema.sessionActivity)
    .where(inArray(schema.sessionActivity.sessionId, [...sessionIds]));
}

async function sessionOf(id: string) {
  return one(await db.select().from(schema.agentSession).where(eq(schema.agentSession.id, id)));
}

describe('retireStaleProposals', () => {
  it('keeps only the newest run’s proposals on a task and keeps the older ones as history', async () => {
    const { userId, taskId } = await seedOwnerTask('Ship the delegate surface');
    const oldest = await proposeAt(userId, taskId, 3 * HOUR, 'First draft comment');
    const middle = await proposeAt(userId, taskId, 2 * HOUR, 'Second draft comment');
    const newest = await proposeAt(userId, taskId, HOUR, 'Latest comment');

    await retireStaleProposals(NOW);

    const rows = await actionsOf([oldest, middle, newest]);
    const bySession = new Map(rows.map((row) => [row.sessionId, row]));
    expect(bySession.get(newest)?.approvalStatus).toBe('proposed');
    for (const id of [oldest, middle]) {
      const row = bySession.get(id);
      expect(row?.approvalStatus).toBe('superseded');
      expect(row?.body.retired).toEqual({
        reason: 'superseded',
        at: NOW.toISOString(),
        bySessionId: newest,
      });
      // The proposal itself is still readable.
      expect(row?.body.action?.summary).toMatch(/draft comment/);
      expect(await sessionOf(id)).toMatchObject({
        status: 'canceled',
        currentStep: 'A newer Athena run on this task replaced these proposals',
      });
    }
    expect((await sessionOf(newest)).status).toBe('awaiting_approval');
  });

  it('leaves proposals on other tasks and other owners alone', async () => {
    const mine = await seedOwnerTask('Mine');
    const other = await seedOwnerTask('Other');
    const first = await proposeAt(mine.userId, mine.taskId, 2 * HOUR, 'On my task');
    const elsewhere = await proposeAt(mine.userId, other.taskId, HOUR, 'On another task');
    const someoneElse = await proposeAt(other.userId, mine.taskId, HOUR / 2, 'Another owner');

    await retireStaleProposals(NOW);

    const rows = await actionsOf([first, elsewhere, someoneElse]);
    expect(rows.map((row) => row.approvalStatus)).toEqual(['proposed', 'proposed', 'proposed']);
  });

  it('expires a proposal nobody decided within 14 days', async () => {
    const { userId, taskId } = await seedOwnerTask('Old work');
    const other = await seedOwnerTask('Recent work');
    const stale = await proposeAt(userId, taskId, 15 * DAY, 'Two weeks old');
    const recent = await proposeAt(other.userId, other.taskId, 13 * DAY, 'Not yet');

    await retireStaleProposals(NOW);

    const [staleRow] = await actionsOf([stale]);
    const [recentRow] = await actionsOf([recent]);
    expect(staleRow?.approvalStatus).toBe('expired');
    expect(staleRow?.body.retired).toEqual({ reason: 'expired', at: NOW.toISOString() });
    expect(recentRow?.approvalStatus).toBe('proposed');
    expect(await sessionOf(stale)).toMatchObject({
      status: 'canceled',
      currentStep: 'These proposals expired after 14 days without a decision',
    });
  });
});
