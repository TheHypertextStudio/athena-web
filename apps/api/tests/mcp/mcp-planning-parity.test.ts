import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';

import type { McpContext } from '../../src/mcp/auth';
import type { registerResources as RegisterResources } from '../../src/mcp/resources';
import type { registerTools as RegisterTools } from '../../src/mcp/tools';
import { getMigratedDb } from '../support/db';
import { seedInitiative, seedStatuses, type StatusIdLookup } from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let registerTools!: typeof RegisterTools;
let registerResources!: typeof RegisterResources;

beforeAll(async () => {
  schema = await getMigratedDb();
  db = schema.db;
  registerTools = (await import('../../src/mcp/tools')).registerTools;
  registerResources = (await import('../../src/mcp/resources')).registerResources;
});

const connections: { close(): Promise<void> }[] = [];

afterEach(async () => {
  while (connections.length > 0) await assertDefined(connections.pop()).close();
});

async function connect(ctx: McpContext): Promise<Client> {
  const server = new McpServer(
    { name: 'parity-test', version: '0.0.0' },
    { capabilities: { tools: {}, resources: {} } },
  );
  registerTools(server, ctx);
  registerResources(server, ctx);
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

interface Seed {
  orgId: string;
  userId: string;
  actorId: string;
  agentActorId: string;
  teamId: string;
  cycleId: string;
  email: string;
  statusId: StatusIdLookup;
  ctx: McpContext;
}

async function seedOrg(): Promise<Seed> {
  const slug = `mp-${Math.random().toString(36).slice(2, 10)}`;
  const [org] = await db
    .insert(schema.organization)
    .values({ name: slug, slug, lifecycleState: 'active' })
    .returning({ id: schema.organization.id });
  const orgId = assertDefined(org).id;
  const statusId = await seedStatuses(db, schema, orgId);
  const [role] = await db
    .insert(schema.role)
    .values({
      organizationId: orgId,
      key: 'seeded',
      name: 'Seeded',
      capabilities: ['view', 'contribute', 'assign', 'manage'],
    })
    .returning({ id: schema.role.id });
  const email = `${slug}@e.com`;
  const [user] = await db
    .insert(schema.user)
    .values({ name: 'Ada', email })
    .returning({ id: schema.user.id });
  const userId = assertDefined(user).id;
  await db.insert(schema.hub).values({ userId });
  const [human] = await db
    .insert(schema.actor)
    .values({
      organizationId: orgId,
      kind: 'human',
      displayName: 'Ada',
      userId,
      roleId: assertDefined(role).id,
    })
    .returning({ id: schema.actor.id });
  const actorId = assertDefined(human).id;
  const [bot] = await db
    .insert(schema.actor)
    .values({
      organizationId: orgId,
      kind: 'agent',
      displayName: 'Helper Bot',
      roleId: assertDefined(role).id,
      status: 'active',
    })
    .returning({ id: schema.actor.id });
  const agentActorId = assertDefined(bot).id;
  await db.insert(schema.grant).values({
    organizationId: orgId,
    subjectKind: 'role',
    subjectId: assertDefined(role).id,
    resourceKind: 'organization',
    resourceId: orgId,
    capabilities: ['view', 'contribute', 'assign', 'manage'],
    effect: 'allow',
  });
  const [team] = await db
    .insert(schema.team)
    .values({ organizationId: orgId, name: 'Product', key: `P${slug.slice(-3).toUpperCase()}` })
    .returning({ id: schema.team.id });
  const teamId = assertDefined(team).id;
  await db.insert(schema.teamMember).values({ organizationId: orgId, teamId, actorId });
  const now = new Date();
  const ends = new Date(now.getTime() + 14 * 86_400_000);
  const [cy] = await db
    .insert(schema.cycle)
    .values({
      organizationId: orgId,
      teamId,
      number: 1,
      name: 'Sprint 1',
      startsAt: now,
      endsAt: ends,
      status: 'active',
      createdBy: actorId,
    })
    .returning({ id: schema.cycle.id });
  const cycleId = assertDefined(cy).id;
  return {
    orgId,
    userId,
    actorId,
    agentActorId,
    teamId,
    cycleId,
    email,
    statusId,
    ctx: {
      principal: { kind: 'user', userId, userName: 'Ada', userEmail: email },
      scopes: ['work:read', 'work:write', 'agents:run', 'connectors:link'],
    },
  };
}

describe('MCP planning parity', () => {
  it('round-trips new node kinds, fields, edges, checks, and metadata via plan_start/read/draft/commit', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    const started = structured(await call(client, 'plan_start', { orgId: s.orgId }));
    expect(started['organizationId']).toBe(s.orgId);
    expect(started['existingTruncated']).toBe(false);
    expect(started['objects']).toEqual({});
    const people = started['people'] as { actorId: string; kind: string }[];
    expect(people.some((p) => p.actorId === s.actorId && p.kind === 'human')).toBe(true);
    expect(people.some((p) => p.actorId === s.agentActorId && p.kind === 'agent')).toBe(true);
    const templates = started['templates'] as {
      publicationState?: string;
      scope?: string;
    }[];
    if (templates[0]) {
      expect(templates[0].publicationState).toBeDefined();
      expect(templates[0].scope).toBeDefined();
    }

    const planId = String(started['planId']);
    const drafted = structured(
      await call(client, 'plan_draft', {
        planId,
        revision: Number(started['revision']),
        ops: [
          {
            op: 'upsert_node',
            node: {
              ref: 'i1',
              kind: 'initiative',
              fields: { title: 'Parent Init', priority: 'high' },
            },
          },
          {
            op: 'upsert_node',
            node: { ref: 'i2', kind: 'initiative', fields: { title: 'Child Init' } },
          },
          {
            op: 'upsert_node',
            node: {
              ref: 'prog',
              kind: 'program',
              parentRef: null,
              initiativeRefs: ['i1', 'i2'],
              fields: { title: 'Ongoing Ops', teamId: s.teamId, updateCadence: 'weekly' },
            },
          },
          {
            op: 'upsert_node',
            node: {
              ref: 'p1',
              kind: 'project',
              parentRef: 'prog',
              fields: {
                title: 'Launch Project',
                teamId: s.teamId,
                startDate: '2026-06-01',
                startDateResolution: 'month',
                targetDate: '2026-06-30',
                targetDateResolution: 'quarter',
                priority: 'high',
              },
            },
          },
          {
            op: 'upsert_node',
            node: {
              ref: 'm1',
              kind: 'milestone',
              parentRef: 'p1',
              fields: { title: 'Alpha Ready', targetDate: '2026-06-15', sort: 0 },
            },
          },
          {
            op: 'upsert_node',
            node: {
              ref: 't1',
              kind: 'task',
              parentRef: 'p1',
              fields: {
                title: 'Build API',
                summary: 'Expose parity endpoints',
                description: '',
                teamId: s.teamId,
                delegateId: s.agentActorId,
                cycleId: s.cycleId,
                milestoneRef: 'm1',
                startDate: '2026-06-02',
                dueDate: '2026-06-10',
                estimate: 3,
                estimateMinutes: 120,
              },
            },
          },
          {
            op: 'upsert_node',
            node: {
              ref: 't2',
              kind: 'task',
              parentRef: 'p1',
              fields: { title: 'Write Docs', teamId: s.teamId },
            },
          },
          { op: 'add_edge', fromRef: 't1', toRef: 't2', kind: 'relates_to' },
          { op: 'add_edge', fromRef: 'i2', toRef: 'i1', kind: 'nested_under' },
          {
            op: 'set_checks',
            ref: 't1',
            checks: [{ field: 'dueDate', note: 'Confirm June 10 deadline' }],
          },
        ],
      }),
    );
    expect(drafted['counts']).toEqual({
      initiatives: 2,
      programs: 1,
      milestones: 1,
      projects: 1,
      tasks: 2,
      draft: 7,
    });

    const committed = structured(
      await call(client, 'plan_commit', {
        planId,
        refs: ['i1', 'i2', 'prog', 'p1', 'm1', 't1', 't2'],
        withoutTemplateReasons: {
          i1: 'Freeform test initiative',
          i2: 'Freeform child initiative',
          prog: 'Freeform program',
          p1: 'Freeform project',
          t1: 'Freeform task with empty description',
          t2: 'Freeform sibling task',
        },
      }),
    );
    expect(committed['createdCounts']).toEqual({
      initiatives: 2,
      programs: 1,
      projects: 1,
      milestones: 1,
      tasks: 2,
      subtasks: 0,
    });

    const [createdTask] = await db
      .select()
      .from(schema.task)
      .where(and(eq(schema.task.organizationId, s.orgId), eq(schema.task.title, 'Build API')));
    expect(createdTask).toBeDefined();
    expect(assertDefined(createdTask).summary).toBe('Expose parity endpoints');
    expect(assertDefined(createdTask).delegateId).toBe(s.agentActorId);
    expect(assertDefined(createdTask).cycleId).toBe(s.cycleId);
    expect(assertDefined(createdTask).estimate).toBe(3);
    expect(assertDefined(createdTask).estimateMinutes).toBe(120);
    expect(assertDefined(createdTask).startDate?.toISOString().slice(0, 10)).toBe('2026-06-02');
    expect(assertDefined(createdTask).milestoneId).toBeTruthy();

    const [createdProj] = await db
      .select()
      .from(schema.project)
      .where(
        and(eq(schema.project.organizationId, s.orgId), eq(schema.project.name, 'Launch Project')),
      );
    expect(assertDefined(createdProj).startDate?.toISOString().slice(0, 10)).toBe('2026-06-01');
    expect(assertDefined(createdProj).startDateResolution).toBe('month');
    expect(assertDefined(createdProj).targetDateResolution).toBe('quarter');
    expect(assertDefined(createdProj).priority).toBe('high');

    const related = await db
      .select()
      .from(schema.taskRelatedTask)
      .where(eq(schema.taskRelatedTask.organizationId, s.orgId));
    expect(related).toHaveLength(1);

    const hierarchy = await db
      .select()
      .from(schema.initiativeHierarchyLink)
      .where(eq(schema.initiativeHierarchyLink.contextOrganizationId, s.orgId));
    expect(hierarchy).toHaveLength(1);

    const progLinks = await db
      .select()
      .from(schema.initiativeProgram)
      .where(eq(schema.initiativeProgram.organizationId, s.orgId));
    expect(progLinks).toHaveLength(2);

    const readAfter = structured(await call(client, 'plan_read', { planId }));
    expect(
      Object.keys(readAfter['objects'] as Record<string, unknown>).length,
    ).toBeGreaterThanOrEqual(7);
  });

  it('keeps a rooted plan active after set_title with zero drafts, and supports plans list/archive with scope checks', async () => {
    const s = await seedOrg();
    const init = await seedInitiative(db, schema, s.statusId, {
      organizationId: s.orgId,
      name: 'Root Init',
    });
    const rw = await connect(s.ctx);
    const ro = await connect({ ...s.ctx, scopes: ['work:read'] });

    const started = structured(
      await call(rw, 'plan_start', { orgId: s.orgId, initiative: init.id }),
    );
    const planId = String(started['planId']);
    const titled = structured(
      await call(rw, 'plan_draft', {
        planId,
        revision: Number(started['revision']),
        ops: [{ op: 'set_title', title: 'Renamed Root Plan' }],
      }),
    );
    expect(titled['counts']).toMatchObject({ draft: 0 });
    const [row] = await db.select().from(schema.planDraft).where(eq(schema.planDraft.id, planId));
    expect(assertDefined(row).status).toBe('active');

    const listed = structured(await call(ro, 'plans', { action: 'list' }));
    expect((listed['plans'] as { planId: string }[]).some((p) => p.planId === planId)).toBe(true);

    const denied = await call(ro, 'plans', { action: 'archive', planId });
    expect(errorText(denied)).toContain('work:write');

    const archived = structured(await call(rw, 'plans', { action: 'archive', planId }));
    expect((archived['archived'] as { status: string }).status).toBe('archived');
  });

  it('exposes org statuses, team cycles, and define_labels list under work:read', async () => {
    const s = await seedOrg();
    const rw = await connect(s.ctx);
    structured(
      await call(rw, 'define_labels', {
        orgId: s.orgId,
        groups: [{ name: 'Area' }],
        labels: [{ name: 'Backend', group: 'Area' }],
      }),
    );

    const ro = await connect({ ...s.ctx, scopes: ['work:read'] });
    const orgRes = await ro.readResource({ uri: `docket://${s.orgId}/org/${s.orgId}` });
    const orgJson = JSON.parse((orgRes.contents[0] as { text: string }).text) as {
      statuses: { initiative: unknown[]; program: unknown[]; project: unknown[] };
    };
    expect(orgJson.statuses.project.length).toBeGreaterThan(0);

    const teamRes = await ro.readResource({ uri: `docket://${s.orgId}/team/${s.teamId}` });
    const teamJson = JSON.parse((teamRes.contents[0] as { text: string }).text) as {
      cycles: { current: { id: string } | null; upcoming: unknown[] };
    };
    expect(teamJson.cycles.current?.id).toBe(s.cycleId);

    const labels = structured(await call(ro, 'define_labels', { orgId: s.orgId, action: 'list' }));
    expect((labels['groups'] as { name: string }[]).some((g) => g.name === 'Area')).toBe(true);
    expect((labels['labels'] as { name: string }[]).some((l) => l.name === 'Backend')).toBe(true);

    const writeDenied = await call(ro, 'define_labels', {
      orgId: s.orgId,
      labels: [{ name: 'Nope' }],
    });
    expect(errorText(writeDenied)).toContain('work:write');
  });

  it('unifies plan_day canonical lifecycle, refuses legacy edits on accepted days, and gates weekly_plan/day_loop scopes', async () => {
    const s = await seedOrg();
    const [taskRow] = await db
      .insert(schema.task)
      .values({
        organizationId: s.orgId,
        teamId: s.teamId,
        title: 'Plan Task',
        state: 'todo',
        statusId: s.statusId('task', 'todo'),
        estimateMinutes: 60,
        createdBy: s.actorId,
      })
      .returning({ id: schema.task.id });
    const taskId = assertDefined(taskRow).id;
    const rw = await connect(s.ctx);
    const ro = await connect({ ...s.ctx, scopes: ['work:read'] });
    const date = '2026-06-08';

    const proposed = structured(
      await call(rw, 'plan_day', { mode: 'propose', date, availableHours: 1 }),
    );
    expect(proposed['proposal']).toBeDefined();

    const saved = structured(
      await call(rw, 'plan_day', {
        mode: 'save_draft',
        date,
        expectedRevision: 0,
        draft: {
          date,
          finishAt: `${date}T17:00:00.000Z`,
          mainTaskId: taskId,
          tasks: [
            {
              taskId,
              organizationId: s.orgId,
              plannedMinutes: 60,
              sort: 0,
              selectionSource: 'explicit',
              durationSource: 'estimate',
              durationResolved: true,
            },
          ],
          sessions: [],
        },
      }),
    );
    const rev = (saved['day'] as { revision: number }).revision;
    expect(rev).toBe(1);

    const confirmed = structured(
      await call(rw, 'plan_day', { mode: 'confirm', date, expectedRevision: rev }),
    );
    expect((confirmed['day'] as { accepted: unknown }).accepted).toBeTruthy();

    const legacyBlocked = await call(rw, 'plan_day', {
      orgId: s.orgId,
      date,
      edits: [{ action: 'add', taskId }],
    });
    expect(errorText(legacyBlocked)).toContain('accepted_plan_requires_revision');

    const deferRes = structured(
      await call(rw, 'plan_day', {
        mode: 'defer',
        date,
        defer: { taskId, organizationId: s.orgId, targetDate: '2026-06-09' },
      }),
    );
    expect((deferRes['deferral'] as { targetDate: string }).targetDate).toBe('2026-06-09');
    structured(await call(rw, 'plan_day', { mode: 'undo_defer', date, defer: { taskId } }));

    // weekly_plan + day_loop scope checks
    structured(await call(ro, 'weekly_plan', { action: 'preferences_read' }));
    expect(
      errorText(
        await call(ro, 'weekly_plan', {
          action: 'focus_save_draft',
          weekStartDate: '2026-06-08',
          expectedRevision: 0,
          draft: { objectives: [] },
        }),
      ),
    ).toContain('work:write');
    structured(await call(ro, 'day_loop', { action: 'day_start_read', date }));
    expect(
      errorText(await call(ro, 'day_loop', { action: 'day_start_acknowledge', date })),
    ).toContain('work:write');
  });
});
