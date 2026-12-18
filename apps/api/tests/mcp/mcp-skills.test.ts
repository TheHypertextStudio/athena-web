/** Docket's plugin skills reach every MCP host as prompts, resources and the get_skill tool. */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { readPluginFiles } from '../../scripts/skill-catalog-policy';
import { SKILL_CATALOG } from '../../src/mcp/skill-catalog.generated';
import { resetAuthMocks } from '../support/auth-mock';
import { getMigratedDb } from '../support/db';
import { seedMcpUpdateOrg } from './mcp-update-tool-fixtures';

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

/** Connect a client to the real Docket MCP server for a seeded caller. */
async function connect(): Promise<Client> {
  const seed = await seedMcpUpdateOrg(schema.db, schema, ['view']);
  const { buildServer } = await import('../../src/mcp/server');
  const server = buildServer(seed.ctx);
  const client = new Client({ name: 'gemini-like-host', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  open.push({ client, server });
  return client;
}

async function listAll<T>(
  page: (cursor?: string) => Promise<{ items: T[]; nextCursor?: string | undefined }>,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const next = await page(cursor);
    items.push(...next.items);
    cursor = next.nextCursor;
  } while (cursor);
  return items;
}

const pluginSkillNames = [...readPluginFiles().keys()]
  .map((path) => /^skills\/([^/]+)\/SKILL\.md$/.exec(path)?.[1])
  .filter((name): name is string => name !== undefined)
  .sort();

function text(result: CallToolResult): string {
  const block = result.content[0];
  if (block?.type !== 'text') throw new Error('Expected a text block');
  return block.text;
}

describe('Docket skills over MCP', () => {
  it('lists every plugin skill beside the existing prompts', async () => {
    const client = await connect();
    const prompts = await listAll(async (cursor) => {
      const page = await client.listPrompts(cursor ? { cursor } : undefined);
      return { items: page.prompts, nextCursor: page.nextCursor };
    });
    const names = prompts.map((prompt) => prompt.name);
    expect(pluginSkillNames).toHaveLength(SKILL_CATALOG.skills.length);
    expect(names).toEqual(
      expect.arrayContaining(['docket_system', 'task_brief', 'standup', ...pluginSkillNames]),
    );
    expect(names).toHaveLength(3 + pluginSkillNames.length);
  });

  it('serves byte-identical text through prompts/get, resources/read and get_skill', async () => {
    const client = await connect();
    for (const skill of SKILL_CATALOG.skills) {
      const prompt = await client.getPrompt({ name: skill.name });
      const promptText = (prompt.messages[0]?.content as { text: string }).text;
      const resource = await client.readResource({ uri: skill.uri });
      const tool = (await client.callTool({
        name: 'get_skill',
        arguments: { name: skill.name },
      })) as CallToolResult;

      expect(promptText).toBe(skill.text);
      expect(resource.contents[0]).toMatchObject({ uri: skill.uri, mimeType: 'text/markdown' });
      expect((resource.contents[0] as { text: string }).text).toBe(promptText);
      expect(text(tool)).toBe(promptText);
      expect(tool.structuredContent).toMatchObject({ name: skill.name, uri: skill.uri });
      expect(promptText).not.toMatch(/\]\((?!https?:|docket:|#)[^)]+\)/);
    }
  });

  it('resolves every link a skill makes to a readable resource', async () => {
    const client = await connect();
    const workOn = await client.readResource({ uri: 'docket://skills/work-on' });
    const links = [
      ...(workOn.contents[0] as { text: string }).text.matchAll(/\((docket:\/\/skills\/[^)#]+)/g),
    ].flatMap((match) => (match[1] ? [match[1]] : []));
    expect(links).toContain('docket://skills/files/references/agent-work.md');
    for (const uri of links) {
      const read = await client.readResource({ uri });
      expect((read.contents[0] as { text: string }).text.length).toBeGreaterThan(0);
    }
  });

  it('indexes the skills and tells hosts to load work-on first', async () => {
    const client = await connect();
    const index = await client.readResource({ uri: 'docket://skills' });
    const parsed = JSON.parse((index.contents[0] as { text: string }).text) as {
      entry: string;
      skills: { name: string; uri: string }[];
    };
    expect(parsed.entry).toBe('work-on');
    expect(parsed.skills.map((skill) => skill.name).sort()).toEqual(pluginSkillNames);
    expect(client.getInstructions()).toContain('get_skill with name "work-on"');

    const tools = await listAll(async (cursor) => {
      const page = await client.listTools(cursor ? { cursor } : undefined);
      return { items: page.tools, nextCursor: page.nextCursor };
    });
    expect(tools.find((tool) => tool.name === 'get_skill')?.annotations).toMatchObject({
      readOnlyHint: true,
    });
  });

  it('answers an unknown skill name with a not-found error naming the real skills', async () => {
    const client = await connect();
    const result = (await client.callTool({
      name: 'get_skill',
      arguments: { name: 'make-coffee' },
    })) as CallToolResult;
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('not_found');
    expect(text(result)).toContain('make-coffee');
    expect(text(result)).toContain('work-on');
  });
});
