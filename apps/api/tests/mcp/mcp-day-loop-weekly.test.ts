import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';

import type { McpContext } from '../../src/mcp/auth';
import type { registerTools as RegisterTools } from '../../src/mcp/tools';
import { getMigratedDb } from '../support/db';
import { seedDay } from '../support/seed-directive-day';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let registerTools!: typeof RegisterTools;

const DAY = '2026-10-06';
const NEXT_DAY = '2026-10-07';

beforeAll(async () => {
  schema = await getMigratedDb();
  db = schema.db;
  registerTools = (await import('../../src/mcp/tools')).registerTools;
});

const connections: { close(): Promise<void> }[] = [];

afterEach(async () => {
  while (connections.length > 0) await assertDefined(connections.pop()).close();
});

async function connect(ctx: McpContext): Promise<Client> {
  const server = new McpServer(
    { name: 'day-loop-weekly-test', version: '0.0.0' },
    { capabilities: { tools: {} } },
  );
  registerTools(server, ctx);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'c', version: '0.0.0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  connections.push({
    close: async () => {
      await client.close();
      await server.close();
    },
  });
  return client;
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<CallToolResult> {
  return (await client.callTool({ name, arguments: args })) as CallToolResult;
}

function structured(res: CallToolResult): Record<string, unknown> {
  expect(res.isError, JSON.stringify(res.content)).toBeFalsy();
  return JSON.parse((res.content[0] as { text: string }).text) as Record<string, unknown>;
}

function errorText(res: CallToolResult): string {
  expect(res.isError).toBe(true);
  return (res.content[0] as { text: string }).text;
}

function userCtx(userId: string, email: string, scopes: McpContext['scopes']): McpContext {
  return {
    principal: { kind: 'user', userId, userName: 'Ada', userEmail: email },
    scopes,
    clientId: null,
    clientName: null,
  };
}

async function seedHub() {
  const slug = `dlw-${Math.random().toString(36).slice(2, 10)}`;
  const [org] = await db
    .insert(schema.organization)
    .values({ name: slug, slug, lifecycleState: 'active' })
    .returning({ id: schema.organization.id });
  const orgId = assertDefined(org).id;
  const email = `${slug}@e.com`;
  const [user] = await db
    .insert(schema.user)
    .values({ name: 'Ada', email })
    .returning({ id: schema.user.id });
  const userId = assertDefined(user).id;
  const [hub] = await db.insert(schema.hub).values({ userId }).returning({ id: schema.hub.id });
  const hubId = assertDefined(hub).id;
  const [role] = await db
    .insert(schema.role)
    .values({
      organizationId: orgId,
      key: 'owner',
      name: 'Owner',
      capabilities: ['view', 'contribute', 'assign', 'manage'],
    })
    .returning({ id: schema.role.id });
  await db.insert(schema.actor).values({
    organizationId: orgId,
    kind: 'human',
    displayName: 'Ada',
    userId,
    roleId: assertDefined(role).id,
  });
  return {
    orgId,
    userId,
    hubId,
    email,
    ctx: userCtx(userId, email, ['work:read', 'work:write']),
  };
}

describe('MCP day_loop, weekly_plan, plans, and canonical plan_day coverage', () => {
  it('covers day_loop unplanned, ready, decide, check-in, reorganize, and review flows', async () => {
    const unplanned = await seedDay('McpDayLoopUnplanned', { plan: false });
    const unplannedRw = await connect(
      userCtx(unplanned.userId, 'McpDayLoopUnplanned@example.com', ['work:read', 'work:write']),
    );

    const defaultStart = structured(
      await call(unplannedRw, 'day_loop', { action: 'day_start_read' }),
    );
    expect(defaultStart['readiness']).toBeDefined();

    const notReadyAck = structured(
      await call(unplannedRw, 'day_loop', { action: 'day_start_acknowledge', date: DAY }),
    );
    expect(notReadyAck['fired']).toBe(false);
    expect(notReadyAck['acknowledgedAt']).toBeNull();

    const planned = await seedDay('McpDayLoopPlanned');
    const rw = await connect(
      userCtx(planned.userId, 'McpDayLoopPlanned@example.com', ['work:read', 'work:write']),
    );

    const [layer] = await db
      .select({ id: schema.calendarLayer.id })
      .from(schema.calendarLayer)
      .where(eq(schema.calendarLayer.userId, planned.userId))
      .limit(1);
    const handPlaced = assertDefined(
      (
        await db
          .insert(schema.calendarItem)
          .values({
            userId: planned.userId,
            layerId: assertDefined(layer).id,
            connectionId: null,
            kind: 'native_block',
            provider: 'docket',
            status: 'confirmed',
            syncState: 'clean',
            title: 'Coffee with Sam',
            startsAt: new Date(`${DAY}T18:00:00.000Z`),
            endsAt: new Date(`${DAY}T19:00:00.000Z`),
            origin: 'user',
          })
          .returning({ id: schema.calendarItem.id })
      )[0],
    ).id;

    // day_start_decide error paths: missing proposal and non-deferable hand-placed block.
    expect(
      errorText(
        await call(rw, 'day_loop', {
          action: 'day_start_decide',
          date: DAY,
          key: 'missing-key',
          decision: 'keep',
        }),
      ),
    ).toContain('not_found');
    expect(
      errorText(
        await call(rw, 'day_loop', {
          action: 'day_start_decide',
          date: DAY,
          key: handPlaced,
          decision: 'defer',
          deferTo: NEXT_DAY,
        }),
      ),
    ).toBeTruthy();

    const startRead = structured(
      await call(rw, 'day_loop', { action: 'day_start_read', date: DAY }),
    );
    const proposals =
      (startRead['proposals'] as { key: string; deferable: boolean }[] | undefined) ?? [];
    const autoProposal = proposals.find((p) => p.deferable);
    expect(autoProposal).toBeDefined();
    structured(
      await call(rw, 'day_loop', {
        action: 'day_start_decide',
        date: DAY,
        key: assertDefined(autoProposal).key,
        decision: 'keep',
      }),
    );

    const readyAck = structured(
      await call(rw, 'day_loop', { action: 'day_start_acknowledge', date: DAY }),
    );
    expect(readyAck['readiness']).toBe('ready');
    expect(readyAck['acknowledgedAt']).toBeTruthy();

    // Check-ins: read, missing checkInId validation, not_found, respond with and without note.
    const checkIns = structured(
      await call(rw, 'day_loop', { action: 'check_ins_read', date: DAY }),
    );
    const ciItems = (checkIns['items'] as { id: string }[] | undefined) ?? [];
    expect(ciItems.length).toBeGreaterThan(0);

    expect(
      errorText(
        await call(rw, 'day_loop', { action: 'check_in_respond', date: DAY, response: 'on_track' }),
      ),
    ).toBeTruthy();
    expect(
      errorText(
        await call(rw, 'day_loop', {
          action: 'check_in_respond',
          date: DAY,
          checkInId: 'missing-ci',
          response: 'on_track',
        }),
      ),
    ).toContain('not_found');

    const answered = structured(
      await call(rw, 'day_loop', {
        action: 'check_in_respond',
        date: DAY,
        checkInId: assertDefined(ciItems[0]).id,
        response: 'behind',
        note: 'Running ten minutes over',
      }),
    );
    expect(Array.isArray(answered['items'])).toBe(true);
    if (ciItems[1]) {
      structured(
        await call(rw, 'day_loop', {
          action: 'check_in_respond',
          date: DAY,
          checkInId: ciItems[1].id,
          response: 'done',
        }),
      );
    }

    // Reorganize remaining day.
    const reorganized = structured(await call(rw, 'day_loop', { action: 'reorganize', date: DAY }));
    expect(reorganized['date']).toBe(DAY);
    expect(reorganized['reorganizedAt']).toBeTruthy();

    // Review: read, error paths, dispose items, answer prompts, confirm tomorrow.
    const review = structured(await call(rw, 'day_loop', { action: 'review_read', date: DAY }));
    expect(
      errorText(
        await call(rw, 'day_loop', {
          action: 'review_disposition',
          date: DAY,
          key: 'missing-item',
          disposition: 'completed',
        }),
      ),
    ).toContain('not_found');
    expect(
      errorText(
        await call(rw, 'day_loop', {
          action: 'review_confirm_tomorrow',
          date: DAY,
          acceptedKeys: [],
        }),
      ),
    ).toBeTruthy();

    const reviewItems = (review['items'] as { key: string }[] | undefined) ?? [];
    for (const [index, item] of reviewItems.entries()) {
      structured(
        await call(rw, 'day_loop', {
          action: 'review_disposition',
          date: DAY,
          key: item.key,
          ...(index === 0
            ? { disposition: 'completed' }
            : { disposition: 'rescheduled', rescheduledTo: NEXT_DAY, reason: 'Carry over' }),
        }),
      );
    }
    for (const key of ['what_moved', 'what_blocked', 'what_changes_tomorrow']) {
      structured(
        await call(rw, 'day_loop', {
          action: 'review_answer',
          date: DAY,
          key,
          answer: `Finished ${key}`,
        }),
      );
    }
    const afterReflection = structured(
      await call(rw, 'day_loop', { action: 'review_read', date: DAY }),
    );
    const tomorrowKeys = (
      (afterReflection['tomorrowProposals'] as { key: string }[] | undefined) ?? []
    ).map((p) => p.key);
    const confirmedReview = structured(
      await call(rw, 'day_loop', {
        action: 'review_confirm_tomorrow',
        date: DAY,
        acceptedKeys: tomorrowKeys,
      }),
    );
    expect(confirmedReview['tomorrowConfirmedAt']).toBeTruthy();
  });

  it('covers weekly_plan focus, preferences, and scheduling actions', async () => {
    const s = await seedHub();
    const rw = await connect(s.ctx);
    const ro = await connect({ ...s.ctx, scopes: ['work:read'] });
    const weekStartDate = '2026-10-05';

    expect(errorText(await call(ro, 'weekly_plan', { action: 'focus_read' }))).toBeTruthy();
    expect(errorText(await call(rw, 'weekly_plan', { action: 'preferences_update' }))).toBeTruthy();

    const initial = structured(
      await call(ro, 'weekly_plan', { action: 'focus_read', weekStartDate }),
    );
    expect(initial['revision']).toBe(0);

    const drafted = structured(
      await call(rw, 'weekly_plan', {
        action: 'focus_save_draft',
        weekStartDate,
        expectedRevision: 0,
        draft: {
          objectives: [
            {
              id: 'obj-1',
              organizationId: s.orgId,
              title: 'Ship launch gate',
              doneWhen: 'Production matches main',
            },
          ],
        },
      }),
    );
    const draftRev = drafted['revision'] as number;
    expect(draftRev).toBe(1);

    const accepted = structured(
      await call(rw, 'weekly_plan', {
        action: 'focus_accept',
        weekStartDate,
        expectedRevision: draftRev,
      }),
    );
    const acceptedRev = accepted['revision'] as number;
    expect(acceptedRev).toBe(2);

    const checked = structured(
      await call(rw, 'weekly_plan', {
        action: 'focus_check_in',
        weekStartDate,
        expectedRevision: acceptedRev,
        objectiveId: 'obj-1',
        status: 'on_track',
      }),
    );
    expect(checked['checkIns']).toBeDefined();

    const updatedPrefs = structured(
      await call(rw, 'weekly_plan', {
        action: 'preferences_update',
        preferences: {
          timezone: 'America/Los_Angeles',
          windows: [
            {
              weekday: 1,
              startMinute: 540,
              endMinute: 720,
              kind: 'desk',
              label: 'Morning focus',
            },
          ],
          commitments: [
            {
              shape: 'deep_writing',
              title: 'Write launch notes',
              organizationId: null,
              taskId: null,
              sessionsPerWeek: 3,
              minutesPerSession: 120,
              location: null,
              attendees: [],
              active: true,
            },
          ],
        },
      }),
    );
    expect(updatedPrefs['timezone']).toBe('America/Los_Angeles');

    const readPrefs = structured(await call(ro, 'weekly_plan', { action: 'preferences_read' }));
    expect(readPrefs['timezone']).toBe('America/Los_Angeles');

    const readSched = structured(await call(ro, 'weekly_plan', { action: 'schedule_read' }));
    expect(Array.isArray(readSched['blocks'])).toBe(true);

    const dryGen = structured(
      await call(ro, 'weekly_plan', {
        action: 'schedule_generate',
        weekStartDate,
        dryRun: true,
      }),
    );
    expect(dryGen['dryRun']).toBe(true);

    const realGen = structured(
      await call(rw, 'weekly_plan', {
        action: 'schedule_generate',
        weekStartDate,
        dryRun: false,
        replaceExisting: true,
      }),
    );
    expect(realGen['weekStartDate']).toBe(weekStartDate);
  });

  it('covers plans archive validation and canonical plan_day error branches', async () => {
    const s = await seedHub();
    const rw = await connect(s.ctx);
    const agent = await connect({
      ...s.ctx,
      principal: {
        kind: 'agent',
        agentId: '01AGENT0000000000000000000',
        agentActorId: '01AGENT0000000000000000000',
        orgId: s.orgId,
        displayName: 'Bot',
      },
    });
    const date = '2026-10-06';

    expect(errorText(await call(agent, 'plans', { action: 'list' }))).toContain('not_found');
    expect(errorText(await call(rw, 'plans', { action: 'archive' }))).toContain('not_found');

    expect(
      errorText(
        await call(rw, 'plan_day', {
          mode: 'propose',
          date,
          draft: {
            date: NEXT_DAY,
            finishAt: `${NEXT_DAY}T17:00:00.000Z`,
            mainTaskId: null,
            tasks: [],
            sessions: [],
          },
        }),
      ),
    ).toBeTruthy();
    expect(errorText(await call(rw, 'plan_day', { mode: 'save_draft', date }))).toBeTruthy();
    expect(errorText(await call(rw, 'plan_day', { mode: 'defer', date }))).toBeTruthy();
    expect(errorText(await call(rw, 'plan_day', { mode: 'undo_defer', date }))).toBeTruthy();
    const readRes = structured(await call(rw, 'plan_day', { mode: 'read', date }));
    expect(readRes['applied']).toBe(0);
  });
});
