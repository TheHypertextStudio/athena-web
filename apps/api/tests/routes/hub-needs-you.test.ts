/**
 * `@docket/api` — Hub Needs you and Working now tests (`GET /v1/hub/needs-you`, `/hub/working`).
 *
 * @remarks
 * Needs you must list exactly what the caller's buttons would be allowed to act on: decisions in
 * their own Athena and in registered agents where they hold `assign` and can see the bound Task,
 * the questions addressed to them, and agent work handed back for their review. Each case seeds its own user and workspaces so the
 * assertions read the whole queue.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import type {
  HubNeedsYouItem,
  HubNeedsYouOut,
  HubWorkingOut,
} from '../../src/contracts/hub-decisions';
import type hubRouter from '../../src/routes/hub';
import type { boundRationale as BoundRationale } from '../../src/routes/hub-decisions';

import {
  appWithSession,
  fakeSession,
  getDb,
  one,
  seedBaseOrg,
  seedPendingProposal,
  seedTask,
  seedUserWithHub,
} from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let hub!: typeof hubRouter;
let boundRationale!: typeof BoundRationale;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  hub = (await import('../../src/routes/hub')).default;
  boundRationale = (await import('../../src/routes/hub-decisions')).boundRationale;
});

let seq = 0;

type Org = Awaited<ReturnType<typeof seedBaseOrg>>;

/** The slice of the Today payload these tests read. */
interface TodayApprovals {
  readonly needsAttention: { readonly approvals: readonly { readonly id: string }[] };
}

/** The decision cards in a queue, in order. */
type DecisionItem = Extract<HubNeedsYouItem, { kind: 'decision' }>;

/** Read the caller's whole Needs you queue. */
async function needsYou(userId: string, query = ''): Promise<HubNeedsYouOut> {
  const res = await appWithSession(hub, fakeSession(userId)).request(`/needs-you${query}`);
  expect(res.status).toBe(200);
  return (await res.json()) as HubNeedsYouOut;
}

/** Read the caller's queue, keeping only decisions (these cases seed no questions). */
async function queue(
  userId: string,
  query = '',
): Promise<{ items: DecisionItem[]; total: number }> {
  const out = await needsYou(userId, query);
  const items = out.items.filter((item): item is DecisionItem => item.kind === 'decision');
  expect(items).toHaveLength(out.items.length);
  return { items, total: out.total };
}

/** One question for {@link ask}. */
interface QuestionSeed {
  readonly sessionId: string;
  readonly userId: string;
  readonly taskId: string;
  readonly question: string;
  readonly createdAt: Date;
  readonly over?: Partial<typeof DbModule.agentElicitation.$inferInsert>;
}

/** Ask a confirm question from a session about a Task; returns its id. */
async function ask(seed: QuestionSeed): Promise<string> {
  const activityId = one(
    await db
      .insert(schema.sessionActivity)
      .values({ sessionId: seed.sessionId, type: 'elicitation', body: {} })
      .returning({ id: schema.sessionActivity.id }),
  ).id;
  return one(
    await db
      .insert(schema.agentElicitation)
      .values({
        sessionId: seed.sessionId,
        activityId,
        askedUserId: seed.userId,
        taskId: seed.taskId,
        question: seed.question,
        actionSummary: `Act on: ${seed.question}`,
        spec: { kind: 'confirm', confirmLabel: 'Yes', declineLabel: 'No' },
        expiresAt: new Date(seed.createdAt.getTime() + 86_400_000),
        createdAt: seed.createdAt,
        ...seed.over,
      })
      .returning({ id: schema.agentElicitation.id }),
  ).id;
}

/** A fresh user with a Hub. */
async function seedUser(): Promise<string> {
  return seedUserWithHub(db, schema, `Decider${String(++seq)}`);
}

/** Make the user a member with a role holding `capabilities`; returns the actor id. */
async function join(
  org: Org,
  userId: string,
  capabilities: DbModule.GrantCapability[],
  defaultVisibility: 'public' | 'private' = 'public',
): Promise<string> {
  const roleId = one(
    await db
      .insert(schema.role)
      .values({
        organizationId: org.orgId,
        key: `r${String(++seq)}`,
        name: `Role ${String(seq)}`,
        capabilities,
        defaultVisibility,
      })
      .returning({ id: schema.role.id }),
  ).id;
  return one(
    await db
      .insert(schema.actor)
      .values({ organizationId: org.orgId, kind: 'human', displayName: 'Dee', userId, roleId })
      .returning({ id: schema.actor.id }),
  ).id;
}

/** A registered agent named `name` in the org; returns the agent id. */
async function seedAgent(org: Org, name: string): Promise<string> {
  const actorId = one(
    await db
      .insert(schema.actor)
      .values({ organizationId: org.orgId, kind: 'agent', displayName: name })
      .returning({ id: schema.actor.id }),
  ).id;
  return one(
    await db
      .insert(schema.agent)
      .values({ organizationId: org.orgId, actorId })
      .returning({ id: schema.agent.id }),
  ).id;
}

/** A registered-agent session paused for approval. */
async function seedRegisteredSession(
  org: Org,
  agentId: string,
  over: Partial<typeof DbModule.agentSession.$inferInsert> = {},
): Promise<string> {
  return one(
    await db
      .insert(schema.agentSession)
      .values({
        organizationId: org.orgId,
        agentId,
        trigger: 'delegation',
        status: 'awaiting_approval',
        ...over,
      })
      .returning({ id: schema.agentSession.id }),
  ).id;
}

/** A personal Athena session owned by `userId`. */
async function seedAthenaSession(
  userId: string,
  contextOrganizationId: string | null,
  status: 'awaiting_approval' | 'running' = 'awaiting_approval',
): Promise<string> {
  return one(
    await db
      .insert(schema.agentSession)
      .values({
        executorKind: 'athena',
        ownerUserId: userId,
        contextOrganizationId,
        kind: 'job',
        trigger: 'delegation',
        status,
      })
      .returning({ id: schema.agentSession.id }),
  ).id;
}

/** Record one proposed action in `group`, at `at`. */
async function propose(
  sessionId: string,
  group: string,
  summary: string,
  at: Date,
  organizationId: string | null = null,
): Promise<void> {
  await seedPendingProposal(db, schema, { sessionId, group, summary, at, organizationId });
}

/** Record a thought or response row. */
async function say(
  sessionId: string,
  type: 'thought' | 'response',
  text: string,
  at: Date,
  author?: 'user' | 'athena',
): Promise<void> {
  await db.insert(schema.sessionActivity).values({
    sessionId,
    type,
    createdAt: at,
    body: { text, ...(author ? { author } : {}) },
  });
}

const T0 = new Date('2026-12-01T09:00:00.000Z');
/** `minutes` after {@link T0}. */
function at(minutes: number): Date {
  return new Date(T0.getTime() + minutes * 60_000);
}

describe('GET /hub/needs-you decisions', () => {
  it('lists the caller’s own Athena decisions with the agent’s last words', async () => {
    const userId = await seedUser();
    const org = await seedBaseOrg(db, schema);
    await join(org, userId, []);
    const sessionId = await seedAthenaSession(userId, org.orgId);
    await say(sessionId, 'thought', 'The launch checklist is done except QA sign-off.', at(1));
    await say(sessionId, 'response', 'please hurry', at(2), 'user');
    await propose(sessionId, 'g1', 'Mark “Launch checklist” done', at(3));
    await propose(sessionId, 'g1', 'Post the launch update', at(4));

    const out = await queue(userId);

    expect(out.total).toBe(1);
    const card = out.items[0];
    expect(card).toMatchObject({
      proposalGroupId: 'g1',
      sessionId,
      executorKind: 'athena',
      organizationId: org.orgId,
      agent: { actorId: null, name: 'Athena', spawnLabel: null },
      task: null,
      requestedBy: null,
      rationale: 'The launch checklist is done except QA sign-off.',
      requestedAt: at(3).toISOString(),
    });
    expect(card?.items.map((item) => item.summary)).toEqual([
      'Mark “Launch checklist” done',
      'Post the launch update',
    ]);
  });

  it('never shows another person’s Athena or a session that is not paused', async () => {
    const userId = await seedUser();
    const stranger = await seedUser();
    const theirs = await seedAthenaSession(stranger, null);
    await propose(theirs, 'g-theirs', 'Not yours', at(1));
    const running = await seedAthenaSession(userId, null, 'running');
    await propose(running, 'g-running', 'Still running', at(2));

    expect(await queue(userId)).toEqual({ items: [], total: 0 });
  });

  it('includes registered agents only where the caller holds assign', async () => {
    const userId = await seedUser();
    const deciding = await seedBaseOrg(db, schema);
    const watching = await seedBaseOrg(db, schema);
    const requester = deciding.humanActorId;
    await join(deciding, userId, ['assign']);
    await join(watching, userId, ['contribute']);

    const scout = await seedAgent(deciding, 'Scout');
    const task = await seedTask(db, schema, deciding.statusId, {
      organizationId: deciding.orgId,
      teamId: deciding.teamId,
      title: 'Rotate the API keys',
      state: 'todo',
    });
    const allowed = await seedRegisteredSession(deciding, scout, {
      taskId: task.id,
      initiatorId: requester,
      currentStep: 'Waiting to rotate keys',
    });
    await propose(allowed, 'g-allowed', 'Rotate production keys', at(1), deciding.orgId);

    const other = await seedAgent(watching, 'Other');
    const watchedTask = await seedTask(db, schema, watching.statusId, {
      organizationId: watching.orgId,
      teamId: watching.teamId,
      title: 'Visible but not mine to approve',
      state: 'todo',
    });
    const refused = await seedRegisteredSession(watching, other, { taskId: watchedTask.id });
    await propose(refused, 'g-refused', 'Needs assign', at(2), watching.orgId);

    const out = await queue(userId);

    expect(out.items.map((item) => item.proposalGroupId)).toEqual(['g-allowed']);
    // Today's approvals apply the same rule, so the two surfaces never disagree.
    const today = await appWithSession(hub, fakeSession(userId)).request('/today?date=2026-12-07');
    const approvals = ((await today.json()) as TodayApprovals).needsAttention.approvals;
    expect(approvals.map((item) => item.id)).toEqual([task.id]);
    expect(out.items[0]).toMatchObject({
      executorKind: 'registered_agent',
      organizationId: deciding.orgId,
      agent: { name: 'Scout' },
      task: { id: task.id, organizationId: deciding.orgId, title: 'Rotate the API keys' },
      requestedBy: { actorId: requester, displayName: 'Ada' },
      currentStep: 'Waiting to rotate keys',
      rationale: null,
    });
  });

  it('hides a registered session bound to a Task the caller cannot see', async () => {
    const userId = await seedUser();
    const org = await seedBaseOrg(db, schema);
    await join(org, userId, ['assign'], 'private');
    const agentId = await seedAgent(org, 'Quiet');
    const hidden = await seedTask(db, schema, org.statusId, {
      organizationId: org.orgId,
      teamId: org.teamId,
      title: 'Secret',
      state: 'todo',
    });
    const bound = await seedRegisteredSession(org, agentId, { taskId: hidden.id });
    await propose(bound, 'g-hidden', 'Touch the secret', at(1), org.orgId);
    const loose = await seedRegisteredSession(org, agentId);
    await propose(loose, 'g-loose', 'No task', at(2), org.orgId);

    const out = await queue(userId);

    expect(out.items.map((item) => item.proposalGroupId)).toEqual(['g-loose']);
  });

  it('orders by longest waiting and caps at limit while counting every decision', async () => {
    const userId = await seedUser();
    const late = await seedAthenaSession(userId, null);
    await propose(late, 'g-late', 'Late', at(30));
    const early = await seedAthenaSession(userId, null);
    await propose(early, 'g-early', 'Early', at(5));
    await propose(early, 'g-mid', 'Middle', at(10));

    const all = await queue(userId);
    expect(all.items.map((item) => item.proposalGroupId)).toEqual(['g-early', 'g-mid', 'g-late']);

    const capped = await queue(userId, '?limit=2');
    expect(capped.total).toBe(3);
    expect(capped.items.map((item) => item.proposalGroupId)).toEqual(['g-early', 'g-mid']);
  });

  it('rejects an out-of-range limit', async () => {
    const userId = await seedUser();
    const res = await appWithSession(hub, fakeSession(userId)).request('/needs-you?limit=0');
    expect(res.status).toBe(422);
  });
});

describe('GET /hub/needs-you questions', () => {
  it('lists questions asked of the caller beside decisions, time-sensitive first', async () => {
    const userId = await seedUser();
    const stranger = await seedUser();
    const org = await seedBaseOrg(db, schema);
    await join(org, userId, ['assign']);
    const ledger = await seedAgent(org, 'Ledger');
    const task = await seedTask(db, schema, org.statusId, {
      organizationId: org.orgId,
      teamId: org.teamId,
      title: 'Renew Figma',
      state: 'todo',
    });
    const asking = await seedRegisteredSession(org, ledger, {
      status: 'awaiting_input',
      taskId: task.id,
    });
    const base = { sessionId: asking, userId, taskId: task.id };
    const calm = await ask({
      ...base,
      question: 'Which card?',
      createdAt: at(1),
      over: { organizationId: org.orgId },
    });
    const urgent = await ask({
      ...base,
      question: 'Ship tonight?',
      createdAt: at(40),
      over: { organizationId: org.orgId, timeSensitive: true },
    });
    await ask({ ...base, userId: stranger, question: 'Not yours', createdAt: at(2) });
    await ask({
      ...base,
      question: 'Already answered',
      createdAt: at(3),
      over: { status: 'answered', resolver: 'user', settledAt: at(4) },
    });
    const athena = await seedAthenaSession(userId, null);
    await propose(athena, 'g1', 'Mark done', at(20));

    const out = await needsYou(userId);

    expect(out.total).toBe(3);
    expect(
      out.items.map((item) => (item.kind === 'decision' ? item.proposalGroupId : item.question.id)),
    ).toEqual([urgent, calm, 'g1']);
    expect(out.items[1]).toMatchObject({
      kind: 'question',
      organizationId: org.orgId,
      agent: { name: 'Ledger' },
      requestedAt: at(1).toISOString(),
      question: { question: 'Which card?', task: { id: task.id, title: 'Renew Figma' } },
    });

    const res = await appWithSession(hub, fakeSession(userId)).request('/working');
    const work = (await res.json()) as HubWorkingOut;
    expect(work.items.find((item) => item.sessionId === asking)?.questionId).toBe(calm);
  });
});

describe('GET /hub/needs-you reviews', () => {
  /** An agent's closed claim on `taskId`, submitted at `releasedAt`. */
  async function submitted(
    org: Org,
    taskId: string,
    claimantActorId: string,
    outcome: 'done' | 'needs_review',
    releasedAt: Date,
    claimedAt = at(1),
  ): Promise<string> {
    return one(
      await db
        .insert(schema.workClaim)
        .values({
          organizationId: org.orgId,
          taskId,
          claimantActorId,
          clientName: 'Claude Code',
          claimedAt,
          lastActivityAt: releasedAt,
          releasedAt,
          outcome,
          summary: `Finished ${taskId}`,
        })
        .returning({ id: schema.workClaim.id }),
    ).id;
  }

  it('asks the assignee to review work an agent handed back, until the Task changes', async () => {
    const userId = await seedUser();
    const org = await seedBaseOrg(db, schema);
    const me = await join(org, userId, ['contribute']);
    const other = await join(org, await seedUser(), ['contribute']);
    const agentActor = one(
      await db
        .insert(schema.actor)
        .values({ organizationId: org.orgId, kind: 'agent', displayName: 'Builder' })
        .returning({ id: schema.actor.id }),
    ).id;
    const seedOpen = (title: string, assigneeId: string) =>
      seedTask(db, schema, org.statusId, {
        organizationId: org.orgId,
        teamId: org.teamId,
        title,
        state: 'in_progress',
        assigneeId,
        updatedAt: T0,
      });
    const review = await seedOpen('Check the migration', me);
    const done = await seedOpen('Already finished', me);
    const theirs = await seedOpen('Someone else reviews', other);
    const touched = await seedOpen('Reviewed already', me);
    const reclaimed = await seedOpen('Picked up again', me);
    const claimId = await submitted(org, review.id, agentActor, 'needs_review', at(30));
    await submitted(org, done.id, agentActor, 'done', at(30));
    await submitted(org, theirs.id, agentActor, 'needs_review', at(30));
    await submitted(org, touched.id, agentActor, 'needs_review', at(30));
    await db
      .update(schema.task)
      .set({ updatedAt: at(40) })
      .where(eq(schema.task.id, touched.id));
    await submitted(org, reclaimed.id, agentActor, 'needs_review', at(30));
    await db.insert(schema.workClaim).values({
      organizationId: org.orgId,
      taskId: reclaimed.id,
      claimantActorId: agentActor,
      claimedAt: at(45),
    });

    const out = await needsYou(userId);

    expect(out.items).toEqual([
      {
        kind: 'review',
        claimId,
        organizationId: org.orgId,
        agent: { actorId: agentActor, name: 'Claude Code', spawnLabel: null },
        task: { id: review.id, organizationId: org.orgId, title: 'Check the migration' },
        requestedAt: at(30).toISOString(),
        summary: `Finished ${review.id}`,
      },
    ]);
    expect(out.total).toBe(1);
  });
});

describe('GET /hub/working', () => {
  /** Read the caller's working agents. */
  async function working(userId: string, query = ''): Promise<HubWorkingOut> {
    const res = await appWithSession(hub, fakeSession(userId)).request(`/working${query}`);
    expect(res.status).toBe(200);
    return (await res.json()) as HubWorkingOut;
  }

  it('lists running agents the caller can see, most recently active first', async () => {
    const userId = await seedUser();
    const stranger = await seedUser();
    const member = await seedBaseOrg(db, schema);
    const outsider = await seedBaseOrg(db, schema);
    await join(member, userId, ['contribute']);
    const builder = await seedAgent(member, 'Builder');
    const task = await seedTask(db, schema, member.statusId, {
      organizationId: member.orgId,
      teamId: member.teamId,
      title: 'Ship the build',
      state: 'todo',
    });
    const mine = await seedRegisteredSession(member, builder, {
      status: 'running',
      taskId: task.id,
      currentStep: 'Running the tests',
      currentStepAt: at(20),
      startedAt: at(1),
    });
    const athena = await seedAthenaSession(userId, null, 'running');
    await seedAthenaSession(stranger, null, 'running');
    await seedRegisteredSession(outsider, await seedAgent(outsider, 'Elsewhere'), {
      status: 'running',
    });
    await seedRegisteredSession(member, builder, { status: 'completed' });

    const out = await working(userId);

    expect(out.total).toBe(2);
    // Athena's session was created now; the builder last reported at T0+20m, years earlier.
    expect(out.items.map((item) => item.sessionId)).toEqual([athena, mine]);
    expect(out.items[1]).toMatchObject({
      executorKind: 'registered_agent',
      organizationId: member.orgId,
      status: 'running',
      agent: { name: 'Builder' },
      task: { id: task.id, title: 'Ship the build' },
      currentStep: 'Running the tests',
      currentStepAt: at(20).toISOString(),
      startedAt: at(1).toISOString(),
    });
    expect((await working(userId, '?limit=1')).items).toHaveLength(1);
  });
});

describe('boundRationale', () => {
  it('keeps short text and trims long text on a word boundary', () => {
    expect(boundRationale('  short  ')).toBe('short');
    const long = `${'word '.repeat(200)}end`;
    const bounded = boundRationale(long);
    expect(bounded.length).toBeLessThanOrEqual(600);
    expect(bounded.endsWith('word…')).toBe(true);
  });
});
