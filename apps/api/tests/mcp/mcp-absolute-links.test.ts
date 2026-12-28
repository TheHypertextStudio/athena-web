/** MCP tools emit absolute clickable web URLs and instruct agents to keep raw IDs out of chat. */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';

import type * as EntityHref from '../../src/mcp/entity-href';
import type * as Server from '../../src/mcp/server';
import { resetAuthMocks } from '../support/auth-mock';
import { getMigratedDb } from '../support/db';
import { seedMcpUpdateOrg } from './mcp-update-tool-fixtures';

const TEST_ORIGIN = 'https://app.clearthedocket.test';

let schema!: typeof DbModule;
let hrefs!: typeof EntityHref;
let serverModule!: typeof Server;

const savedWebUrl = process.env['WEB_URL'];
const open: { client: Client; server: McpServer }[] = [];

beforeAll(async () => {
  schema = await getMigratedDb();
  hrefs = await import('../../src/mcp/entity-href');
  serverModule = await import('../../src/mcp/server');
});

afterEach(async () => {
  while (open.length > 0) {
    const pair = open.pop();
    await pair?.client.close();
    await pair?.server.close();
  }
  if (savedWebUrl === undefined) delete process.env['WEB_URL'];
  else process.env['WEB_URL'] = savedWebUrl;
  resetAuthMocks();
});

async function connect(): Promise<{ client: Client; orgId: string; projectId: string }> {
  const seed = await seedMcpUpdateOrg(schema.db, schema, ['view', 'contribute', 'manage']);
  const server = serverModule.buildServer(seed.ctx);
  const client = new Client({ name: 'links-test-host', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  open.push({ client, server });
  return { client, orgId: seed.orgId, projectId: seed.projectId };
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const text = result.content.map((block) => ('text' in block ? block.text : '')).join('\n');
  expect(result.isError ?? false, `${name} failed: ${text}`).toBe(false);
  return result.structuredContent ?? {};
}

function collectLinkValues(value: unknown, path = '$'): { path: string; url: string }[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => collectLinkValues(entry, `${path}[${index}]`));
  }
  if (!value || typeof value !== 'object') return [];
  const found: { path: string; url: string }[] = [];
  for (const [key, entry] of Object.entries(value)) {
    const nextPath = `${path}.${key}`;
    if ((key === 'href' || key === 'listHref') && typeof entry === 'string') {
      found.push({ path: nextPath, url: entry });
    } else {
      found.push(...collectLinkValues(entry, nextPath));
    }
  }
  return found;
}

function expectAllAbsoluteLinks(toolName: string, payload: Record<string, unknown>): void {
  const links = collectLinkValues(payload);
  expect(links.length, `${toolName} should return at least one href/listHref`).toBeGreaterThan(0);
  for (const { path, url } of links) {
    expect(url.startsWith('/orgs/'), `${toolName} leaked relative path at ${path}: ${url}`).toBe(
      false,
    );
    const parsed = new URL(url);
    expect(parsed.origin, `${toolName} ${path} origin`).toBe(TEST_ORIGIN);
    expect(parsed.pathname.startsWith('/orgs/'), `${toolName} ${path} pathname`).toBe(true);
  }
}

describe('webUrl and entity link helpers', () => {
  it('resolves root-relative and bare paths against WEB_URL without trailing slashes', () => {
    process.env['WEB_URL'] = `${TEST_ORIGIN}///`;
    expect(hrefs.entityHref('org_1', 'task', 'task_1')).toBe(
      `${TEST_ORIGIN}/orgs/org_1/tasks/task_1`,
    );
    expect(hrefs.entityListHref('org_1', 'project')).toBe(`${TEST_ORIGIN}/orgs/org_1/projects`);
    expect(hrefs.webUrl('orgs/org_1/tasks/task_2')).toBe(`${TEST_ORIGIN}/orgs/org_1/tasks/task_2`);
  });

  it('keeps already-absolute URLs intact and falls back when env var is empty', () => {
    expect(hrefs.webUrl('https://already.example/orgs/o/tasks/t')).toBe(
      'https://already.example/orgs/o/tasks/t',
    );
    process.env['WEB_URL'] = '   ';
    expect(hrefs.webUrl('/orgs/org_1/tasks/task_3')).toBe(
      'https://docket.localhost/orgs/org_1/tasks/task_3',
    );
  });
});

describe('MCP server reply formatting guidance and absolute URLs', () => {
  it('publishes explicit reply-formatting rules in instructions and docket_system prompt', async () => {
    const { client } = await connect();
    const instructions = client.getInstructions() ?? '';
    const systemPrompt = await client.getPrompt({ name: 'docket_system' });
    const promptText = (systemPrompt.messages[0]?.content as { text: string }).text;

    for (const surface of [instructions, promptText]) {
      expect(surface).toContain('changeSetId');
      expect(surface).toContain('Markdown link');
      expect(surface).toContain('/orgs/...');
      expect(surface).toContain('raw ULIDs');
    }
  });

  it('returns clickable absolute URLs across work, planning, catalog, people, and graph tools', async () => {
    process.env['WEB_URL'] = `${TEST_ORIGIN}/`;
    const { client, orgId, projectId } = await connect();

    const captured = await call(client, 'capture', {
      orgId,
      text: 'Verify clickable links',
      withoutTemplateReason: 'Absolute URL test fixture.',
    });
    expectAllAbsoluteLinks('capture', captured);
    const taskId = assertDefined((captured['items'] as { id: string }[])[0]).id;

    const organized = await call(client, 'organize', {
      orgId,
      items: [
        {
          ref: 'init',
          kind: 'initiative',
          title: 'Clickable Links Initiative',
          withoutTemplateReason: 'Absolute URL test fixture.',
        },
        {
          ref: 'proj',
          kind: 'project',
          title: 'Clickable Links Project',
          parent: 'init',
          withoutTemplateReason: 'Absolute URL test fixture.',
        },
      ],
    });
    expectAllAbsoluteLinks('organize', organized);
    const placed = organized['placed'] as { ref: string; id: string }[];
    const initiativeId = assertDefined(placed.find((item) => item.ref === 'init')).id;

    expectAllAbsoluteLinks(
      'update',
      await call(client, 'update', {
        orgId,
        entity: 'task',
        scope: { ids: [taskId] },
        set: { priority: 'high' },
      }),
    );
    expectAllAbsoluteLinks('list_work', await call(client, 'list_work', { orgId, entity: 'task' }));
    expectAllAbsoluteLinks('get_tasks', await call(client, 'get_tasks', { orgId, refs: [taskId] }));
    expectAllAbsoluteLinks(
      'get_projects',
      await call(client, 'get_projects', { orgId, refs: [projectId] }),
    );
    expectAllAbsoluteLinks(
      'get_initiatives',
      await call(client, 'get_initiatives', { orgId, refs: [initiativeId] }),
    );
    expectAllAbsoluteLinks(
      'milestones',
      await call(client, 'milestones', {
        orgId,
        project: projectId,
        action: 'create',
        milestones: [{ name: 'Beta' }],
      }),
    );
    expectAllAbsoluteLinks(
      'people',
      await call(client, 'people', { orgId, action: 'add', name: 'Jordan Lee' }),
    );
    expectAllAbsoluteLinks(
      'define_labels',
      await call(client, 'define_labels', {
        orgId,
        labels: [{ name: 'Links' }],
      }),
    );
    expectAllAbsoluteLinks(
      'define_template',
      await call(client, 'define_template', {
        orgId,
        action: 'draft',
        name: 'Quick Check',
        payload: { targetType: 'task', description: '## Goal\nCheck links.' },
      }),
    );
    expectAllAbsoluteLinks(
      'view_work_graph',
      await call(client, 'view_work_graph', {
        orgId,
        scope: { kind: 'project', id: projectId },
      }),
    );

    const started = await call(client, 'plan_start', {
      orgId,
      initiative: initiativeId,
    });
    expectAllAbsoluteLinks('plan_start', started);
    const planId = started['planId'] as string;
    const revision = started['revision'] as number;

    expectAllAbsoluteLinks('plan_read', await call(client, 'plan_read', { planId }));
    await call(client, 'plan_draft', {
      planId,
      revision,
      ops: [
        {
          op: 'upsert_node',
          node: { ref: 'draft_proj', kind: 'project', parentRef: 'root', fields: { title: 'P' } },
        },
      ],
    });
    expectAllAbsoluteLinks(
      'plan_commit',
      await call(client, 'plan_commit', {
        planId,
        refs: ['draft_proj'],
        withoutTemplateReason: 'Absolute URL test fixture.',
      }),
    );
    expectAllAbsoluteLinks('plans', await call(client, 'plans', { action: 'list' }));

    const imported = await call(client, 'import_work', {
      orgId,
      text: [
        'Plan summary:',
        '```docket-import',
        JSON.stringify({
          format: 'docket-import/1',
          title: 'Imported Links',
          items: [{ id: 't1', kind: 'task', title: 'Check imported link' }],
        }),
        '```',
      ].join('\n'),
    });
    expectAllAbsoluteLinks('import_work', imported);

    expectAllAbsoluteLinks(
      'archive',
      await call(client, 'archive', {
        orgId,
        entity: 'task',
        scope: { ids: [taskId] },
      }),
    );
  });
});
