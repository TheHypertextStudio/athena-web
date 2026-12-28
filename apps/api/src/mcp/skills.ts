/**
 * `@docket/api` -- Docket's agent skills over MCP.
 *
 * @remarks
 * The Docket plugin's skills (`plugins/docket/skills`) reach Claude and Codex as a plugin. Every
 * other MCP host gets the same text from this server, in three forms so each kind of host can use
 * one: a prompt per skill (`prompts/get`), a resource per skill and per linked reference
 * (`docket://skills/{name}`, `docket://skills/files/{path}`, indexed at `docket://skills`), and the
 * read-only `get_skill` tool for hosts that only call tools. All three serve byte-identical text
 * from {@link SKILL_CATALOG}, which is generated from the plugin and never edited by hand.
 *
 * Skills are public product guidance, like the server-defined prompts in `prompts.ts`: they read no
 * data and need no scope. Work still happens through the scoped tools the skills direct a host to.
 */
import type {
  CallToolResult,
  GetPromptResult,
  ReadResourceResult,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

import type { McpRegistrar } from './catalog';
import { errorResult } from './result';
import { SKILL_INDEX_URI, type SkillCatalog } from './skill-catalog';
import { SKILL_CATALOG } from './skill-catalog.generated';

/** The skill a host should load before substantive work. */
export const ENTRY_SKILL = 'work-on';

/** Server-instructions sentence that points every host at the entry skill. */
export const SKILL_INSTRUCTIONS = `Docket's skills are served by this server. Before substantive work, call get_skill with name "${ENTRY_SKILL}" (or read docket://skills/${ENTRY_SKILL}) and follow it; read docket://skills for the rest.`;

/** Server-instructions rule keeping internal IDs out of user-facing chat prose. */
export const REPLY_FORMATTING_GUIDANCE =
  'Keep ULIDs (orgId, planId, teamId, actorId, entity IDs, and changeSetId) strictly inside tool calls and internal undo context. In user-facing replies, refer to initiatives, projects, programs, tasks, and plans by human title (and short human key if available) or as a clickable Markdown link ([Title](https://...)) using the returned absolute href — never dump raw ULIDs, changeSetId values, or relative /orgs/... paths unless the user explicitly asks for raw IDs.';

/** Build a markdown read result for one catalog entry. */
function markdownRead(uri: string, text: string): ReadResourceResult {
  return { contents: [{ uri, mimeType: 'text/markdown', text }] };
}

/**
 * Answer a `get_skill` call.
 *
 * @param catalog - The skill catalog to search.
 * @param name - The requested skill name.
 * @returns the skill text with its metadata as structured content, or a `not_found` error result
 *   naming the skills that exist so the caller can correct itself.
 */
export function getSkillResult(catalog: SkillCatalog, name: string): CallToolResult {
  const skill = catalog.skills.find((candidate) => candidate.name === name);
  if (!skill) {
    const names = catalog.skills.map((candidate) => candidate.name).join(', ');
    return errorResult(`not_found: No Docket skill is named "${name}".\n  skills: ${names}`);
  }
  return { content: [{ type: 'text', text: skill.text }], structuredContent: { ...skill } };
}

/**
 * Register every skill as a prompt, a resource and a `get_skill` result.
 *
 * @param server - The per-request registrar.
 * @param catalog - The catalog to serve; the generated plugin catalog unless a test supplies one.
 */
export function registerSkills(server: McpRegistrar, catalog: SkillCatalog = SKILL_CATALOG): void {
  registerSkillPrompts(server, catalog);
  registerSkillIndex(server, catalog);
  registerGetSkill(server, catalog);
}

/** Serve each skill as a prompt and a resource, and each linked file as a resource. */
function registerSkillPrompts(server: McpRegistrar, catalog: SkillCatalog): void {
  for (const skill of catalog.skills) {
    server.registerPrompt(
      skill.name,
      { title: `Docket skill: ${skill.name}`, description: skill.description },
      (): GetPromptResult => ({
        description: skill.description,
        messages: [{ role: 'user', content: { type: 'text', text: skill.text } }],
      }),
    );
    server.registerResource(
      `skill-${skill.name}`,
      skill.uri,
      {
        title: `Docket skill: ${skill.name}`,
        description: skill.description,
        mimeType: 'text/markdown',
      },
      () => markdownRead(skill.uri, skill.text),
    );
  }

  for (const file of catalog.files) {
    server.registerResource(
      `skill-file-${file.path}`,
      file.uri,
      { title: `Docket skill reference: ${file.path}`, mimeType: 'text/markdown' },
      () => markdownRead(file.uri, file.text),
    );
  }
}

/** Serve the `docket://skills` index that names the entry skill and lists the rest. */
function registerSkillIndex(server: McpRegistrar, catalog: SkillCatalog): void {
  server.registerResource(
    'skills',
    SKILL_INDEX_URI,
    {
      title: 'Docket skills',
      description: `Every Docket skill with when to use it. Start with docket://skills/${ENTRY_SKILL}.`,
      mimeType: 'application/json',
    },
    (): ReadResourceResult => ({
      contents: [
        {
          uri: SKILL_INDEX_URI,
          mimeType: 'application/json',
          text: JSON.stringify(
            {
              entry: ENTRY_SKILL,
              skills: catalog.skills.map(({ name, description, uri }) => ({
                name,
                description,
                uri,
              })),
            },
            null,
            2,
          ),
        },
      ],
    }),
  );
}

/** Serve `get_skill`, for hosts that read neither prompts nor resources. */
function registerGetSkill(server: McpRegistrar, catalog: SkillCatalog): void {
  server.registerTool(
    'get_skill',
    {
      title: 'Get a Docket skill',
      description: `Read a Docket skill's instructions. Call with "${ENTRY_SKILL}" before substantive work.\n\nLinks inside point to docket://skills resources.`,
      inputSchema: {
        name: z
          .string()
          .min(1)
          .describe(`Skill name: ${catalog.skills.map((skill) => skill.name).join(', ')}.`),
      },
      outputSchema: {
        name: z.string(),
        description: z.string(),
        uri: z.string(),
        text: z.string(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) => getSkillResult(catalog, input.name),
  );
}
