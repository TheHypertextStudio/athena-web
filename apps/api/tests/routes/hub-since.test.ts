/**
 * `@docket/api` — Hub Since tests (`GET /v1/hub/since`, `PUT /v1/hub/since`).
 *
 * @remarks
 * Since reads only events that concern the caller, groups them into one story per subject, ranks
 * the stories by consequence, and keeps one server-side read marker for every device. Each case
 * seeds its own user and workspace so the assertions read the whole answer.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { ActorId } from '@docket/identity-access/ids';
import type { HubSinceOut } from '../../src/contracts/hub-since';
import type hubRouter from '../../src/routes/hub';
import type { storyHeadline as StoryHeadline } from '../../src/services/hub-since';

import {
  appWithSession,
  fakeSession,
  getDb,
  one,
  seedBaseOrg,
  seedUserWithHub,
} from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let hub!: typeof hubRouter;
let storyHeadline!: typeof StoryHeadline;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  hub = (await import('../../src/routes/hub')).default;
  storyHeadline = (await import('../../src/services/hub-since')).storyHeadline;
});

let seq = 0;
type Org = Awaited<ReturnType<typeof seedBaseOrg>>;

/** A fresh user with a Hub who is a member of `org`; returns the user and actor ids. */
async function member(org: Org): Promise<{ userId: string; actorId: string }> {
  const userId = await seedUserWithHub(db, schema, `Reader${String(++seq)}`);
  const actorId = one(
    await db
      .insert(schema.actor)
      .values({ organizationId: org.orgId, kind: 'human', displayName: 'Reader', userId })
      .returning({ id: schema.actor.id }),
  ).id;
  return { userId, actorId };
}

interface EventSeed {
  readonly subject: string;
  readonly title: string;
  readonly minutesAgo: number;
  readonly reason?:
    'mention' | 'assignment' | 'owned' | 'followed' | 'participant' | 'awaiting_you' | null;
  readonly kind?: (typeof DbModule.event.$inferInsert)['kind'];
  readonly summary?: string;
  readonly toState?: string;
  readonly actorId?: string;
}

/** One project event in `org`, delivered to `userId` for `reason` unless `reason` is null. */
async function happen(org: Org, userId: string, seed: EventSeed): Promise<string> {
  const occurredAt = new Date(Date.now() - seed.minutesAgo * 60_000);
  const id = one(
    await db
      .insert(schema.event)
      .values({
        organizationId: org.orgId,
        sourceSystem: 'docket',
        kind: seed.kind ?? 'comment',
        occurredAt,
        title: seed.title,
        summary: seed.summary ?? null,
        entityKind: 'project',
        entityAssociation: 'matched',
        docketEntityId: `prj_${seed.subject}`,
        entity: {
          kind: 'project',
          source: 'docket',
          externalId: `prj_${seed.subject}`,
          title: seed.subject,
          url: null,
          docketEntityId: `prj_${seed.subject}`,
        },
        actor: seed.actorId
          ? {
              source: 'docket',
              externalId: seed.actorId,
              displayName: 'Reader',
              avatarUrl: null,
              docketActorId: ActorId.parse(seed.actorId),
            }
          : null,
        detail: seed.toState
          ? { schema: 'docket.state_change', fromState: null, toState: seed.toState }
          : null,
        dedupeKey: `since-${String(++seq)}`,
      })
      .returning({ id: schema.event.id }),
  ).id;
  if (seed.reason !== null) {
    await db.insert(schema.eventRecipient).values({
      eventId: id,
      userId,
      organizationId: org.orgId,
      occurredAt,
      reason: seed.reason ?? 'followed',
    });
  }
  return id;
}

/** Read Since. */
async function since(userId: string, query = ''): Promise<HubSinceOut> {
  const res = await appWithSession(hub, fakeSession(userId)).request(`/since${query}`);
  expect(res.status).toBe(200);
  return (await res.json()) as HubSinceOut;
}

/** Mark Since read through `seenThrough`. */
async function markRead(userId: string, seenThrough: string): Promise<string> {
  const res = await appWithSession(hub, fakeSession(userId)).request('/since', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ seenThrough }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { seenThrough: string }).seenThrough;
}

describe('GET /hub/since', () => {
  it('groups what concerns the caller into stories ranked by consequence', async () => {
    const org = await seedBaseOrg(db, schema);
    const { userId, actorId } = await member(org);
    await happen(org, userId, { subject: 'Docs', title: 'Dee edited the guide', minutesAgo: 5 });
    await happen(org, userId, { subject: 'Docs', title: 'Dee added a section', minutesAgo: 19 });
    await happen(org, userId, {
      subject: 'API',
      title: 'Posted an update',
      summary: 'Errors at 4.2% since the noon deploy. Rolling back.',
      kind: 'status_change',
      toState: 'off_track',
      reason: 'owned',
      minutesAgo: 60,
    });
    await happen(org, userId, {
      subject: 'Brand',
      title: 'Jon mentioned you',
      reason: 'mention',
      minutesAgo: 30,
    });
    await happen(org, userId, { subject: 'Mine', title: 'I did this', minutesAgo: 2, actorId });
    await happen(org, userId, {
      subject: 'Elsewhere',
      title: 'Not for you',
      reason: null,
      minutesAgo: 3,
    });
    await happen(org, userId, { subject: 'Old', title: 'Two days ago', minutesAgo: 2880 });

    const out = await since(userId);

    expect(out.seenThrough).toBeNull();
    expect(out.total).toBe(3);
    expect(out.eventCount).toBe(4);
    expect(out.items.map((story) => story.subject.title)).toEqual(['API', 'Brand', 'Docs']);
    expect(out.items[0]).toMatchObject({
      organizationId: org.orgId,
      subject: { kind: 'project', docketId: 'prj_API', title: 'API' },
      headline: 'Errors at 4.2% since the noon deploy',
      relevance: 'owned',
      health: 'off_track',
      risk: true,
      eventCount: 1,
    });
    expect(out.items[2]?.events.map((item) => item.title)).toEqual([
      'Dee edited the guide',
      'Dee added a section',
    ]);
    expect(out.items[2]?.events[0]?.relevance).toBe('followed');
  });

  it('starts after the shared read marker, which only moves forward', async () => {
    const org = await seedBaseOrg(db, schema);
    const { userId } = await member(org);
    await happen(org, userId, { subject: 'Earlier', title: 'Seen already', minutesAgo: 40 });
    await happen(org, userId, { subject: 'Later', title: 'New since', minutesAgo: 10 });

    const first = await since(userId);
    expect(first.total).toBe(2);
    const marker = new Date(Date.now() - 20 * 60_000).toISOString();
    expect(await markRead(userId, marker)).toBe(marker);

    const next = await since(userId);
    expect(next.seenThrough).toBe(marker);
    expect(next.since).toBe(marker);
    expect(next.items.map((story) => story.subject.title)).toEqual(['Later']);

    // An older instant leaves the marker; a future one is stored as now.
    expect(await markRead(userId, new Date(Date.now() - 3_600_000).toISOString())).toBe(marker);
    const future = await markRead(userId, new Date(Date.now() + 3_600_000).toISOString());
    expect(new Date(future).getTime()).toBeLessThanOrEqual(Date.now());
    expect((await since(userId)).total).toBe(0);
  });

  it('caps stories at limit while counting every one', async () => {
    const org = await seedBaseOrg(db, schema);
    const { userId } = await member(org);
    for (const subject of ['A', 'B', 'C']) {
      await happen(org, userId, { subject, title: `${subject} moved`, minutesAgo: 5 });
    }
    const out = await since(userId, '?limit=2');
    expect(out.total).toBe(3);
    expect(out.items).toHaveLength(2);
  });

  it('hides stories whose canonical entity the caller muted', async () => {
    const org = await seedBaseOrg(db, schema);
    const { userId, actorId } = await member(org);
    await happen(org, userId, { subject: 'Noisy', title: 'Noisy update', minutesAgo: 5 });
    await happen(org, userId, { subject: 'Keep', title: 'Important update', minutesAgo: 5 });

    await db.insert(schema.streamSubscription).values({
      organizationId: org.orgId,
      createdBy: actorId,
      userId,
      entityKind: 'project',
      source: 'docket',
      externalId: 'prj_Noisy',
      muted: true,
    });

    const out = await since(userId);
    expect(out.total).toBe(1);
    expect(out.items.map((story) => story.subject.title)).toEqual(['Keep']);
  });
});

describe('storyHeadline', () => {
  it('keeps the first sentence and cuts long text at a word', () => {
    expect(storyHeadline('Scout opened an incident. More detail.', 'x')).toBe(
      'Scout opened an incident',
    );
    expect(storyHeadline(null, 'Dee moved the review.')).toBe('Dee moved the review');
    const long = storyHeadline(`${'word '.repeat(30)}end`, 'x');
    expect(long.endsWith('word…')).toBe(true);
    expect(long.length).toBeLessThanOrEqual(65);
  });
});
