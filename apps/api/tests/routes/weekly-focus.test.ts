import type * as DbModule from '@docket/db';
import { WeeklyFocusOut } from '@docket/planning/weekly-focus-contract';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import weeklyFocus from '../../src/routes/weekly-focus';
import { appWithSession, fakeSession, getDb, seedUserWithHub } from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

const WEEK = '2026-11-02';

async function seed(label: string) {
  const userId = await seedUserWithHub(db, schema, label);
  const [org] = await db
    .insert(schema.organization)
    .values({
      name: `${label} Personal`,
      slug: `focus-${Math.random().toString(36).slice(2, 9)}`,
      lifecycleState: 'active',
      isPersonal: true,
    })
    .returning({ id: schema.organization.id });
  if (!org) throw new Error('organization seed failed');
  await db
    .insert(schema.actor)
    .values({ organizationId: org.id, kind: 'human', userId, displayName: label });
  const app = appWithSession(weeklyFocus, fakeSession(userId, label, `${label}@example.com`));
  return { app, orgId: org.id, userId };
}

function request(
  app: ReturnType<typeof appWithSession>,
  path: string,
  method: 'PUT' | 'POST',
  body: unknown,
) {
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('weekly focus', () => {
  it('saves a workspace-specific outcome, accepts it, and records a person-confirmed check-in', async () => {
    const { app, orgId, userId } = await seed('FocusOwner');
    const initial = await app.request(`/?weekStartDate=${WEEK}`);
    expect(initial.status).toBe(200);
    expect(WeeklyFocusOut.parse(await initial.json()).accepted).toEqual([]);

    const draft = {
      objectives: [
        {
          id: 'outcome-1',
          organizationId: orgId,
          title: 'Prepare the trip',
          doneWhen: 'Tickets are booked',
        },
      ],
    };
    const saved = await request(app, '/draft', 'PUT', {
      weekStartDate: WEEK,
      expectedRevision: 0,
      draft,
    });
    expect(saved.status).toBe(200);
    expect(WeeklyFocusOut.parse(await saved.json()).draft).toEqual(draft);

    const accepted = await request(app, '/acceptances', 'POST', {
      weekStartDate: WEEK,
      expectedRevision: 1,
    });
    expect(accepted.status).toBe(200);
    const acceptedBody = WeeklyFocusOut.parse(await accepted.json());
    expect(acceptedBody.accepted).toHaveLength(1);
    expect(acceptedBody.accepted[0]?.focus).toEqual(draft);
    expect(acceptedBody.draft).toBeNull();

    const checked = await request(app, '/check-in', 'PUT', {
      weekStartDate: WEEK,
      expectedRevision: 2,
      objectiveId: 'outcome-1',
      status: 'on_track',
    });
    expect(checked.status).toBe(200);
    expect(WeeklyFocusOut.parse(await checked.json()).checkIns[0]?.status).toBe('on_track');

    const revisedDraft = {
      objectives: [{ ...draft.objectives[0], doneWhen: 'Tickets and hotel are booked' }],
    };
    const revised = await request(app, '/draft', 'PUT', {
      weekStartDate: WEEK,
      expectedRevision: 3,
      draft: revisedDraft,
    });
    expect(revised.status).toBe(200);
    const reaccepted = await request(app, '/acceptances', 'POST', {
      weekStartDate: WEEK,
      expectedRevision: 4,
    });
    expect(reaccepted.status).toBe(200);
    const reacceptedBody = WeeklyFocusOut.parse(await reaccepted.json());
    expect(reacceptedBody.accepted).toHaveLength(2);
    expect(reacceptedBody.accepted[0]?.focus).toEqual(draft);
    expect(reacceptedBody.accepted[1]?.focus).toEqual(revisedDraft);
    expect(reacceptedBody.checkIns).toEqual([]);

    const [person] = await db
      .select({ id: schema.hub.id })
      .from(schema.hub)
      .where(eq(schema.hub.userId, userId));
    if (!person) throw new Error('Hub seed failed');
    const [stored] = await db
      .select()
      .from(schema.weeklyFocusWeek)
      .where(eq(schema.weeklyFocusWeek.hubId, person.id));
    expect(stored?.accepted).toHaveLength(2);
  });

  it('rejects a stale draft and an outcome in a workspace the person cannot access', async () => {
    const owner = await seed('FocusOne');
    const other = await seed('FocusTwo');
    const ownDraft = {
      objectives: [
        {
          id: 'own',
          organizationId: owner.orgId,
          title: 'Run the event',
          doneWhen: 'Guests arrive',
        },
      ],
    };
    expect(
      (
        await request(owner.app, '/draft', 'PUT', {
          weekStartDate: '2026-11-09',
          expectedRevision: 2,
          draft: ownDraft,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(owner.app, '/draft', 'PUT', {
          weekStartDate: WEEK,
          expectedRevision: 0,
          draft: ownDraft,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(owner.app, '/draft', 'PUT', {
          weekStartDate: WEEK,
          expectedRevision: 0,
          draft: ownDraft,
        })
      ).status,
    ).toBe(409);
    const foreignDraft = {
      objectives: [{ ...ownDraft.objectives[0], organizationId: other.orgId }],
    };
    expect(
      (
        await request(owner.app, '/draft', 'PUT', {
          weekStartDate: WEEK,
          expectedRevision: 1,
          draft: foreignDraft,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(owner.app, '/acceptances', 'POST', {
          weekStartDate: WEEK,
          expectedRevision: 2,
        })
      ).status,
    ).toBe(409);
  });
});
