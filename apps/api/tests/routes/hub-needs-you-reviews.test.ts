/**
 * `@docket/api` — Hub Needs you review items (`GET /v1/hub/needs-you`, `kind: review`).
 *
 * @remarks
 * When an agent closes a work-queue claim as `needs_review`, the Task's assignee (or its creator
 * when it has none) sees a review item until anything changes the Task or another claim takes it.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import type { HubNeedsYouOut } from '../../src/contracts/hub-decisions';
import type hubRouter from '../../src/routes/hub';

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

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  hub = (await import('../../src/routes/hub')).default;
});

let seq = 0;

type Org = Awaited<ReturnType<typeof seedBaseOrg>>;

/** One closed agent claim for {@link submitted}. */
interface SubmittedClaim {
  readonly org: Org;
  readonly taskId: string;
  readonly claimantActorId: string;
  readonly outcome: 'done' | 'needs_review';
}

const T0 = new Date('2026-12-01T09:00:00.000Z');

function at(minutes: number): Date {
  return new Date(T0.getTime() + minutes * 60_000);
}

/** Read the caller's whole Needs you queue. */
async function needsYou(userId: string): Promise<HubNeedsYouOut> {
  const res = await appWithSession(hub, fakeSession(userId)).request('/needs-you');
  expect(res.status).toBe(200);
  return (await res.json()) as HubNeedsYouOut;
}

/** A fresh user with a Hub. */
async function seedUser(): Promise<string> {
  return seedUserWithHub(db, schema, `Reviewer${String(++seq)}`);
}

/** Make the user a contributing member; returns the actor id. */
async function join(org: Org, userId: string): Promise<string> {
  const roleId = one(
    await db
      .insert(schema.role)
      .values({
        organizationId: org.orgId,
        key: `r${String(++seq)}`,
        name: `Role ${String(seq)}`,
        capabilities: ['contribute'],
        defaultVisibility: 'public',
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

describe('GET /hub/needs-you reviews', () => {
  /** An agent's claim on a Task, closed with `outcome` at minute 30. */
  async function submitted(claim: SubmittedClaim): Promise<string> {
    const { org, taskId, claimantActorId, outcome } = claim;
    const releasedAt = at(30);
    return one(
      await db
        .insert(schema.workClaim)
        .values({
          organizationId: org.orgId,
          taskId,
          claimantActorId,
          clientName: 'Claude Code',
          claimedAt: at(1),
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
    const me = await join(org, userId);
    const other = await join(org, await seedUser());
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
    const claimId = await submitted({
      org,
      taskId: review.id,
      claimantActorId: agentActor,
      outcome: 'needs_review',
    });
    await submitted({ org, taskId: done.id, claimantActorId: agentActor, outcome: 'done' });
    await submitted({
      org,
      taskId: theirs.id,
      claimantActorId: agentActor,
      outcome: 'needs_review',
    });
    await submitted({
      org,
      taskId: touched.id,
      claimantActorId: agentActor,
      outcome: 'needs_review',
    });
    await db
      .update(schema.task)
      .set({ updatedAt: at(40) })
      .where(eq(schema.task.id, touched.id));
    await submitted({
      org,
      taskId: reclaimed.id,
      claimantActorId: agentActor,
      outcome: 'needs_review',
    });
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
        context: null,
        contextUnavailable: false,
        deferCount: 0,
        resources: [],
        pages: [],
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

  it('carries what is on the Task and its comments, but not what was removed', async () => {
    const userId = await seedUser();
    const org = await seedBaseOrg(db, schema);
    const me = await join(org, userId);
    const seedOpen = (title: string) =>
      seedTask(db, schema, org.statusId, {
        organizationId: org.orgId,
        teamId: org.teamId,
        title,
        state: 'in_progress',
        assigneeId: me,
        updatedAt: T0,
      });
    const review = await seedOpen('Check the budget');
    const other = await seedOpen('Not waiting');
    await submitted({ org, taskId: review.id, claimantActorId: me, outcome: 'needs_review' });
    const commentId = one(
      await db
        .insert(schema.comment)
        .values({
          organizationId: org.orgId,
          subjectType: 'task',
          subjectId: review.id,
          body: 'Finished',
          createdBy: me,
        })
        .returning({ id: schema.comment.id }),
    ).id;
    const attach = (
      subjectType: 'task' | 'comment',
      subjectId: string,
      title: string,
      m: number,
      archivedAt: Date | null = null,
    ) =>
      db.insert(schema.attachment).values({
        organizationId: org.orgId,
        subjectType,
        subjectId,
        kind: 'url',
        title,
        url: `https://example.com/${title}`,
        createdAt: at(m),
        archivedAt,
      });
    await attach('comment', commentId, 'draft', 20);
    await attach('task', review.id, 'brief', 10);
    await attach('task', review.id, 'removed', 15, at(16));
    await attach('task', other.id, 'unrelated', 5);

    const [item] = (await needsYou(userId)).items;

    expect(item).toMatchObject({
      kind: 'review',
      resources: [
        { organizationId: org.orgId, kind: 'url', title: 'brief' },
        { organizationId: org.orgId, kind: 'url', title: 'draft' },
      ],
    });
  });

  it('carries the pages the Task and its comments link to, once, and not the attached ones', async () => {
    const userId = await seedUser();
    const org = await seedBaseOrg(db, schema);
    const me = await join(org, userId);
    const review = await seedTask(db, schema, org.statusId, {
      organizationId: org.orgId,
      teamId: org.teamId,
      title: 'Check the venue',
      state: 'in_progress',
      assigneeId: me,
      updatedAt: T0,
    });
    await submitted({ org, taskId: review.id, claimantActorId: me, outcome: 'needs_review' });
    const page = async (path: string, title: string | null) =>
      one(
        await db
          .insert(schema.externalResource)
          .values({
            organizationId: org.orgId,
            provider: 'web',
            canonicalKey: `web:${path}:${String(++seq)}`,
            canonicalUrl: `https://example.com/${path}`,
            title,
          })
          .returning({ id: schema.externalResource.id }),
      ).id;
    const hall = await page('hall', 'Harbor Street Hall');
    const menu = await page('menu', null);
    const attached = await page('flyer', 'Flyer');
    const commentId = one(
      await db
        .insert(schema.comment)
        .values({
          organizationId: org.orgId,
          subjectType: 'task',
          subjectId: review.id,
          body: 'See the menu',
          createdBy: me,
        })
        .returning({ id: schema.comment.id }),
    ).id;
    const mention = (
      subjectType: 'task' | 'comment',
      subjectId: string,
      position: number,
      externalResourceId: string,
      label: string,
    ) =>
      db.insert(schema.mention).values({
        organizationId: org.orgId,
        subjectType,
        subjectId,
        field: subjectType === 'task' ? 'description' : 'body',
        position,
        targetKind: 'external',
        externalResourceId,
        label,
      });
    await mention('comment', commentId, 0, menu, 'catering menu');
    await mention('task', review.id, 1, attached, 'flyer');
    await mention('task', review.id, 0, hall, 'the hall');
    await mention('comment', commentId, 1, hall, 'the hall again');
    await db.insert(schema.attachment).values({
      organizationId: org.orgId,
      subjectType: 'task',
      subjectId: review.id,
      kind: 'url',
      title: 'Flyer',
      url: 'https://example.com/flyer',
      externalResourceId: attached,
    });

    const [item] = (await needsYou(userId)).items;

    expect(item).toMatchObject({
      pages: [
        {
          id: hall,
          organizationId: org.orgId,
          title: 'Harbor Street Hall',
          url: 'https://example.com/hall',
        },
        {
          id: menu,
          organizationId: org.orgId,
          title: 'catering menu',
          url: 'https://example.com/menu',
        },
      ],
    });
  });
});
