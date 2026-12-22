/**
 * `@docket/api` — Hub Needs you questions from agents that had to stop (`kind: blocked`).
 *
 * @remarks
 * An agent that submits `blocked` with a reason has a question for the Task's assignee. The answer
 * puts the Task back in the queue and reaches the next agent with the question.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import type { HubNeedsYouOut } from '../../src/contracts/hub-decisions';
import type hubRouter from '../../src/routes/hub';
import { clientProvenance, runWithProvenance } from '../../src/lib/provenance/context';
import type * as QueueModule from '../../src/services/work-queue';

import {
  appWithSession,
  fakeSession,
  getDb,
  one,
  seedBaseOrg,
  seedTask,
  seedUserWithHub,
} from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let hub!: typeof hubRouter;
let queue!: typeof QueueModule;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  hub = (await import('../../src/routes/hub')).default;
  queue = await import('../../src/services/work-queue');
});

let seq = 0;

type Org = Awaited<ReturnType<typeof seedBaseOrg>>;
type Item = HubNeedsYouOut['items'][number];
type BlockedItem = Extract<Item, { kind: 'blocked' }>;

/** Someone in the workspace. */
interface Person {
  readonly userId: string;
  readonly actorId: string;
}

/** A new user who joins the workspace with `capabilities`. */
async function person(org: Org, capabilities: ('view' | 'contribute')[]): Promise<Person> {
  const userId = await seedUserWithHub(db, schema, `Person${String(++seq)}`);
  const role = one(
    await db
      .insert(schema.role)
      .values({
        organizationId: org.orgId,
        key: `r${String(++seq)}`,
        name: `Role ${String(seq)}`,
        capabilities,
        defaultVisibility: 'public',
      })
      .returning({ id: schema.role.id }),
  );
  const row = one(
    await db
      .insert(schema.actor)
      .values({
        organizationId: org.orgId,
        kind: 'human',
        displayName: 'Dee',
        userId,
        roleId: role.id,
      })
      .returning({ id: schema.actor.id }),
  );
  await db.insert(schema.grant).values({
    organizationId: org.orgId,
    subjectKind: 'actor',
    subjectId: row.id,
    resourceKind: 'organization',
    resourceId: org.orgId,
    capabilities,
    effect: 'allow',
    cascades: true,
  });
  return { userId, actorId: row.id };
}

/** An agent working through one person's connection. */
function agent(org: Org, holder: Person, name: string) {
  return {
    organizationId: org.orgId,
    actorId: holder.actorId,
    isAgent: false,
    clientId: name,
    clientName: name,
    sessionKey: null,
  };
}

/** A Task assigned to `assignee` and delegated to them, so their agents are offered it. */
async function delegatedTask(org: Org, assignee: Person): Promise<string> {
  const row = await seedTask(db, schema, org.statusId, {
    organizationId: org.orgId,
    teamId: org.teamId,
    title: 'Email the venue',
    state: 'todo',
    assigneeId: assignee.actorId,
    delegateId: assignee.actorId,
  });
  return row.id;
}

/** Take the Task and stop on a question. */
async function stop(org: Org, holder: Person, name: string, question: string): Promise<void> {
  const claimant = agent(org, holder, name);
  await runWithProvenance(clientProvenance('mcp', { id: name, name }), async () => {
    const { work } = await queue.nextWork({ claimant });
    await queue.submitWork({
      claimant,
      taskId: work?.taskId ?? '',
      outcome: 'blocked',
      summary: 'Drafted the email.',
      blockerReason: question,
    });
  });
}

/** The caller's questions from stopped agents. */
async function questions(userId: string): Promise<BlockedItem[]> {
  const res = await appWithSession(hub, fakeSession(userId)).request('/needs-you');
  expect(res.status).toBe(200);
  const { items } = (await res.json()) as HubNeedsYouOut;
  return items.filter((item): item is BlockedItem => item.kind === 'blocked');
}

/** Send an answer; returns the status. */
async function answer(userId: string, claimId: string, text: string): Promise<number> {
  const res = await appWithSession(hub, fakeSession(userId)).request('/needs-you/answers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ claimId, answer: text }),
  });
  return res.status;
}

describe('an agent that had to stop', () => {
  it('asks the assignee, and the answer reaches the next agent', async () => {
    const org = await seedBaseOrg(db, schema);
    const me = await person(org, ['contribute']);
    const colleague = await person(org, ['contribute']);
    const taskId = await delegatedTask(org, me);
    await stop(org, me, 'Claude Code', 'Which date should I ask for?');

    expect(await questions(colleague.userId)).toEqual([]);
    const [question] = await questions(me.userId);
    expect(question).toMatchObject({
      agent: { name: 'Claude Code' },
      task: { id: taskId, title: 'Email the venue' },
      reason: 'Which date should I ask for?',
      summary: 'Drafted the email.',
    });
    const next = agent(org, me, 'Codex');
    expect((await queue.nextWork({ claimant: next })).work).toBeNull();

    const claimId = question?.claimId ?? '';
    expect(await answer(colleague.userId, claimId, 'Not mine')).toBe(404);
    expect(await answer(me.userId, claimId, 'March 14.')).toBe(204);

    expect(await questions(me.userId)).toEqual([]);
    const { work } = await queue.nextWork({ claimant: next });
    expect(work).toMatchObject({
      taskId,
      answeredBlocker: {
        reason: 'Which date should I ask for?',
        answer: 'March 14.',
        answeredBy: 'Dee',
      },
    });
    const comments = await db
      .select()
      .from(schema.comment)
      .where(eq(schema.comment.subjectId, taskId));
    expect(comments.find((row) => row.body === 'March 14.')?.authorId).toBe(me.actorId);
    expect(await answer(me.userId, claimId, 'Again')).toBe(404);
  });

  it('asks again when the next agent stops too', async () => {
    const org = await seedBaseOrg(db, schema);
    const me = await person(org, ['contribute']);
    await delegatedTask(org, me);
    await stop(org, me, 'Claude Code', 'Which date?');
    const [first] = await questions(me.userId);
    await answer(me.userId, first?.claimId ?? '', 'March 14.');
    await stop(org, me, 'Codex', 'Which room?');

    const open = await questions(me.userId);

    expect(open.map((item) => item.reason)).toEqual(['Which room?']);
    expect((await queue.nextWork({ claimant: agent(org, me, 'Third') })).work).toBeNull();
  });

  it('drops the question when the task closes, and refuses a late answer', async () => {
    const org = await seedBaseOrg(db, schema);
    const me = await person(org, ['contribute']);
    const taskId = await delegatedTask(org, me);
    await stop(org, me, 'Claude Code', 'Which date?');
    const [question] = await questions(me.userId);
    await db.update(schema.task).set({ completedAt: new Date() }).where(eq(schema.task.id, taskId));

    expect(await questions(me.userId)).toEqual([]);
    expect(await answer(me.userId, question?.claimId ?? '', 'March 14.')).toBe(404);
  });

  it('is not an approval in Today', async () => {
    const org = await seedBaseOrg(db, schema);
    const me = await person(org, ['contribute']);
    await delegatedTask(org, me);
    await stop(org, me, 'Claude Code', 'Which date?');
    const { needsYouTaskIds } = await import('../../src/routes/hub-needs-you');

    expect(await needsYouTaskIds(me.userId)).toEqual([]);
  });

  it('needs contribute on the task to answer', async () => {
    const org = await seedBaseOrg(db, schema);
    const me = await person(org, ['contribute']);
    const viewer = await person(org, ['view']);
    const taskId = await delegatedTask(org, me);
    await stop(org, me, 'Claude Code', 'Which date?');
    await db
      .update(schema.task)
      .set({ assigneeId: viewer.actorId, updatedAt: new Date(0) })
      .where(eq(schema.task.id, taskId));
    const [question] = await questions(viewer.userId);

    expect(await answer(viewer.userId, question?.claimId ?? '', 'March 14.')).toBe(403);
  });
});
