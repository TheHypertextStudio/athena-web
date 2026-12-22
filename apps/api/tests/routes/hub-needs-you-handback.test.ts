/**
 * `@docket/api` — work agents hand back to a person in Hub Needs you (`kind: blocked` and `review`).
 *
 * @remarks
 * An agent that submits `blocked` with a reason has a question for the Task's assignee, and one that
 * submits `needs_review` has work to check. A reply puts the Task back in the queue and reaches the
 * next agent. Accepting reviewed work completes the Task.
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
type ReviewItem = Extract<Item, { kind: 'review' }>;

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

/** Take the Task and submit it for review. */
async function finish(org: Org, holder: Person, name: string, summary: string): Promise<void> {
  const claimant = agent(org, holder, name);
  await runWithProvenance(clientProvenance('mcp', { id: name, name }), async () => {
    const { work } = await queue.nextWork({ claimant });
    const taskId = work?.taskId ?? '';
    await queue.submitWork({ claimant, taskId, outcome: 'needs_review', summary });
  });
}

/** Everything waiting on the caller. */
async function waiting(userId: string): Promise<Item[]> {
  const res = await appWithSession(hub, fakeSession(userId)).request('/needs-you');
  expect(res.status).toBe(200);
  return ((await res.json()) as HubNeedsYouOut).items;
}

/** The caller's questions from stopped agents. */
async function questions(userId: string): Promise<BlockedItem[]> {
  return (await waiting(userId)).filter((item): item is BlockedItem => item.kind === 'blocked');
}

/** The work the caller has to check. */
async function reviews(userId: string): Promise<ReviewItem[]> {
  return (await waiting(userId)).filter((item): item is ReviewItem => item.kind === 'review');
}

/** Write to one Needs you route; returns the status. */
async function send(userId: string, path: string, body: unknown): Promise<number> {
  const res = await appWithSession(hub, fakeSession(userId)).request(`/needs-you/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.status;
}

/** Reply to a claim; returns the status. */
function answer(userId: string, claimId: string, text: string): Promise<number> {
  return send(userId, 'answers', { claimId, answer: text });
}

/** Accept a claim's work; returns the status. */
function accept(userId: string, claimId: string): Promise<number> {
  return send(userId, 'acceptances', { claimId });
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

describe('work submitted for review', () => {
  it('goes back to the queue with the changes the person wants', async () => {
    const org = await seedBaseOrg(db, schema);
    const me = await person(org, ['contribute']);
    const taskId = await delegatedTask(org, me);
    await finish(org, me, 'Claude Code', 'Emailed a draft to the venue.');
    const next = agent(org, me, 'Codex');
    expect((await queue.nextWork({ claimant: next })).work).toBeNull();
    const [review] = await reviews(me.userId);

    expect(await answer(me.userId, review?.claimId ?? '', 'Ask about parking too.')).toBe(204);

    expect(await reviews(me.userId)).toEqual([]);
    expect((await queue.nextWork({ claimant: next })).work).toMatchObject({
      taskId,
      answeredBlocker: null,
      requestedChanges: {
        summary: 'Emailed a draft to the venue.',
        changes: 'Ask about parking too.',
        requestedBy: 'Dee',
      },
    });
    const comments = await db
      .select()
      .from(schema.comment)
      .where(eq(schema.comment.subjectId, taskId));
    expect(comments.find((row) => row.body === 'Ask about parking too.')?.authorId).toBe(
      me.actorId,
    );
  });

  it('is asked about again when the changed work comes back', async () => {
    const org = await seedBaseOrg(db, schema);
    const me = await person(org, ['contribute']);
    await delegatedTask(org, me);
    await finish(org, me, 'Claude Code', 'First draft.');
    const [first] = await reviews(me.userId);
    await answer(me.userId, first?.claimId ?? '', 'Shorter, please.');
    await finish(org, me, 'Codex', 'Second draft.');

    expect((await reviews(me.userId)).map((item) => item.summary)).toEqual(['Second draft.']);
  });

  it('completes the task when the person accepts it', async () => {
    const org = await seedBaseOrg(db, schema);
    const me = await person(org, ['contribute']);
    const colleague = await person(org, ['contribute']);
    const taskId = await delegatedTask(org, me);
    await finish(org, me, 'Claude Code', 'Sent the email.');
    const [review] = await reviews(me.userId);
    const claimId = review?.claimId ?? '';

    expect(await accept(colleague.userId, claimId)).toBe(404);
    expect(await accept(me.userId, claimId)).toBe(204);

    const [row] = await db.select().from(schema.task).where(eq(schema.task.id, taskId));
    expect(row?.completedAt).not.toBeNull();
    expect(await reviews(me.userId)).toEqual([]);
    expect(await accept(me.userId, claimId)).toBe(404);
  });

  it('needs contribute on the task to accept', async () => {
    const org = await seedBaseOrg(db, schema);
    const me = await person(org, ['contribute']);
    const viewer = await person(org, ['view']);
    const taskId = await delegatedTask(org, me);
    await finish(org, me, 'Claude Code', 'Sent the email.');
    await db
      .update(schema.task)
      .set({ assigneeId: viewer.actorId, updatedAt: new Date(0) })
      .where(eq(schema.task.id, taskId));
    const [review] = await reviews(viewer.userId);

    expect(await accept(viewer.userId, review?.claimId ?? '')).toBe(403);
  });

  it('cannot accept a question', async () => {
    const org = await seedBaseOrg(db, schema);
    const me = await person(org, ['contribute']);
    await delegatedTask(org, me);
    await stop(org, me, 'Claude Code', 'Which date?');
    const [question] = await questions(me.userId);

    expect(await accept(me.userId, question?.claimId ?? '')).toBe(404);
  });
});
