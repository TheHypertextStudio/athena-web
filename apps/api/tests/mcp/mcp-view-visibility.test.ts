import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import type { McpContext } from '../../src/mcp/auth';
import type { registerTools as RegisterTools } from '../../src/mcp/tools';
import type { registerResources as RegisterResources } from '../../src/mcp/resources';
import { resetAuthMocks } from '../support/auth-mock';
import { getMigratedDb } from '../support/db';
import { assertDefined } from '@docket/test-utils';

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

interface Seed {
  orgId: string;
  teamId: string;
  actorId: string;
  roleId: string;
  ctx: McpContext;
}

/** Seed an org whose caller can contribute org-wide, with one team and no team membership row. */
async function seedOrg(): Promise<Seed> {
  const slug = `og-${Math.random().toString(36).slice(2, 10)}`;
  const [org] = await db
    .insert(schema.organization)
    .values({ name: slug, slug, lifecycleState: 'active' })
    .returning({ id: schema.organization.id });
  const orgId = assertDefined(org).id;

  const [role] = await db
    .insert(schema.role)
    .values({ organizationId: orgId, key: 'seeded', name: 'Seeded', capabilities: ['contribute'] })
    .returning({ id: schema.role.id });
  const roleId = assertDefined(role).id;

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
      roleId,
    })
    .returning({ id: schema.actor.id });

  await db.insert(schema.grant).values({
    organizationId: orgId,
    subjectKind: 'role',
    subjectId: roleId,
    resourceKind: 'organization',
    resourceId: orgId,
    capabilities: ['contribute'],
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
    teamId: assertDefined(team).id,
    actorId: assertDefined(human).id,
    roleId,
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

/** A second member of the same org, sharing the first actor's role. */
async function addSecondActor(s: Seed): Promise<{ actorId: string; ctx: McpContext }> {
  const email = `bo-${Math.random().toString(36).slice(2, 10)}@e.com`;
  const [user] = await db
    .insert(schema.user)
    .values({ name: 'Bo', email })
    .returning({ id: schema.user.id });
  const userId = assertDefined(user).id;
  const [actor] = await db
    .insert(schema.actor)
    .values({ organizationId: s.orgId, kind: 'human', displayName: 'Bo', userId, roleId: s.roleId })
    .returning({ id: schema.actor.id });
  return {
    actorId: assertDefined(actor).id,
    ctx: {
      principal: { kind: 'user', userId, userName: 'Bo', userEmail: email },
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
  registerTools(server, ctx, 'sess_org');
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

function payload(res: CallToolResult): Record<string, unknown> {
  return JSON.parse((res.content[0] as { text: string }).text) as Record<string, unknown>;
}

async function insertView(
  s: Seed,
  overrides: Partial<typeof schema.savedView.$inferInsert> = {},
): Promise<string> {
  const [row] = await db
    .insert(schema.savedView)
    .values({
      organizationId: s.orgId,
      name: 'A view',
      scope: 'organization',
      createdBy: s.actorId,
      ...overrides,
    })
    .returning({ id: schema.savedView.id });
  return assertDefined(row).id;
}

describe('saved view scope-based visibility over MCP', () => {
  it('404s a personal saved view read by a different actor (existence-hiding)', async () => {
    const s = await seedOrg();
    const other = await addSecondActor(s);
    const id = await insertView(s, { scope: 'personal', ownerActorId: s.actorId });

    const owner = await connect(s.ctx);
    const ownerRead = await owner.readResource({ uri: `docket://${s.orgId}/view/${id}` });
    expect(JSON.parse((ownerRead.contents[0] as { text: string }).text)).toMatchObject({ id });

    const outsider = await connect(other.ctx);
    await expect(
      outsider.readResource({ uri: `docket://${s.orgId}/view/${id}` }),
    ).rejects.toThrow();

    const got = payload(
      (await outsider.callTool({
        name: 'get_views',
        arguments: { orgId: s.orgId, refs: [id] },
      })) as CallToolResult,
    ) as { items: unknown[]; missing: { ref: string; reason: string }[] };
    expect(got.items).toEqual([]);
    expect(got.missing).toEqual([{ ref: id, reason: 'not_found' }]);
  });

  it('404s a team saved view read by a non-member, and succeeds once they join', async () => {
    const s = await seedOrg();
    const other = await addSecondActor(s);
    const id = await insertView(s, { scope: 'team', teamId: s.teamId });

    const outsider = await connect(other.ctx);
    await expect(
      outsider.readResource({ uri: `docket://${s.orgId}/view/${id}` }),
    ).rejects.toThrow();

    await db.insert(schema.teamMember).values({
      organizationId: s.orgId,
      teamId: s.teamId,
      actorId: other.actorId,
    });
    const member = await connect(other.ctx);
    const read = await member.readResource({ uri: `docket://${s.orgId}/view/${id}` });
    expect(JSON.parse((read.contents[0] as { text: string }).text)).toMatchObject({ id });
  });

  it('lets every member read an organization-scope saved view', async () => {
    const s = await seedOrg();
    const other = await addSecondActor(s);
    const id = await insertView(s, { scope: 'organization' });

    const client = await connect(other.ctx);
    const read = await client.readResource({ uri: `docket://${s.orgId}/view/${id}` });
    expect(JSON.parse((read.contents[0] as { text: string }).text)).toMatchObject({ id });
  });
});
