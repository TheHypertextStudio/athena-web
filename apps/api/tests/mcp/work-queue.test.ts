/** The agent work queue: next_work claims one task per claimant, submit_work closes the claim. */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { assertDefined } from '@docket/test-utils';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import type { Capability } from '@docket/identity-access/capabilities';
import type { McpContext } from '../../src/mcp/auth';
import { resetAuthMocks } from '../support/auth-mock';
import { getMigratedDb } from '../support/db';
import { seedMcpUpdateOrg, type McpUpdateSeed } from './mcp-update-tool-fixtures';

let schema!: typeof DbModule;
const open: { client: Client; server: McpServer }[] = [];

beforeAll(async () => {
  schema = await getMigratedDb();
});

afterEach(async () => {
  while (open.length > 0) {
    const pair = open.pop();
    await pair?.client.close();
    await pair?.server.close();
  }
  resetAuthMocks();
});

/** Connect an MCP client as the seeded caller, through one OAuth client. */
async function connect(seed: McpUpdateSeed, clientId: string): Promise<Client> {
  const { buildServer } = await import('../../src/mcp/server');
  const ctx: McpContext = { ...seed.ctx, clientId, clientName: clientId };
  const server = buildServer(ctx);
  const client = new Client({ name: clientId, version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  open.push({ client, server });
  return client;
}

interface TaskSeed {
  readonly title: string;
  readonly priority?: 'urgent' | 'high' | 'medium' | 'low' | 'none';
  readonly delegateId?: string;
  readonly labels?: readonly string[];
  readonly description?: string;
  readonly assigneeId?: string;
  readonly parentTaskId?: string;
  readonly state?: 'todo' | 'in_progress';
}

/** Insert a `todo` task, attaching labels by name. */
async function seedTask(seed: McpUpdateSeed, values: TaskSeed): Promise<string> {
  const [row] = await schema.db
    .insert(schema.task)
    .values({
      organizationId: seed.orgId,
      teamId: seed.teamId,
      title: values.title,
      priority: values.priority ?? 'none',
      delegateId: values.delegateId ?? null,
      description: values.description ?? null,
      assigneeId: values.assigneeId ?? null,
      parentTaskId: values.parentTaskId ?? null,
      state: values.state ?? 'todo',
      statusId: seed.statusId('task', values.state ?? 'todo'),
      visibility: 'public',
    })
    .returning({ id: schema.task.id });
  const taskId = assertDefined(row).id;
  for (const name of values.labels ?? []) {
    const [existing] = await schema.db
      .select({ id: schema.label.id })
      .from(schema.label)
      .where(and(eq(schema.label.organizationId, seed.orgId), eq(schema.label.name, name)));
    const labelId =
      existing?.id ??
      assertDefined(
        (
          await schema.db
            .insert(schema.label)
            .values({ organizationId: seed.orgId, name, color: '#888888' })
            .returning({ id: schema.label.id })
        )[0],
      ).id;
    await schema.db
      .insert(schema.taskLabel)
      .values({ taskId, labelId, organizationId: seed.orgId });
  }
  return taskId;
}

interface WorkContextItem {
  text: string | null;
}

interface WorkAnsweredBlocker {
  reason: string;
  answer: string;
  answeredBy: string | null;
}

interface Work {
  claimId: string;
  taskId: string;
  title: string;
  renewed: boolean;
  expiresAt: string;
  context: WorkContextItem[];
  answeredBlocker: WorkAnsweredBlocker | null;
}

async function next(client: Client, orgId: string, capabilities?: string[]): Promise<Work | null> {
  const result = (await client.callTool({
    name: 'next_work',
    arguments: { orgId, ...(capabilities ? { capabilities } : {}) },
  })) as CallToolResult;
  expect(result.isError ?? false).toBe(false);
  return (result.structuredContent as { work: Work | null }).work;
}

async function submit(client: Client, args: Record<string, unknown>): Promise<CallToolResult> {
  return (await client.callTool({ name: 'submit_work', arguments: args })) as CallToolResult;
}

async function taskRow(id: string) {
  const [row] = await schema.db.select().from(schema.task).where(eq(schema.task.id, id));
  return assertDefined(row);
}

async function seedOrg(capabilities: readonly Capability[] = ['contribute']) {
  return seedMcpUpdateOrg(schema.db, schema, capabilities);
}

/** Let agents in this workspace take unassigned tasks. */
async function openQueue(seed: McpUpdateSeed): Promise<void> {
  await schema.db
    .update(schema.organization)
    .set({ agentPickup: 'unassigned' })
    .where(eq(schema.organization.id, seed.orgId));
}

describe('next_work where agents may take unassigned tasks', () => {
  it('offers a described task no one has taken, without a label', async () => {
    const seed = await seedOrg();
    const described = 'Write the page.';
    const parent = await seedTask(seed, {
      title: 'Parent',
      priority: 'urgent',
      description: described,
    });
    await seedTask(seed, {
      title: 'Mine',
      priority: 'urgent',
      description: described,
      assigneeId: seed.actorId,
    });
    await seedTask(seed, {
      title: 'Already started',
      priority: 'urgent',
      description: described,
      state: 'in_progress',
    });
    const open = await seedTask(seed, {
      title: 'Subtask',
      description: described,
      parentTaskId: parent,
    });
    const client = await connect(seed, 'agent-a');
    expect(await next(client, seed.orgId)).toBeNull();

    await openQueue(seed);

    expect((await next(client, seed.orgId))?.taskId).toBe(open);
    expect(await next(await connect(seed, 'agent-b'), seed.orgId)).toBeNull();
  });

  it('counts the tasks it left out for want of a description', async () => {
    const seed = await seedOrg();
    await openQueue(seed);
    await seedTask(seed, { title: 'No description' });
    await seedTask(seed, { title: 'Blank description', description: '  ' });
    await seedTask(seed, { title: 'Assigned', assigneeId: seed.actorId });
    const client = await connect(seed, 'agent-a');
    const result = (await client.callTool({
      name: 'next_work',
      arguments: { orgId: seed.orgId },
    })) as CallToolResult;
    expect(result.structuredContent).toEqual({ work: null, needDescription: 2 });
  });

  it('gives two agents asking at once different tasks', async () => {
    const seed = await seedOrg();
    await openQueue(seed);
    await seedTask(seed, { title: 'A', description: 'Do A.' });
    await seedTask(seed, { title: 'B', description: 'Do B.' });
    const clients = await Promise.all(['agent-1', 'agent-2'].map((id) => connect(seed, id)));
    const works = await Promise.all(clients.map((client) => next(client, seed.orgId)));
    expect(new Set(works.map((work) => work?.title))).toEqual(new Set(['A', 'B']));
  });

  it('offers a task again after its claim expires', async () => {
    const seed = await seedOrg();
    await openQueue(seed);
    const only = await seedTask(seed, { title: 'Only', description: 'Do it.' });
    await next(await connect(seed, 'agent-a'), seed.orgId);
    await schema.db
      .update(schema.workClaim)
      .set({ lastActivityAt: new Date(Date.now() - 31 * 60 * 1000) })
      .where(eq(schema.workClaim.taskId, only));
    expect((await next(await connect(seed, 'agent-b'), seed.orgId))?.taskId).toBe(only);
  });
});

describe('next_work', () => {
  it('claims the highest-priority ready task and starts it', async () => {
    const seed = await seedOrg();
    await seedTask(seed, { title: 'Not for agents', priority: 'urgent' });
    await seedTask(seed, { title: 'Low ready', priority: 'low', labels: ['agent-ready'] });
    const high = await seedTask(seed, {
      title: 'High delegated',
      priority: 'high',
      delegateId: seed.actorId,
    });
    const client = await connect(seed, 'agent-a');

    const work = await next(client, seed.orgId);

    expect(work?.taskId).toBe(high);
    expect(work?.renewed).toBe(false);
    expect((await taskRow(high)).state).toBe('in_progress');
  });

  it('renews the same claim when the same client asks again', async () => {
    const seed = await seedOrg();
    await seedTask(seed, { title: 'One', labels: ['agent-ready'] });
    await seedTask(seed, { title: 'Two', labels: ['agent-ready'] });
    const client = await connect(seed, 'agent-a');

    const first = await next(client, seed.orgId);
    const again = await next(client, seed.orgId);

    expect(again?.claimId).toBe(first?.claimId);
    expect(again?.renewed).toBe(true);
  });

  it('never hands one task to two concurrent claimants', async () => {
    const seed = await seedOrg();
    for (const title of ['A', 'B', 'C']) {
      await seedTask(seed, { title, labels: ['agent-ready'] });
    }
    const clients = await Promise.all(
      ['agent-1', 'agent-2', 'agent-3', 'agent-4'].map((id) => connect(seed, id)),
    );

    const results = await Promise.all(clients.map((client) => next(client, seed.orgId)));

    const claimed = results.flatMap((work) => (work ? [work.taskId] : []));
    expect(claimed).toHaveLength(3);
    expect(new Set(claimed).size).toBe(3);
    expect(results.filter((work) => work === null)).toHaveLength(1);
  });

  it('returns an idle claim to the pool after 30 minutes', async () => {
    const seed = await seedOrg();
    const only = await seedTask(seed, { title: 'Only', labels: ['agent-ready'] });
    const first = await next(await connect(seed, 'agent-a'), seed.orgId);
    const second = await connect(seed, 'agent-b');
    expect(await next(second, seed.orgId)).toBeNull();

    await schema.db
      .update(schema.workClaim)
      .set({ lastActivityAt: new Date(Date.now() - 31 * 60 * 1000) })
      .where(eq(schema.workClaim.id, assertDefined(first).claimId));
    const taken = await next(second, seed.orgId);

    expect(taken?.taskId).toBe(only);
    const [expired] = await schema.db
      .select()
      .from(schema.workClaim)
      .where(eq(schema.workClaim.id, assertDefined(first).claimId));
    expect(expired?.outcome).toBe('expired');
  });

  it('skips blocked tasks and capability work the claimant did not declare', async () => {
    const seed = await seedOrg();
    const blocker = await seedTask(seed, { title: 'Blocker' });
    const blocked = await seedTask(seed, {
      title: 'Blocked',
      priority: 'urgent',
      labels: ['agent-ready'],
    });
    await schema.db
      .insert(schema.taskDependency)
      .values({ blockingTaskId: blocker, blockedTaskId: blocked, organizationId: seed.orgId });
    const lattice = await seedTask(seed, {
      title: 'Needs a build host',
      priority: 'high',
      labels: ['agent-ready', 'lattice'],
    });

    expect(await next(await connect(seed, 'agent-a'), seed.orgId)).toBeNull();
    const latticeWork = await next(await connect(seed, 'agent-b'), seed.orgId, ['lattice']);
    expect(latticeWork?.taskId).toBe(lattice);
  });

  it('skips a task Athena is already working on through an assignment', async () => {
    const seed = await seedOrg();
    const routed = await seedTask(seed, {
      title: 'Routed to Lattice',
      priority: 'urgent',
      labels: ['agent-ready', 'lattice'],
    });
    const { principal } = seed.ctx;
    if (principal.kind !== 'user') throw new Error('The seed signs in a person');
    await schema.db.insert(schema.athenaAssignment).values({
      ownerUserId: principal.userId,
      organizationId: seed.orgId,
      entityType: 'task',
      entityId: routed,
      objective: 'Do this task',
    });

    expect(await next(await connect(seed, 'agent-c'), seed.orgId, ['lattice'])).toBeNull();
  });

  it('hands nothing to a caller who cannot contribute', async () => {
    const seed = await seedOrg(['view']);
    await seedTask(seed, { title: 'Ready', labels: ['agent-ready'] });

    expect(await next(await connect(seed, 'agent-a'), seed.orgId)).toBeNull();
  });
});

describe('submit_work', () => {
  it('completes the task, posts the summary, and closes the claim', async () => {
    const seed = await seedOrg();
    const id = await seedTask(seed, { title: 'Ship it', labels: ['agent-ready'] });
    const client = await connect(seed, 'agent-a');
    const work = assertDefined(await next(client, seed.orgId));

    const result = await submit(client, {
      orgId: seed.orgId,
      taskId: id,
      outcome: 'done',
      summary: 'Shipped the change.',
    });

    expect(result.isError ?? false).toBe(false);
    const out = result.structuredContent as { commentId: string; state: string };
    expect(out.state).toBe('done');
    expect((await taskRow(id)).completedAt).not.toBeNull();
    const [posted] = await schema.db
      .select()
      .from(schema.comment)
      .where(eq(schema.comment.id, out.commentId));
    expect(posted?.body).toBe('Shipped the change.');
    expect(posted?.subjectId).toBe(id);
    const [claim] = await schema.db
      .select()
      .from(schema.workClaim)
      .where(eq(schema.workClaim.id, work.claimId));
    expect(claim?.outcome).toBe('done');
    expect(claim?.releasedAt).not.toBeNull();
  });

  it('leaves needs_review work started for a person', async () => {
    const seed = await seedOrg();
    const id = await seedTask(seed, { title: 'Draft', labels: ['agent-ready'] });
    const client = await connect(seed, 'agent-a');
    await next(client, seed.orgId);

    const result = await submit(client, {
      orgId: seed.orgId,
      taskId: id,
      outcome: 'needs_review',
      summary: 'Draft ready.',
    });

    expect((result.structuredContent as { state: string }).state).toBe('in_progress');
    expect((await taskRow(id)).completedAt).toBeNull();
    expect(await next(await connect(seed, 'agent-b'), seed.orgId)).toBeNull();
  });

  it('requires a reason for blocked work and keeps it out of the queue until it changes', async () => {
    const seed = await seedOrg();
    const id = await seedTask(seed, { title: 'Stuck', labels: ['agent-ready'] });
    const client = await connect(seed, 'agent-a');
    await next(client, seed.orgId);

    const missing = await submit(client, {
      orgId: seed.orgId,
      taskId: id,
      outcome: 'blocked',
      summary: 'Tried.',
    });
    expect(missing.isError).toBe(true);

    await submit(client, {
      orgId: seed.orgId,
      taskId: id,
      outcome: 'blocked',
      summary: 'Tried.',
      blockerReason: 'Needs an API key.',
    });
    expect(await next(await connect(seed, 'agent-b'), seed.orgId)).toBeNull();

    await schema.db
      .update(schema.task)
      .set({ updatedAt: new Date(Date.now() + 1000) })
      .where(eq(schema.task.id, id));
    expect((await next(await connect(seed, 'agent-c'), seed.orgId))?.taskId).toBe(id);
  });

  it('waits for the task it names, asks nobody, and comes back when that task closes', async () => {
    const seed = await seedOrg();
    const { completeTask } = await import('../../src/services/complete-task');
    const { handedBackItemsFor } = await import('../../src/routes/hub-reviews');
    const { principal } = seed.ctx;
    if (principal.kind !== 'user') throw new Error('The seed signs in a person');
    const first = await seedTask(seed, { title: 'Buy the domain' });
    const id = await seedTask(seed, {
      title: 'Point the domain',
      labels: ['agent-ready'],
      assigneeId: seed.actorId,
    });
    const client = await connect(seed, 'agent-a');
    await next(client, seed.orgId);
    const blocked = { orgId: seed.orgId, taskId: id, outcome: 'blocked', summary: 'Checked DNS.' };

    expect((await submit(client, { ...blocked, blockerTaskId: id })).isError).toBe(true);
    const result = await submit(client, { ...blocked, blockerTaskId: first });

    expect(result.isError ?? false).toBe(false);
    const edges = await schema.db
      .select()
      .from(schema.taskDependency)
      .where(eq(schema.taskDependency.blockedTaskId, id));
    expect(edges.map((edge) => edge.blockingTaskId)).toEqual([first]);
    expect(await handedBackItemsFor(principal.userId)).toEqual([]);
    expect(await next(await connect(seed, 'agent-b'), seed.orgId)).toBeNull();

    await completeTask(await taskRow(first), seed.actorId);
    expect((await next(await connect(seed, 'agent-c'), seed.orgId))?.taskId).toBe(id);
  });

  it('refuses to wait for a task that is already closed', async () => {
    const seed = await seedOrg();
    const { completeTask } = await import('../../src/services/complete-task');
    const first = await seedTask(seed, { title: 'Already bought' });
    await completeTask(await taskRow(first), seed.actorId);
    const id = await seedTask(seed, { title: 'Point it', labels: ['agent-ready'] });
    const client = await connect(seed, 'agent-a');
    await next(client, seed.orgId);

    const result = await submit(client, {
      orgId: seed.orgId,
      taskId: id,
      outcome: 'blocked',
      summary: 'Checked.',
      blockerTaskId: first,
    });

    expect(result.isError).toBe(true);
    expect((await next(client, seed.orgId))?.renewed).toBe(true);
  });

  it('refuses a submission without a live claim', async () => {
    const seed = await seedOrg();
    const id = await seedTask(seed, { title: 'Unclaimed', labels: ['agent-ready'] });
    const client = await connect(seed, 'agent-a');

    const result = await submit(client, {
      orgId: seed.orgId,
      taskId: id,
      outcome: 'done',
      summary: 'Done.',
    });

    expect(result.isError).toBe(true);
    expect((await taskRow(id)).completedAt).toBeNull();
  });
});

describe('context on claimed work', () => {
  it('reaches the agent holding the claim, and is gone from its next task', async () => {
    const seed = await seedOrg();
    const id = await seedTask(seed, { title: 'First', labels: ['agent-ready'] });
    const client = await connect(seed, 'agent-a');
    const attach = (content: Record<string, unknown>) =>
      client.callTool({
        name: 'attach_session_context',
        arguments: { orgId: seed.orgId, content },
      }) as Promise<CallToolResult>;

    expect((await attach({ kind: 'text', text: 'Too early' })).isError).toBe(true);
    expect((await next(client, seed.orgId))?.context).toEqual([]);
    const added = await attach({ kind: 'text', text: 'The staging login changed' });
    expect(added.isError ?? false).toBe(false);

    const renewed = await next(client, seed.orgId);
    expect(renewed?.context.map((item) => item.text)).toEqual(['The staging login changed']);

    await submit(client, {
      orgId: seed.orgId,
      taskId: id,
      outcome: 'done',
      summary: 'Done.',
    });
    await seedTask(seed, { title: 'Second', labels: ['agent-ready'] });
    expect((await next(client, seed.orgId))?.context).toEqual([]);
  });

  it('serves a context file to the agent by its item id', async () => {
    const { addContextFile } = await import('../../src/services/session-context/items');
    const { mcpContextCaller } = await import('../../src/mcp/session-context-caller');
    const seed = await seedOrg();
    await seedTask(seed, { title: 'Read the file', labels: ['agent-ready'] });
    const client = await connect(seed, 'agent-a');
    const work = assertDefined(await next(client, seed.orgId));
    const item = await addContextFile(
      mcpContextCaller(seed.ctx),
      { kind: 'claim', id: work.claimId },
      { name: 'a.txt', mimeType: 'text/plain', bytes: new TextEncoder().encode('hello') },
    );

    const { contents } = await client.readResource({ uri: `docket://session-context/${item.id}` });
    const [file] = contents;
    expect(file && 'blob' in file ? atob(file.blob) : null).toBe('hello');
  });

  it('is offered only to a connected client', async () => {
    const seed = await seedOrg();
    const { buildServer } = await import('../../src/mcp/server');
    const server = buildServer(seed.ctx);
    const client = new Client({ name: 'internal', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    open.push({ client, server });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).not.toContain('attach_session_context');
  });
});
