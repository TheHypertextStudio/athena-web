import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { and, eq } from 'drizzle-orm';
import { beforeAll, afterEach, describe, expect, it } from 'vitest';
import type { registerWorkGraphTool as RegisterGraph } from '../../src/mcp/work-graph-tool';
import type { registerViewPlanTools as RegisterViews } from '../../src/mcp/view-plan-tools';
import type { registerApps as RegisterApps } from '../../src/mcp/apps';
import type * as DbModule from '@docket/db';
import { getMigratedDb } from '../support/db';
import { seedMcpSurfaceOrg } from './mcp-surface-fixtures';
import { resetAuthMocks } from '../support/auth-mock';
import { WORK_GRAPH_META_KEY, type WorkGraphCardData } from '@docket/work-graph/card-data';
import type { WorkGraphAnswer } from '../../src/work-graph/contract';

let schema: typeof DbModule;
let register: typeof RegisterGraph;
let apps: typeof RegisterApps;
let views: typeof RegisterViews;
const open: (() => Promise<void>)[] = [];
beforeAll(async () => {
  schema = await getMigratedDb();
  register = (await import('../../src/mcp/work-graph-tool')).registerWorkGraphTool;
  apps = (await import('../../src/mcp/apps')).registerApps;
  views = (await import('../../src/mcp/view-plan-tools')).registerViewPlanTools;
});
afterEach(async () => {
  resetAuthMocks();
  await Promise.all(open.splice(0).map((close) => close()));
});
async function seedGraph() {
  const s = await seedMcpSurfaceOrg(schema.db, schema, ['view']);
  await schema.db
    .update(schema.task)
    .set({ projectId: s.projectId })
    .where(eq(schema.task.id, s.taskId));
  await schema.db
    .insert(schema.taskDependency)
    .values({ organizationId: s.orgId, blockingTaskId: s.task2Id, blockedTaskId: s.taskId });
  const server = new McpServer(
    { name: 'graph-test', version: '1' },
    { capabilities: { tools: {}, resources: {} } },
  );
  register(server, s.ctx);
  views(server, s.ctx);
  apps(server);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  open.push(async () => {
    await client.close();
    await server.close();
  });
  return { ...s, client };
}
type Seed = Awaited<ReturnType<typeof seedGraph>>;

/** Call the tool and give back what the assistant reads and what the card is sent. */
async function view(s: Seed, args: Record<string, unknown>) {
  const result = await s.client.callTool({ name: 'view_work_graph', arguments: args });
  return {
    result,
    text: JSON.stringify(result),
    answer: result.structuredContent as WorkGraphAnswer,
    card: result._meta?.[WORK_GRAPH_META_KEY] as WorkGraphCardData,
  };
}

/** Put the caller of one seed in another seed's workspace too. */
async function joinWorkspace(user: Seed, other: Seed) {
  await schema.db
    .update(schema.actor)
    .set({ userId: user.userId })
    .where(eq(schema.actor.id, other.actorId));
}

describe('view_work_graph', () => {
  it('is read-only and opens the graph card', async () => {
    const s = await seedGraph();
    const tool = (await s.client.listTools()).tools.find((t) => t.name === 'view_work_graph');
    expect(tool?.annotations?.readOnlyHint).toBe(true);
    expect(tool?._meta?.['ui']).toMatchObject({ resourceUri: 'ui://docket/work-graph' });
    const page = await s.client.readResource({ uri: 'ui://docket/work-graph' });
    expect(JSON.stringify(page.contents)).toContain('docketGraph');
  });

  it('finds work by the words a person uses, and shows what blocks it from outside', async () => {
    const s = await seedGraph();
    await schema.db
      .update(schema.project)
      .set({ name: 'Launch Lantern' })
      .where(eq(schema.project.id, s.projectId));
    const { result, answer, card } = await view(s, { about: 'launching Lantern' });
    expect(result.isError).not.toBe(true);
    expect(answer.about).toMatchObject({ kind: 'project', id: s.projectId });
    expect(answer.counts).toMatchObject({ remaining: 1, blocked: 1, ready: 0 });
    expect(answer.blocked).toEqual([{ id: s.taskId, title: 'Ship', blockedBy: ['Ship 2'] }]);
    expect(card.holds).toBe('all');
    expect(card.waiting).toEqual({ [s.task2Id]: 1 });
    expect(card.graph.tasks.map((task) => task.id).sort()).toEqual([s.taskId, s.task2Id].sort());
  });

  it('says so when nothing has that name', async () => {
    const s = await seedGraph();
    const { result, text } = await view(s, { about: 'zeppelin' });
    expect(result.isError).toBe(true);
    expect(text).toContain('matches');
  });

  it('never shows private work, and checks access again on every call', async () => {
    const s = await seedGraph();
    await schema.db
      .update(schema.grant)
      .set({ cascades: false })
      .where(eq(schema.grant.organizationId, s.orgId));
    await schema.db
      .update(schema.task)
      .set({ visibility: 'private', projectId: s.projectId, title: 'Restricted sentinel' })
      .where(eq(schema.task.id, s.task2Id));
    const args = { orgId: s.orgId, scope: { kind: 'project', id: s.projectId } };
    const shown = await view(s, args);
    expect(shown.text).not.toContain(s.task2Id);
    expect(shown.text).not.toContain('Restricted sentinel');
    expect(shown.answer.counts.remaining).toBe(1);
    const named = await view(s, { orgId: s.orgId, about: 'Restricted sentinel' });
    expect(named.result.isError).toBe(true);
    expect(named.text).not.toContain(s.task2Id);
    await schema.db
      .update(schema.project)
      .set({ visibility: 'private' })
      .where(eq(schema.project.id, s.projectId));
    await schema.db
      .delete(schema.grant)
      .where(and(eq(schema.grant.organizationId, s.orgId), eq(schema.grant.resourceId, s.orgId)));
    const denied = await view(s, args);
    expect(denied.result.isError).toBe(true);
    expect(denied.text).not.toContain('Proj');
  });

  it('counts work once when an initiative holds it through a project and a program', async () => {
    const s = await seedGraph();
    const link = { organizationId: s.orgId, initiativeId: s.initiativeId };
    await schema.db
      .update(schema.project)
      .set({ programId: s.programId })
      .where(eq(schema.project.id, s.projectId));
    await schema.db
      .update(schema.task)
      .set({ programId: s.programId })
      .where(eq(schema.task.id, s.task2Id));
    await schema.db.insert(schema.initiativeProject).values({ ...link, projectId: s.projectId });
    await schema.db.insert(schema.initiativeProgram).values({ ...link, programId: s.programId });
    const { answer, card } = await view(s, { scope: { kind: 'initiative', id: s.initiativeId } });
    expect(answer.counts.remaining).toBe(2);
    expect(new Set(card.graph.tasks.map((task) => task.id)).size).toBe(card.graph.tasks.length);
  });

  it('does not accept a root from another workspace', async () => {
    const s = await seedGraph();
    const other = await seedMcpSurfaceOrg(schema.db, schema, ['view']);
    const scope = { kind: 'project', id: other.projectId };
    const { result, text } = await view(s, { orgId: s.orgId, scope });
    expect(result.isError).toBe(true);
    expect(text).not.toContain(other.projectId);
  });

  it('looks in every workspace, and asks which one when nothing is named', async () => {
    const s = await seedGraph();
    const other = await seedGraph();
    await joinWorkspace(s, other);
    await schema.db
      .update(schema.project)
      .set({ name: 'Garden party' })
      .where(eq(schema.project.id, other.projectId));
    const { answer } = await view(s, { about: 'the garden party' });
    expect(answer).toMatchObject({ orgId: other.orgId, about: { id: other.projectId } });
    const unnamed = await view(s, {});
    expect(unnamed.result.isError).toBe(true);
    expect(unnamed.text).toContain(s.orgId);
    expect(unnamed.text).toContain(other.orgId);
  });

  it('counts a custom status by its category, and shows closed work only when asked', async () => {
    const s = await seedGraph();
    const [status] = await schema.db
      .insert(schema.workStatus)
      .values({
        organizationId: s.orgId,
        entityType: 'task',
        key: 'released',
        name: 'Released',
        category: 'completed',
        position: 3,
      })
      .returning();
    if (!status) throw new Error('Status fixture was not created');
    await schema.db
      .update(schema.task)
      .set({ state: 'released', statusId: status.id, completedAt: new Date() })
      .where(eq(schema.task.id, s.task2Id));
    const open = await view(s, { orgId: s.orgId });
    expect(open.answer.counts).toMatchObject({ remaining: 1, completed: 1, blocked: 0 });
    expect(open.card.graph.tasks.map((task) => task.id)).toEqual([s.taskId]);
    const all = await view(s, { orgId: s.orgId, show: 'all' });
    expect(all.card.graph.tasks.find((task) => task.id === s.task2Id)?.statusName).toBe('Released');
  });

  it('filters by name and explains a name it does not know', async () => {
    const s = await seedGraph();
    await schema.db
      .update(schema.task)
      .set({ assigneeId: s.actorId })
      .where(eq(schema.task.id, s.task2Id));
    const mine = await view(s, { filters: [{ field: 'assignee', values: ['me'] }] });
    expect(mine.answer.next.map((task) => task.id)).toEqual([s.task2Id]);
    expect(mine.answer.counts.remaining).toBe(1);
    expect(mine.card.filters).toEqual([{ field: 'assignee', op: 'in', value: [s.actorId] }]);
    const others = await view(s, { filters: [{ field: 'assignee', values: ['Ada'], not: true }] });
    expect(others.answer.counts.remaining).toBe(1);
    const nobody = await view(s, { filters: [{ field: 'assignee', values: ['Zebedee'] }] });
    expect(nobody.result.isError).toBe(true);
    expect(nobody.text).toContain('Zebedee');
    expect(nobody.text).toContain('Ada');
  });

  it('passes the grouping, zoom, search and starting point on to the card', async () => {
    const s = await seedGraph();
    const { card } = await view(s, {
      groupBy: 'status',
      level: 'tasks',
      search: 'Ship',
      focus: 'Ship 2',
    });
    expect(card).toMatchObject({
      groupBy: 'status',
      level: 'tasks',
      search: 'Ship',
      selectedId: s.task2Id,
    });
  });

  it('does not disclose a private project identity through the list graph entrypoint', async () => {
    const s = await seedGraph();
    await schema.db
      .update(schema.grant)
      .set({ cascades: false })
      .where(eq(schema.grant.organizationId, s.orgId));
    await schema.db
      .update(schema.task)
      .set({ projectId: null })
      .where(eq(schema.task.id, s.taskId));
    await schema.db
      .update(schema.project)
      .set({ visibility: 'private' })
      .where(eq(schema.project.id, s.projectId));
    const result = await s.client.callTool({
      name: 'list_work',
      arguments: { orgId: s.orgId, entity: 'task', project: 'Proj' },
    });
    expect(result.isError).not.toBe(true);
    const response = result.structuredContent as { items: unknown[]; graphScope?: unknown };
    expect(response.items).toEqual([]);
    expect(response.graphScope).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(s.projectId);
  });

  it('requires organization read authorization as well as workspace membership', async () => {
    const s = await seedGraph();
    await schema.db.delete(schema.grant).where(eq(schema.grant.organizationId, s.orgId));
    const { result } = await view(s, {
      orgId: s.orgId,
      scope: { kind: 'project', id: s.projectId },
    });
    expect(result.isError).toBe(true);
  });
});
