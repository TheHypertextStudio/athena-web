import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env['DATABASE_URL'] = 'pglite://memory://';
  process.env['APP_MODE'] = 'test';
  process.env['NODE_ENV'] = 'test';
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-test-secret-test-secret-0123456789';
  process.env['CRON_SECRET'] = 'test-cron-secret';
  process.env['SKIP_ENV_VALIDATION'] = '1';
  process.env['AGENT_MAX_TURNS'] = '8';
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

import type * as DbModule from '@docket/db';
import type * as AgentRuntimeModule from '@docket/athena/turn';
import { assertDefined } from '@docket/test-utils';

import type personalAthenaRouter from '../../src/routes/personal-athena';
import {
  createAssignment as createSeededAssignment,
  seedAssignmentWorkspace,
} from '../support/athena-assignment-fixtures';
import { appWithSession, fakeSession, getDb } from '../support/routes-harness';

const JSON_HEADERS = { 'content-type': 'application/json' };

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let personalAthena!: typeof personalAthenaRouter;

/** One quiet reply per turn, so a created assignment's first run finishes. */
async function* quietTurn(): AsyncIterable<AgentRuntimeModule.TurnEvent> {
  yield {
    type: 'turn_end',
    stopReason: 'end_turn',
    message: { role: 'assistant', content: [{ type: 'text', text: 'I am on it.' }] },
  };
}

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  personalAthena = (await import('../../src/routes/personal-athena')).default;
});

beforeEach(async () => {
  const { getContainer } = await import('../../src/container');
  vi.spyOn(getContainer().agentTurn, 'streamTurn').mockImplementation(quietTurn);
});

describe('repeating Athena assignments', () => {
  it('reads as completed once its only run ends, and active again when it repeats', async () => {
    const seedData = await seedAssignmentWorkspace(schema);
    const assignment = await createSeededAssignment(personalAthena, seedData);
    const app = appWithSession(personalAthena, fakeSession(seedData.userId));
    const read = async () =>
      (await (await app.request(`/assignments/${assignment.id}`)).json()) as {
        status: string;
        entityTitle: string;
        triggers: { id: string; scheduleMinutes: number | null }[];
      };
    await db
      .update(schema.agentSession)
      .set({ status: 'running' })
      .where(eq(schema.agentSession.id, assignment.activeSessionId));
    expect(await read()).toMatchObject({ status: 'active', entityTitle: 'Ship it', triggers: [] });

    await db
      .update(schema.agentSession)
      .set({ status: 'completed' })
      .where(eq(schema.agentSession.id, assignment.activeSessionId));
    expect(await read()).toMatchObject({ status: 'completed' });

    const repeating = async () =>
      (
        (await (await app.request('/assignments?repeating=true')).json()) as {
          items: { id: string }[];
        }
      ).items.map((item) => item.id);
    expect(await repeating()).toEqual([]);
    const created = await app.request(`/assignments/${assignment.id}/triggers`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ type: 'scheduled', scheduleMinutes: 1_440 }),
    });
    expect(created.status).toBe(201);
    expect(await read()).toMatchObject({
      status: 'active',
      triggers: [{ scheduleMinutes: 1_440 }],
    });
    expect(await repeating()).toEqual([assignment.id]);
  });

  it('lets a trigger start a paused assignment again', async () => {
    const seedData = await seedAssignmentWorkspace(schema);
    const assignment = await createSeededAssignment(personalAthena, seedData);
    const app = appWithSession(personalAthena, fakeSession(seedData.userId));
    const trigger = (await (
      await app.request(`/assignments/${assignment.id}/triggers`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ type: 'scheduled', scheduleMinutes: 60 }),
      })
    ).json()) as { id: string };
    await app.request(`/assignments/${assignment.id}`, {
      method: 'PATCH',
      headers: JSON_HEADERS,
      body: JSON.stringify({ status: 'paused' }),
    });
    await app.request(`/assignments/${assignment.id}/triggers/${trigger.id}`, {
      method: 'PATCH',
      headers: JSON_HEADERS,
      body: JSON.stringify({ enabled: true }),
    });
    const [stored] = await db
      .select()
      .from(schema.athenaAssignment)
      .where(eq(schema.athenaAssignment.id, assignment.id));
    expect(stored).toMatchObject({ status: 'active', pausedReason: null });
  });

  it('runs one full interval after a schedule changes or resumes', async () => {
    const seedData = await seedAssignmentWorkspace(schema);
    const assignment = await createSeededAssignment(personalAthena, seedData);
    const app = appWithSession(personalAthena, fakeSession(seedData.userId));
    const trigger = (await (
      await app.request(`/assignments/${assignment.id}/triggers`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ type: 'scheduled', scheduleMinutes: 60 }),
      })
    ).json()) as { id: string };
    const update = async (body: object) => {
      const response = await app.request(`/assignments/${assignment.id}/triggers/${trigger.id}`, {
        method: 'PATCH',
        headers: JSON_HEADERS,
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(200);
      return (await response.json()) as { nextRunAt: string; scheduleMinutes: number };
    };
    const minutesAway = (at: string) => (new Date(at).getTime() - Date.now()) / 60_000;

    const daily = await update({ scheduleMinutes: 1_440 });
    expect(daily.scheduleMinutes).toBe(1_440);
    expect(minutesAway(daily.nextRunAt)).toBeGreaterThan(1_435);

    await update({ enabled: false });
    await db
      .update(schema.athenaTrigger)
      .set({ nextRunAt: new Date('2026-01-01T00:00:00.000Z') })
      .where(eq(schema.athenaTrigger.id, trigger.id));
    expect(minutesAway((await update({ enabled: true })).nextRunAt)).toBeGreaterThan(1_435);

    const empty = await app.request(`/assignments/${assignment.id}/triggers/${trigger.id}`, {
      method: 'PATCH',
      headers: JSON_HEADERS,
      body: '{}',
    });
    expect(empty.status).toBeGreaterThanOrEqual(400);
  });

  it('refuses an interval on a trigger that runs on events', async () => {
    const seedData = await seedAssignmentWorkspace(schema);
    const assignment = await createSeededAssignment(personalAthena, seedData);
    const app = appWithSession(personalAthena, fakeSession(seedData.userId));
    const trigger = (await (
      await app.request(`/assignments/${assignment.id}/triggers`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ type: 'event', eventKinds: ['status_change'] }),
      })
    ).json()) as { id: string };
    const response = await app.request(`/assignments/${assignment.id}/triggers/${trigger.id}`, {
      method: 'PATCH',
      headers: JSON_HEADERS,
      body: JSON.stringify({ scheduleMinutes: 60 }),
    });
    expect(response.status).toBe(409);
  });

  it('shows each run on the work it is about and names the assignment on its latest run', async () => {
    const seedData = await seedAssignmentWorkspace(schema);
    const assignment = await createSeededAssignment(personalAthena, seedData);
    const { personalSummaryForSession } = await import('../../src/routes/me-athena/queries');
    const [session] = await db
      .select()
      .from(schema.agentSession)
      .where(eq(schema.agentSession.id, assignment.activeSessionId));
    const summary = await personalSummaryForSession(seedData.userId, assertDefined(session));
    expect(summary).toMatchObject({
      assignmentId: assignment.id,
      context: {
        workspaceId: seedData.orgId,
        source: { type: 'task', id: seedData.taskId, label: 'Ship it' },
      },
    });

    await db
      .update(schema.athenaAssignment)
      .set({ activeSessionId: null })
      .where(eq(schema.athenaAssignment.id, assignment.id));
    const older = await personalSummaryForSession(seedData.userId, assertDefined(session));
    expect(older.assignmentId).toBeUndefined();
    expect(older.context?.source).toMatchObject({ id: seedData.taskId });
  });
});
