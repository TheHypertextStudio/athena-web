import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';

import { accessForRequest } from '../../src/auth/rest-access-policy';
import { buildAppContainer } from '../../src/container';
import type { AppEnv } from '../../src/context';
import type directiveRouter from '../../src/routes/schedule-week-directive';
import { getDayBoundaryPort, setDayBoundaryPort } from '../../src/services/boundary/registry';
import {
  appWithActor,
  fakeSession,
  getDb,
  seedBaseOrg,
  seedUserWithHub,
} from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let directive!: typeof directiveRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  directive = (await import('../../src/routes/schedule-week-directive')).default;
});

describe('Slice 4.5 — day-boundary MCP adapter, REST OAuth policies, and extension requests', () => {
  it('registers MCP day-boundary port when DAY_BOUNDARY_MCP_URL is configured', () => {
    const previous = getDayBoundaryPort();
    try {
      setDayBoundaryPort(null);
      buildAppContainer({
        APP_MODE: 'production',
        DAY_BOUNDARY_MCP_URL: 'https://curfew.example.test/mcp',
      });
      expect(getDayBoundaryPort()).not.toBeNull();
    } finally {
      setDayBoundaryPort(previous);
    }
  });

  it('serves GET /v1/directive/extension-requests from recorded requests', async () => {
    const { orgId } = await seedBaseOrg(db, schema, true);
    const userId = await seedUserWithHub(db, schema, 'ExtReq');
    const [hubRow] = await db
      .select({ id: schema.hub.id })
      .from(schema.hub)
      .where(eq(schema.hub.userId, userId))
      .limit(1);
    const hubId = assertDefined(hubRow).id;

    await db.insert(schema.dayBoundaryExtensionRequest).values({
      hubId,
      date: '2026-11-26',
      deadlineKey: 'evening_lock',
      requestedMinutes: 30,
      reason: 'Finish quarterly review',
      state: 'submitted',
    });

    const app = appWithActor(directive, orgId, ['view'], undefined, fakeSession(userId));
    const res = await app.request('/extension-requests?date=2026-11-26');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: { date: string; requestedMinutes: number; state: string }[];
    };
    expect(
      body.items.some(
        (item) =>
          item.date === '2026-11-26' && item.requestedMinutes === 30 && item.state === 'submitted',
      ),
    ).toBe(true);
  });

  it('matches parameterized REST route patterns against REST_OPERATION_ACCESS', async () => {
    const probeApp = new Hono<AppEnv>();
    let taskReadAccess: unknown;
    let taskWriteAccess: unknown;
    let shareTokenAccess: unknown;

    probeApp.get('/v1/orgs/:orgId/tasks/:id', (c) => {
      taskReadAccess = accessForRequest(c);
      return c.text('ok');
    });
    probeApp.patch('/v1/orgs/:orgId/tasks/:id', (c) => {
      taskWriteAccess = accessForRequest(c);
      return c.text('ok');
    });
    probeApp.post('/v1/orgs/:orgId/time/share-tokens', (c) => {
      shareTokenAccess = accessForRequest(c);
      return c.text('ok');
    });

    await probeApp.request('/v1/orgs/org-1/tasks/task-1');
    await probeApp.request('/v1/orgs/org-1/tasks/task-1', { method: 'PATCH' });
    await probeApp.request('/v1/orgs/org-1/time/share-tokens', { method: 'POST' });

    expect(taskReadAccess).toEqual({ kind: 'session-or-oauth', scopes: ['work:read'] });
    expect(taskWriteAccess).toEqual({ kind: 'session-or-oauth', scopes: ['work:write'] });
    expect(shareTokenAccess).toEqual({ kind: 'session-only' });
  });
});
