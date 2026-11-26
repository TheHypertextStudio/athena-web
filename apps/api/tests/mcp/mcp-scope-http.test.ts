import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import type * as ScopeModule from '../../src/mcp/scope';
import type * as ServerModule from '../../src/mcp/server';
import { getMigratedDb } from '../support/db';
import { assertDefined } from '@docket/test-utils';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let scopeMod!: typeof ScopeModule;
let serverMod!: typeof ServerModule;

beforeAll(async () => {
  vi.stubEnv('MCP_ISSUER_URL', 'https://auth.docket.test');
  vi.stubEnv('MCP_RESOURCE_URL', 'https://api.docket.test/mcp');
  vi.stubEnv('WEB_URL', 'https://docket.test');
  schema = await getMigratedDb();
  db = schema.db;
  scopeMod = await import('../../src/mcp/scope');
  serverMod = await import('../../src/mcp/server');
});

describe('TOOL_SCOPE completeness', () => {
  it('maps every registered MCP tool in TOOL_SCOPE', async () => {
    const slug = `sc-audit-${Math.random().toString(36).slice(2, 10)}`;
    const [org] = await db
      .insert(schema.organization)
      .values({ name: slug, slug, lifecycleState: 'active' })
      .returning({ id: schema.organization.id });
    const orgId = assertDefined(org).id;

    const email = `${slug}@e.com`;
    const [u] = await db
      .insert(schema.user)
      .values({ name: 'Ada', email })
      .returning({ id: schema.user.id });
    const userId = assertDefined(u).id;
    await db.insert(schema.hub).values({ userId });
    await db.insert(schema.actor).values({
      organizationId: orgId,
      kind: 'human',
      displayName: 'Ada',
      userId,
    });

    const server = serverMod.buildServer({
      principal: { kind: 'user', userId, userName: 'Ada', userEmail: email },
      scopes: ['work:read', 'work:write', 'time:progress', 'agents:run', 'connectors:link'],
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'scope-audit', version: '1.0.0' });
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
    const listed = await client.listTools();
    await Promise.all([client.close(), server.close()]);

    const missing = listed.tools
      .map((tool) => tool.name)
      .filter((name) => !(name in scopeMod.TOOL_SCOPE));
    expect(missing).toEqual([]);
  });
});
