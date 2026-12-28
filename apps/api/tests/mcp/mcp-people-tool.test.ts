/** `people`: finding, adding, and updating workspace people over MCP, with or without accounts. */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';

import type { registerTools as RegisterTools } from '../../src/mcp/tools';
import { resetAuthMocks } from '../support/auth-mock';
import { getMigratedDb } from '../support/db';
import { body, closeCatalogClients, connectCatalog } from './mcp-catalog-harness';
import { seedMcpUpdateOrg, seedMcpUpdateTask } from './mcp-update-tool-fixtures';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let registerTools!: typeof RegisterTools;

beforeAll(async () => {
  schema = await getMigratedDb();
  db = schema.db;
  registerTools = (await import('../../src/mcp/tools')).registerTools;
});

afterEach(async () => {
  await closeCatalogClients();
  resetAuthMocks();
});

interface PersonRow {
  id: string;
  name: string;
  title: string | null;
  affiliation: string | null;
  hasAccount: boolean;
  emails: string[];
  phones: string[];
  href: string;
}
interface PeopleResult {
  people: PersonRow[];
  created: boolean;
  possibleMatches: PersonRow[];
}

const MANAGER = ['view', 'contribute', 'manage'] as const;
const CONTRIBUTOR = ['view', 'contribute'] as const;

describe('people', () => {
  it('adds a person without an account who can then be assigned by name', async () => {
    const seed = await seedMcpUpdateOrg(db, schema, [...MANAGER]);
    const taskId = await seedMcpUpdateTask(db, schema, seed, { title: 'Order catering' });
    const client = await connectCatalog(registerTools, seed.ctx);

    const added = body<PeopleResult>(
      await client.callTool({
        name: 'people',
        arguments: {
          orgId: seed.orgId,
          action: 'add',
          name: 'Dana Okafor',
          affiliation: 'Acme Catering',
          emails: ['dana@acme.test'],
          phones: ['+1 415 555 0100'],
        },
      }),
    );
    expect(added.created).toBe(true);
    const dana = assertDefined(added.people[0]);
    expect(dana).toMatchObject({
      name: 'Dana Okafor',
      affiliation: 'Acme Catering',
      hasAccount: false,
      emails: ['dana@acme.test'],
      phones: ['+1 415 555 0100'],
      href: `https://docket.localhost/orgs/${seed.orgId}/people/${dana.id}`,
    });

    const assigned = await client.callTool({
      name: 'update',
      arguments: {
        orgId: seed.orgId,
        entity: 'task',
        scope: { ids: [taskId] },
        set: { assignee: 'Dana Okafor' },
      },
    });
    expect(body<{ changed: number }>(assigned).changed).toBe(1);
    const [task] = await db
      .select({ assigneeId: schema.task.assigneeId })
      .from(schema.task)
      .where(eq(schema.task.id, taskId));
    expect(assertDefined(task).assigneeId).toBe(dana.id);
  });

  it('stops on an existing name or contact detail until the new person is confirmed', async () => {
    const seed = await seedMcpUpdateOrg(db, schema, [...CONTRIBUTOR]);
    const client = await connectCatalog(registerTools, seed.ctx);
    const add = (args: Record<string, unknown>) =>
      client.callTool({ name: 'people', arguments: { orgId: seed.orgId, action: 'add', ...args } });

    const sameName = body<PeopleResult>(await add({ name: 'sarah' }));
    expect(sameName.created).toBe(false);
    expect(sameName.possibleMatches.map((p) => p.id)).toEqual([seed.sarahId]);

    const first = body<PeopleResult>(await add({ name: 'Jo Park', emails: ['jo@example.test'] }));
    expect(first.created).toBe(true);
    const sameEmail = body<PeopleResult>(
      await add({ name: 'Joanna Park', emails: ['JO@example.test'] }),
    );
    expect(sameEmail.created).toBe(false);
    expect(sameEmail.possibleMatches.map((p) => p.name)).toEqual(['Jo Park']);

    const confirmed = body<PeopleResult>(await add({ name: 'Sarah', confirmNew: true }));
    expect(confirmed.created).toBe(true);
    const sarahs = await db
      .select({ id: schema.actor.id })
      .from(schema.actor)
      .where(eq(schema.actor.displayName, 'Sarah'));
    expect(sarahs.length).toBeGreaterThanOrEqual(2);
  });

  it('finds people by name, affiliation, email, or phone digits', async () => {
    const seed = await seedMcpUpdateOrg(db, schema, [...MANAGER]);
    const client = await connectCatalog(registerTools, seed.ctx);
    await client.callTool({
      name: 'people',
      arguments: {
        orgId: seed.orgId,
        action: 'add',
        name: 'Rae Lindqvist',
        affiliation: 'Northside Food Bank',
        phones: ['(415) 555-0142'],
      },
    });
    const find = async (query: string) =>
      body<PeopleResult>(
        await client.callTool({
          name: 'people',
          arguments: { orgId: seed.orgId, action: 'find', query },
        }),
      ).people.map((p) => p.name);

    expect(await find('rae')).toEqual(['Rae Lindqvist']);
    expect(await find('food bank')).toEqual(['Rae Lindqvist']);
    expect(await find('415-555-0142')).toEqual(['Rae Lindqvist']);
  });

  it('lets a manager update details and replace contact details', async () => {
    const seed = await seedMcpUpdateOrg(db, schema, [...MANAGER]);
    const client = await connectCatalog(registerTools, seed.ctx);
    const updated = body<PeopleResult>(
      await client.callTool({
        name: 'people',
        arguments: {
          orgId: seed.orgId,
          action: 'update',
          person: 'Sarah',
          title: 'Volunteer lead',
          emails: ['sarah@example.test'],
        },
      }),
    );
    expect(updated.people).toEqual([
      expect.objectContaining({
        id: seed.sarahId,
        title: 'Volunteer lead',
        emails: ['sarah@example.test'],
      }),
    ]);
  });

  it('refuses update to a contributor and add to a viewer', async () => {
    const contributor = await seedMcpUpdateOrg(db, schema, [...CONTRIBUTOR]);
    const asContributor = await connectCatalog(registerTools, contributor.ctx);
    const refusedUpdate = await asContributor.callTool({
      name: 'people',
      arguments: { orgId: contributor.orgId, action: 'update', person: 'Sarah', title: 'X' },
    });
    expect(refusedUpdate.isError).toBe(true);

    const viewer = await seedMcpUpdateOrg(db, schema, ['view']);
    const asViewer = await connectCatalog(registerTools, viewer.ctx);
    const refusedAdd = await asViewer.callTool({
      name: 'people',
      arguments: { orgId: viewer.orgId, action: 'add', name: 'Nobody' },
    });
    expect(refusedAdd.isError).toBe(true);
  });

  it('tells callers where a missing assignee, lead, or owner comes from', async () => {
    const seed = await seedMcpUpdateOrg(db, schema, [...CONTRIBUTOR]);
    const client = await connectCatalog(registerTools, seed.ctx);
    const tools = (await client.listTools()).tools;
    const update = JSON.stringify(tools.find((t) => t.name === 'update')?.inputSchema);
    expect(update).toContain('can be added with `people`');
    const people = tools.find((t) => t.name === 'people');
    expect(people?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
  });
});
