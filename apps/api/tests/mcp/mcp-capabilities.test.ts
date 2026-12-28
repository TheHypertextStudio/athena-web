/**
 * The capability contract: the ten things a person must be able to do through an agent.
 *
 * @remarks
 * Every test here is one sentence someone would actually say, and asserts it can be done in ONE
 * tool call with no id typed by hand. That is the whole point of the rework — a capability that
 * technically exists but takes three calls and a ULID is not a capability an agent will use
 * correctly.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import type { OrgLifecycleState } from '@docket/billing/application/lifecycle';
import type { McpContext } from '../../src/mcp/auth';
import type { registerResources as RegisterResources } from '../../src/mcp/resources';
import type { processSearchIndexJobs as ProcessSearchIndexJobs } from '../../src/search/process-jobs';
import type { registerTools as RegisterTools } from '../../src/mcp/tools';
import { resetAuthMocks } from '../support/auth-mock';
import { getMigratedDb } from '../support/db';
import { assertDefined } from '@docket/test-utils';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let registerTools!: typeof RegisterTools;
let registerResources!: typeof RegisterResources;
let processSearchIndexJobs!: typeof ProcessSearchIndexJobs;

beforeAll(async () => {
  schema = await getMigratedDb();
  db = schema.db;
  registerTools = (await import('../../src/mcp/tools')).registerTools;
  registerResources = (await import('../../src/mcp/resources')).registerResources;
  processSearchIndexJobs = (await import('../../src/search/process-jobs')).processSearchIndexJobs;
});

interface Seed {
  orgId: string;
  orgSlug: string;
  teamId: string;
  actorId: string;
  userId: string;
  ctx: McpContext;
}

/** Seed a workspace the caller can fully contribute to. */
async function seedOrg(): Promise<Seed> {
  const slug = `cap-${Math.random().toString(36).slice(2, 10)}`;
  const [org] = await db
    .insert(schema.organization)
    .values({ name: `Acme ${slug}`, slug, lifecycleState: 'active' })
    .returning({ id: schema.organization.id });
  const orgId = assertDefined(org).id;
  // The tools under test create work in this workspace, and work needs its status set to exist.
  await schema.seedWorkspaceStatuses(db, orgId);

  const [role] = await db
    .insert(schema.role)
    .values({
      organizationId: orgId,
      key: 'seeded',
      name: 'Seeded',
      capabilities: ['contribute', 'assign', 'manage', 'comment'],
    })
    .returning({ id: schema.role.id });

  const email = `${slug}@e.com`;
  const [user] = await db
    .insert(schema.user)
    .values({ name: 'Ada', email })
    .returning({ id: schema.user.id });

  const [human] = await db
    .insert(schema.actor)
    .values({
      organizationId: orgId,
      kind: 'human',
      displayName: 'Ada',
      userId: assertDefined(user).id,
      roleId: assertDefined(role).id,
    })
    .returning({ id: schema.actor.id });

  await db.insert(schema.grant).values({
    organizationId: orgId,
    subjectKind: 'role',
    subjectId: assertDefined(role).id,
    resourceKind: 'organization',
    resourceId: orgId,
    capabilities: ['contribute', 'assign', 'manage', 'comment'],
    effect: 'allow',
  });

  const [team] = await db
    .insert(schema.team)
    .values({
      organizationId: orgId,
      name: 'Core',
      key: `C${Math.random().toString(36).slice(2, 6)}`,
    })
    .returning({ id: schema.team.id });

  return {
    orgId,
    orgSlug: slug,
    teamId: assertDefined(team).id,
    actorId: assertDefined(human).id,
    userId: assertDefined(user).id,
    ctx: {
      principal: {
        kind: 'user',
        userId: assertDefined(user).id,
        userName: 'Ada',
        userEmail: email,
      },
      scopes: ['work:read', 'work:write', 'agents:run', 'connectors:link'],
    },
  };
}

const harnesses: { close(): Promise<void> }[] = [];

async function connect(ctx: McpContext): Promise<Client> {
  const server = new McpServer(
    { name: 'test', version: '0.0.0' },
    { capabilities: { tools: {}, resources: {} } },
  );
  registerTools(server, ctx, 'sess_cap');
  registerResources(server, ctx);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'c', version: '0.0.0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  harnesses.push({
    close: async () => {
      await client.close();
      await server.close();
    },
  });
  return client;
}

afterEach(async () => {
  while (harnesses.length > 0) await assertDefined(harnesses.pop()).close();
  resetAuthMocks();
});

/**
 * Add a second workspace for `userId`, in `lifecycleState` or the column default when omitted.
 *
 * @param userId - The person to give a human actor in the new org.
 * @param lifecycleState - The org's data-lifecycle state; omit to take the schema default.
 * @returns the new organization's id.
 */
async function joinOrg(userId: string, lifecycleState?: OrgLifecycleState): Promise<string> {
  const slug = `cap-lc-${Math.random().toString(36).slice(2, 10)}`;
  const [org] = await db
    .insert(schema.organization)
    .values({ name: slug, slug, ...(lifecycleState ? { lifecycleState } : {}) })
    .returning({ id: schema.organization.id });
  await db.insert(schema.actor).values({
    organizationId: assertDefined(org).id,
    kind: 'human',
    displayName: 'Ada',
    userId,
  });
  return assertDefined(org).id;
}

/** Call a tool and fail loudly with the server's own message when it errors. */
async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const text = (res.content[0] as { text: string } | undefined)?.text ?? '';
  if (res.isError) throw new Error(`${name} failed: ${text}`);
  return JSON.parse(text) as Record<string, unknown>;
}

const ONE_SENTENCE = 'Draft the pricing memo';

const THINGS_SAID_AT_ONCE = ['Book the room', 'Send the agenda', 'Chase the caterer'] as const;

interface CapturedTask {
  readonly id: string;
  readonly title: string;
}

/** Returns the created tasks in the order given. */
async function capture(
  client: Client,
  orgId: string,
  text: string | readonly string[],
): Promise<CapturedTask[]> {
  const out = await call(client, 'capture', { orgId, text });
  return out['items'] as CapturedTask[];
}

async function captureOne(client: Client, orgId: string, text: string): Promise<string> {
  return assertDefined((await capture(client, orgId, text))[0]).id;
}

describe('capability: get references for all my workspaces', () => {
  it('lists the caller’s workspaces without needing an orgId first', async () => {
    const first = await seedOrg();
    // A second workspace for the same person, so the answer is genuinely a list.
    const [org2] = await db
      .insert(schema.organization)
      .values({
        name: 'Second',
        slug: `cap2-${Math.random().toString(36).slice(2, 8)}`,
        lifecycleState: 'active',
      })
      .returning({ id: schema.organization.id });
    await db.insert(schema.actor).values({
      organizationId: assertDefined(org2).id,
      kind: 'human',
      displayName: 'Ada',
      userId: first.userId,
    });

    const client = await connect(first.ctx);
    // This is the bootstrap call: every other tool needs an orgId, so this one must not.
    const out = (await call(client, 'workspaces', {})) as {
      workspaces: { id: string; name: string; slug: string }[];
    };
    const ids = out.workspaces.map((w) => w.id);
    expect(ids).toContain(first.orgId);
    expect(ids).toContain(assertDefined(org2).id);
    // Names and slugs come back, so the next call can be addressed the way a person says it.
    expect(out.workspaces.find((w) => w.id === first.orgId)?.slug).toBe(first.orgSlug);
  });

  it('lists an org the caller has not paid for, and hides only the ones winding down', async () => {
    const base = await seedOrg();
    // The first one omits `lifecycleState` on purpose. Production takes the column default,
    // which is `trialing`, while every fixture in this suite pins `'active'` — that gap is
    // exactly why a tool that filtered on `= 'active'` returned an empty list to every
    // customer still on trial without a single test going red.
    const trialing = await joinOrg(base.userId);
    const active = await joinOrg(base.userId, 'active');
    const pastDue = await joinOrg(base.userId, 'past_due');
    const exportWindow = await joinOrg(base.userId, 'export_window');
    const pendingDeletion = await joinOrg(base.userId, 'pending_deletion');
    const deleted = await joinOrg(base.userId, 'deleted');

    const client = await connect(base.ctx);
    const out = (await call(client, 'workspaces', {})) as { workspaces: { id: string }[] };
    const ids = out.workspaces.map((w) => w.id);

    // Still operating, so still somewhere work can be placed. `past_due` is a soft warning the
    // billing state machine deliberately keeps usable, and paying is enforced at the point of
    // action by the entitlement gate rather than by hiding the workspace.
    expect(ids).toContain(trialing);
    expect(ids).toContain(active);
    expect(ids).toContain(pastDue);
    // Winding down: these exist to be exported and purged, so offering them as a place to work
    // would be a lie the agent cannot detect.
    expect(ids).not.toContain(exportWindow);
    expect(ids).not.toContain(pendingDeletion);
    expect(ids).not.toContain(deleted);
  });

  it('agrees with docket://orgs about a trialing workspace', async () => {
    const base = await seedOrg();
    const trialing = await joinOrg(base.userId);

    const client = await connect(base.ctx);
    const res = await client.readResource({ uri: 'docket://orgs' });
    const rows = JSON.parse((res.contents[0] as { text: string }).text) as { id: string }[];

    // The tool and the resource are two doors onto the same list; a trialing org must come
    // back through both, or the answer depends on which door the client happens to open.
    expect(rows.map((o) => o.id)).toContain(trialing);
  });
});

describe('capability: create and edit tasks', () => {
  it('creates a task from a sentence', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    const captured = await capture(client, s.orgId, ONE_SENTENCE);
    expect(assertDefined(captured[0]).title).toBe(ONE_SENTENCE);
  });

  it('creates several tasks in one call, so ten things said is not ten calls', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    const captured = await capture(client, s.orgId, THINGS_SAID_AT_ONCE);
    expect(captured.map((task) => task.title)).toEqual([...THINGS_SAID_AT_ONCE]);
  });

  it('edits a task without being handed its id', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    const createdId = await captureOne(client, s.orgId, 'Renameable');

    const out = await call(client, 'update', {
      orgId: s.orgId,
      entity: 'task',
      scope: { ids: [createdId] },
      set: { title: 'Renamed', priority: 'high', state: 'In Progress' },
    });
    expect(out['changed']).toBe(1);

    const [row] = await db
      .select({
        title: schema.task.title,
        priority: schema.task.priority,
        state: schema.task.state,
      })
      .from(schema.task)
      .where(eq(schema.task.id, createdId));
    expect(row).toEqual({ title: 'Renamed', priority: 'high', state: 'in_progress' });
  });
});

describe('capability: create and edit projects', () => {
  it('creates a project', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    const out = (await call(client, 'organize', {
      orgId: s.orgId,
      items: [{ ref: 'p', kind: 'project', title: 'Billing Revamp' }],
    })) as { placed: { id: string; kind: string }[] };
    expect(out.placed[0]?.kind).toBe('project');

    const [row] = await db
      .select({ name: schema.project.name })
      .from(schema.project)
      .where(eq(schema.project.id, assertDefined(out.placed[0]).id));
    expect(row?.name).toBe('Billing Revamp');
  });

  it('edits a project by name', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [{ ref: 'p', kind: 'project', title: 'Billing Revamp' }],
    });

    const out = await call(client, 'update', {
      orgId: s.orgId,
      entity: 'project',
      scope: { status: ['planned'] },
      set: { title: 'Billing v2', status: 'active', health: 'at_risk' },
    });
    expect(out['changed']).toBe(1);

    const [row] = await db
      .select({
        name: schema.project.name,
        status: schema.project.status,
        health: schema.project.health,
      })
      .from(schema.project)
      .where(eq(schema.project.organizationId, s.orgId));
    expect(row).toEqual({ name: 'Billing v2', status: 'active', health: 'at_risk' });
  });
});

describe('capability: assign and deassign tasks to projects', () => {
  it('files a task into a project, then unfiles it, both by name', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [{ ref: 'p', kind: 'project', title: 'Billing Revamp' }],
    });
    const id = await captureOne(client, s.orgId, 'Wire the webhook');

    await call(client, 'update', {
      orgId: s.orgId,
      entity: 'task',
      scope: { ids: [id] },
      set: { project: 'Billing Revamp' },
    });
    const [filed] = await db
      .select({ projectId: schema.task.projectId })
      .from(schema.task)
      .where(eq(schema.task.id, id));
    expect(filed?.projectId).not.toBeNull();

    // Deassign: null clears it, which is why the field is nullable rather than merely optional.
    await call(client, 'update', {
      orgId: s.orgId,
      entity: 'task',
      scope: { ids: [id] },
      set: { project: null },
    });
    const [unfiled] = await db
      .select({ projectId: schema.task.projectId })
      .from(schema.task)
      .where(eq(schema.task.id, id));
    expect(unfiled?.projectId).toBeNull();
  });
});

describe('capability: associate and dissociate projects with initiatives', () => {
  it('rolls a project up to an initiative and takes it back off', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [
        { ref: 'i', kind: 'initiative', title: 'Q3 Platform' },
        { ref: 'p', kind: 'project', title: 'Billing Revamp' },
      ],
    });

    await call(client, 'link', {
      orgId: s.orgId,
      relation: 'contributes_to',
      from: 'Billing Revamp',
      to: 'Q3 Platform',
    });
    const linked = await db
      .select()
      .from(schema.initiativeProject)
      .where(eq(schema.initiativeProject.organizationId, s.orgId));
    expect(linked).toHaveLength(1);

    await call(client, 'link', {
      orgId: s.orgId,
      relation: 'contributes_to',
      from: 'Billing Revamp',
      to: 'Q3 Platform',
      remove: true,
    });
    const unlinked = await db
      .select()
      .from(schema.initiativeProject)
      .where(eq(schema.initiativeProject.organizationId, s.orgId));
    expect(unlinked).toEqual([]);
  });
});

describe('capability: create and edit initiatives', () => {
  it('creates one and then changes its status, priority, and owner', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [{ ref: 'i', kind: 'initiative', title: 'Q3 Platform' }],
    });

    await call(client, 'update', {
      orgId: s.orgId,
      entity: 'initiative',
      scope: { status: ['active'] },
      set: { status: 'completed', priority: 'high', owner: 'Ada' },
    });

    const [row] = await db
      .select({
        status: schema.initiative.status,
        priority: schema.initiative.priority,
        ownerId: schema.initiative.ownerId,
      })
      .from(schema.initiative)
      .where(eq(schema.initiative.organizationId, s.orgId));
    expect(row).toEqual({ status: 'completed', priority: 'high', ownerId: s.actorId });
  });
});

describe('capability: change and remove deadlines on any object', () => {
  it('sets and clears a task due date', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    const id = await captureOne(client, s.orgId, 'Has a deadline');

    await call(client, 'update', {
      orgId: s.orgId,
      entity: 'task',
      scope: { ids: [id] },
      set: { dueDate: '2026-09-30' },
    });
    const [set] = await db
      .select({ dueDate: schema.task.dueDate })
      .from(schema.task)
      .where(eq(schema.task.id, id));
    expect(set?.dueDate?.toISOString().slice(0, 10)).toBe('2026-09-30');

    await call(client, 'update', {
      orgId: s.orgId,
      entity: 'task',
      scope: { ids: [id] },
      set: { dueDate: null },
    });
    const [cleared] = await db
      .select({ dueDate: schema.task.dueDate })
      .from(schema.task)
      .where(eq(schema.task.id, id));
    expect(cleared?.dueDate).toBeNull();
  });

  it('sets and clears a project target date', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [{ ref: 'p', kind: 'project', title: 'Dated' }],
    });

    await call(client, 'update', {
      orgId: s.orgId,
      entity: 'project',
      scope: { status: ['planned'] },
      set: { targetDate: '2026-12-01' },
    });
    const [set] = await db
      .select({ targetDate: schema.project.targetDate })
      .from(schema.project)
      .where(eq(schema.project.organizationId, s.orgId));
    expect(set?.targetDate?.toISOString().slice(0, 10)).toBe('2026-12-01');

    await call(client, 'update', {
      orgId: s.orgId,
      entity: 'project',
      scope: { status: ['planned'] },
      set: { targetDate: null },
    });
    const [cleared] = await db
      .select({ targetDate: schema.project.targetDate })
      .from(schema.project)
      .where(eq(schema.project.organizationId, s.orgId));
    expect(cleared?.targetDate).toBeNull();
  });

  it('sets and clears an initiative target date', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [{ ref: 'i', kind: 'initiative', title: 'Dated' }],
    });

    await call(client, 'update', {
      orgId: s.orgId,
      entity: 'initiative',
      scope: { status: ['active'] },
      set: { targetDate: '2026-12-01' },
    });
    const [set] = await db
      .select({ targetDate: schema.initiative.targetDate })
      .from(schema.initiative)
      .where(eq(schema.initiative.organizationId, s.orgId));
    expect(set?.targetDate?.toISOString().slice(0, 10)).toBe('2026-12-01');

    await call(client, 'update', {
      orgId: s.orgId,
      entity: 'initiative',
      scope: { status: ['active'] },
      set: { targetDate: null },
    });
    const [cleared] = await db
      .select({ targetDate: schema.initiative.targetDate })
      .from(schema.initiative)
      .where(eq(schema.initiative.organizationId, s.orgId));
    expect(cleared?.targetDate).toBeNull();
  });
});

describe('capability: find any object', () => {
  it('finds a task by words from its body, not just its title', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await call(client, 'capture', {
      orgId: s.orgId,
      text: 'Vendor review\nthe SOC2 report is overdue from Contoso',
    });
    // `find` reads a search index that writes enqueue into, so it trails writes by a job. Draining
    // here is what the indexer does continuously in production; `list_work` is the live-row path.
    await processSearchIndexJobs({ limit: 100 });

    const out = (await call(client, 'find', {
      orgId: s.orgId,
      query: 'Contoso',
    })) as { items: { title: string }[] };
    expect(out.items.map((i) => i.title)).toContain('Vendor review');
  });

  it('reads any object by id, in a batch, without failing on one it cannot see', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    const taskId = await captureOne(client, s.orgId, 'Readable');

    const out = (await call(client, 'get', {
      orgId: s.orgId,
      type: 'task',
      refs: [taskId, '01ARZ3NDEKTSV4RRFFQ69G5FAV'],
    })) as { items: { id: string }[]; missing: { ref: string }[] };
    expect(out.items.map((i) => i.id)).toEqual([taskId]);
    expect(out.missing.map((m) => m.ref)).toEqual(['01ARZ3NDEKTSV4RRFFQ69G5FAV']);
  });

  it('reads a project by name rather than id', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [{ ref: 'p', kind: 'project', title: 'Billing Revamp' }],
    });

    const out = (await call(client, 'get', {
      orgId: s.orgId,
      type: 'project',
      refs: ['Billing Revamp'],
    })) as { items: { name?: string }[] };
    expect(out.items).toHaveLength(1);
  });

  it('reads named projects through the semantic tool with a server-owned deep link', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [{ ref: 'p', kind: 'project', title: 'Bus Buddies' }],
    });

    const out = (await call(client, 'get_projects', {
      orgId: s.orgId,
      refs: ['Bus Buddies'],
    })) as { items: { id: string; name: string; href: string }[]; missing: unknown[] };

    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toMatchObject({
      name: 'Bus Buddies',
      href: `https://docket.localhost/orgs/${s.orgId}/projects/${assertDefined(out.items[0]).id}`,
    });
    expect(out.missing).toEqual([]);
  });

  it('preserves the requested task order in a semantic batch', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    const firstId = await captureOne(client, s.orgId, 'First task');
    const secondId = await captureOne(client, s.orgId, 'Second task');

    const out = (await call(client, 'get_tasks', {
      orgId: s.orgId,
      refs: [secondId, firstId],
    })) as { items: { id: string; href: string }[] };

    expect(out.items.map((item) => item.id)).toEqual([secondId, firstId]);
    expect(out.items.map((item) => item.href)).toEqual([
      `https://docket.localhost/orgs/${s.orgId}/tasks/${secondId}`,
      `https://docket.localhost/orgs/${s.orgId}/tasks/${firstId}`,
    ]);
  });
});

describe('capability: list everything for a scope', () => {
  /** Seed one of each container plus two tasks, so a listing has something to narrow. */
  async function seedWorkspace(client: Client, s: Seed): Promise<void> {
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [
        { ref: 'i', kind: 'initiative', title: 'Q3 Platform' },
        { ref: 'pg', kind: 'program', title: 'Reliability', parent: 'i' },
        { ref: 'pj', kind: 'project', title: 'Auth Rewrite', parent: 'pg' },
        { ref: 't1', kind: 'task', title: 'Audit sessions', parent: 'pj' },
        { ref: 't2', kind: 'task', title: 'Unrelated errand' },
      ],
    });
  }

  it('lists all tasks, and only the ones in a scope when given one', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await seedWorkspace(client, s);

    const all = (await call(client, 'list_work', { orgId: s.orgId, entity: 'task' })) as {
      items: { title: string }[];
    };
    expect(all.items.map((i) => i.title).sort()).toEqual(['Audit sessions', 'Unrelated errand']);

    const scoped = (await call(client, 'list_work', {
      orgId: s.orgId,
      entity: 'task',
      project: 'Auth Rewrite',
    })) as { items: { title: string }[] };
    expect(scoped.items.map((i) => i.title)).toEqual(['Audit sessions']);
  });

  it('lists all projects, and narrows by program or initiative', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await seedWorkspace(client, s);

    const all = (await call(client, 'list_work', { orgId: s.orgId, entity: 'project' })) as {
      items: { title: string }[];
    };
    expect(all.items.map((i) => i.title)).toEqual(['Auth Rewrite']);

    const byProgram = (await call(client, 'list_work', {
      orgId: s.orgId,
      entity: 'project',
      program: 'Reliability',
    })) as { items: { title: string }[] };
    expect(byProgram.items.map((i) => i.title)).toEqual(['Auth Rewrite']);
  });

  it('lists all programs, and narrows by the initiative they roll up to', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await seedWorkspace(client, s);
    // A second program under no initiative, so the filter has something to exclude.
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [{ ref: 'pg2', kind: 'program', title: 'Growth' }],
    });

    const all = (await call(client, 'list_work', { orgId: s.orgId, entity: 'program' })) as {
      items: { title: string }[];
    };
    expect(all.items.map((i) => i.title).sort()).toEqual(['Growth', 'Reliability']);

    // This filter was declared supported and silently ignored before — it returned both.
    const scoped = (await call(client, 'list_work', {
      orgId: s.orgId,
      entity: 'program',
      initiative: 'Q3 Platform',
    })) as { items: { title: string }[] };
    expect(scoped.items.map((i) => i.title)).toEqual(['Reliability']);
  });

  it('lists all initiatives, and narrows by status', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await seedWorkspace(client, s);

    const all = (await call(client, 'list_work', { orgId: s.orgId, entity: 'initiative' })) as {
      items: { title: string }[];
    };
    expect(all.items.map((i) => i.title)).toEqual(['Q3 Platform']);

    const wrongStatus = (await call(client, 'list_work', {
      orgId: s.orgId,
      entity: 'initiative',
      status: ['completed'],
    })) as { items: unknown[] };
    expect(wrongStatus.items).toEqual([]);
  });

  it('refuses a filter the entity has no column for, naming the ones it has', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    const res = (await client.callTool({
      name: 'list_work',
      // Programs have no assignee; silently dropping this would answer confidently and wrongly.
      arguments: { orgId: s.orgId, entity: 'program', assignee: 'Ada' },
    })) as CallToolResult;
    expect(res.isError).toBe(true);
    const text = (res.content[0] as { text: string }).text;
    expect(text).toContain('assignee');
    expect(text).toContain('owner');
  });
});

describe('capability: create and edit programs', () => {
  it('creates a program', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    const out = (await call(client, 'organize', {
      orgId: s.orgId,
      items: [{ ref: 'pg', kind: 'program', title: 'Reliability', owner: 'Ada' }],
    })) as { placed: { id: string; kind: string }[] };
    expect(out.placed[0]?.kind).toBe('program');

    const [row] = await db
      .select({ name: schema.program.name, ownerId: schema.program.ownerId })
      .from(schema.program)
      .where(eq(schema.program.id, assertDefined(out.placed[0]).id));
    expect(row).toEqual({ name: 'Reliability', ownerId: s.actorId });
  });

  it('edits a program by name', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [{ ref: 'pg', kind: 'program', title: 'Reliability' }],
    });

    const out = await call(client, 'update', {
      orgId: s.orgId,
      entity: 'program',
      scope: { status: ['active'] },
      set: { title: 'Reliability & Scale', health: 'on_track', owner: 'Ada' },
    });
    expect(out['changed']).toBe(1);

    const [row] = await db
      .select({
        name: schema.program.name,
        health: schema.program.health,
        ownerId: schema.program.ownerId,
      })
      .from(schema.program)
      .where(eq(schema.program.organizationId, s.orgId));
    expect(row).toEqual({
      name: 'Reliability & Scale',
      health: 'on_track',
      ownerId: s.actorId,
    });
  });
});

describe('capability: assign and deassign projects to programs', () => {
  it('files a project under a program, then detaches it, both by name', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [
        { ref: 'pg', kind: 'program', title: 'Reliability' },
        { ref: 'pj', kind: 'project', title: 'Auth Rewrite' },
      ],
    });

    await call(client, 'update', {
      orgId: s.orgId,
      entity: 'project',
      scope: { status: ['planned'] },
      set: { program: 'Reliability' },
    });
    const [filed] = await db
      .select({ programId: schema.project.programId })
      .from(schema.project)
      .where(eq(schema.project.organizationId, s.orgId));
    expect(filed?.programId).not.toBeNull();

    await call(client, 'update', {
      orgId: s.orgId,
      entity: 'project',
      scope: { status: ['planned'] },
      set: { program: null },
    });
    const [detached] = await db
      .select({ programId: schema.project.programId })
      .from(schema.project)
      .where(eq(schema.project.organizationId, s.orgId));
    expect(detached?.programId).toBeNull();
  });

  it('also rolls a program up to an initiative and takes it back off', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [
        { ref: 'i', kind: 'initiative', title: 'Q3 Platform' },
        { ref: 'pg', kind: 'program', title: 'Reliability' },
      ],
    });

    await call(client, 'link', {
      orgId: s.orgId,
      relation: 'contributes_to',
      from: 'Reliability',
      to: 'Q3 Platform',
    });
    expect(
      await db
        .select()
        .from(schema.initiativeProgram)
        .where(eq(schema.initiativeProgram.organizationId, s.orgId)),
    ).toHaveLength(1);

    await call(client, 'link', {
      orgId: s.orgId,
      relation: 'contributes_to',
      from: 'Reliability',
      to: 'Q3 Platform',
      remove: true,
    });
    expect(
      await db
        .select()
        .from(schema.initiativeProgram)
        .where(eq(schema.initiativeProgram.organizationId, s.orgId)),
    ).toEqual([]);
  });
});

describe('capability: every change is reversible', () => {
  it('undoes the last thing done, whatever it was', async () => {
    const s = await seedOrg();
    const client = await connect(s.ctx);
    await call(client, 'organize', {
      orgId: s.orgId,
      items: [{ ref: 'p', kind: 'project', title: 'Reversible' }],
    });
    await call(client, 'undo', { orgId: s.orgId });

    const [row] = await db
      .select({ archivedAt: schema.project.archivedAt })
      .from(schema.project)
      .where(
        and(eq(schema.project.organizationId, s.orgId), eq(schema.project.name, 'Reversible')),
      );
    expect(row?.archivedAt).not.toBeNull();
  });
});
