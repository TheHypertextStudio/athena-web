/**
 * Derive the MCP skill catalog from the Docket plugin's `skills/` directory.
 *
 * @remarks
 * `plugins/docket/skills` is the single source for Docket's agent skills. Claude and Codex load it
 * as a plugin; every other MCP host (Gemini, ChatGPT, Ada, Athena) reads the same text through the
 * prompts, resources and `get_skill` tool that `src/mcp/skills.ts` registers from the generated
 * catalog. The catalog is generated, never hand-copied, so editing a `SKILL.md` and running
 * `pnpm --filter @docket/api skills:generate` changes all three surfaces at once.
 *
 * Relative Markdown links are rewritten to `docket://` URIs: a link to another skill's `SKILL.md`
 * becomes `docket://skills/{name}` and a link to any other plugin file becomes
 * `docket://skills/files/{path}`, where `path` is relative to the plugin root. Every linked file is
 * included, transitively, so a host can follow each link with `resources/read`. A link that leaves
 * the plugin or names a missing file fails generation instead of shipping a dead reference.
 *
 * `tests/mcp/skill-catalog.test.ts` asserts the committed output equals what this policy produces,
 * so a skill added to the plugin but missing from the catalog fails the API test suite.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SKILL_FILE_URI_PREFIX,
  type SkillCatalog,
  type SkillCatalogFile,
  type SkillCatalogSkill,
} from '../src/mcp/skill-catalog';

/** Absolute path of the plugin root the catalog is read from. */
export const PLUGIN_ROOT = fileURLToPath(new URL('../../../plugins/docket', import.meta.url));

/** Absolute path of the committed, generated catalog module. */
export const GENERATED_PATH = fileURLToPath(
  new URL('../src/mcp/skill-catalog.generated.ts', import.meta.url),
);

/** Raised when the plugin's skills cannot be turned into a consistent catalog. */
export class SkillCatalogError extends Error {
  override readonly name = 'SkillCatalogError';
}

const SKILL_PATH = /^skills\/([a-z0-9-]+)\/SKILL\.md$/;
const NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
/** Inline Markdown links and images: `[label](target)` or `[label](target "title")`. */
const LINK = /(\]\()([^)\s]+)((?:\s+"[^"]*")?\))/g;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Read `name` and `description` from a single-line YAML front matter block. */
function parseFrontMatter(
  path: string,
  source: string,
): { fields: Map<string, string>; body: string } {
  if (!source.startsWith('---\n')) throw new SkillCatalogError(`${path} has no front matter.`);
  const end = source.indexOf('\n---\n', 4);
  if (end === -1) throw new SkillCatalogError(`${path} has an unterminated front matter block.`);
  const fields = new Map<string, string>();
  for (const line of source.slice(4, end).split('\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0) throw new SkillCatalogError(`${path} front matter line is not "key: value".`);
    fields.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }
  return { fields, body: source.slice(end + 5).replace(/^\n+/, '') };
}

/** The `docket://` URI a plugin-relative path is served at. */
function uriForPath(path: string): string {
  const skill = SKILL_PATH.exec(path);
  return skill ? `docket://skills/${skill[1]}` : `${SKILL_FILE_URI_PREFIX}${path}`;
}

/**
 * Rewrite every relative link in `text` to its `docket://` URI and report the files it names.
 *
 * @param fromPath - Plugin-relative path of the file holding the links.
 * @param text - The file's text.
 * @param files - Every plugin file by plugin-relative path.
 * @returns the rewritten text and the plugin-relative paths it links to.
 * @throws {SkillCatalogError} When a link leaves the plugin or names a file that does not exist.
 */
function resolveLinks(
  fromPath: string,
  text: string,
  files: ReadonlyMap<string, string>,
): { text: string; linked: string[] } {
  const linked: string[] = [];
  const rewritten = text.replace(LINK, (match, open: string, target: string, close: string) => {
    if (SCHEME.test(target) || target.startsWith('#') || target.startsWith('/')) return match;
    const hash = target.indexOf('#');
    const file = hash === -1 ? target : target.slice(0, hash);
    const anchor = hash === -1 ? '' : target.slice(hash);
    const path = posix.normalize(posix.join(posix.dirname(fromPath), file));
    if (path.startsWith('../') || path === '..') {
      throw new SkillCatalogError(`${fromPath} links outside the plugin: ${target}`);
    }
    if (!files.has(path))
      throw new SkillCatalogError(`${fromPath} links to a missing file: ${target}`);
    linked.push(path);
    return `${open}${uriForPath(path)}${anchor}${close}`;
  });
  return { text: rewritten, linked };
}

/** Validate one SKILL.md and resolve its links. */
function readSkill(
  path: string,
  directory: string,
  source: string,
  files: ReadonlyMap<string, string>,
): { skill: SkillCatalogSkill; linked: string[] } {
  const { fields, body } = parseFrontMatter(path, source);
  const name = fields.get('name');
  const description = fields.get('description');
  if (name !== directory || !NAME_PATTERN.test(name)) {
    throw new SkillCatalogError(`${path} must declare name: ${directory}.`);
  }
  if (name === 'files') throw new SkillCatalogError('A skill may not be named "files".');
  if (!description) throw new SkillCatalogError(`${path} has no description.`);
  const resolved = resolveLinks(path, body, files);
  return {
    skill: { name, description, uri: uriForPath(path), text: resolved.text },
    linked: resolved.linked,
  };
}

/**
 * Build the catalog from the plugin's files.
 *
 * @param files - Every plugin file's text, keyed by path relative to the plugin root.
 * @returns skills sorted by name, and linked files sorted by path.
 * @throws {SkillCatalogError} When a skill's front matter is invalid or a link cannot be resolved.
 */
export function buildSkillCatalog(files: ReadonlyMap<string, string>): SkillCatalog {
  const skills: SkillCatalogSkill[] = [];
  const pending: string[] = [];
  for (const [path, source] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const directory = SKILL_PATH.exec(path)?.[1];
    if (directory === undefined) continue;
    const { skill, linked } = readSkill(path, directory, source, files);
    pending.push(...linked);
    skills.push(skill);
  }
  if (skills.length === 0) throw new SkillCatalogError('The plugin has no skills.');

  const included = new Map<string, SkillCatalogFile>();
  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    const source = files.get(path);
    if (source === undefined || SKILL_PATH.test(path) || included.has(path)) continue;
    const resolved = resolveLinks(path, source, files);
    included.set(path, { path, uri: uriForPath(path), text: resolved.text });
    pending.push(...resolved.linked);
  }
  const linkedFiles = [...included.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
  return { skills, files: linkedFiles };
}

/** Read every text file under the plugin root, keyed by plugin-relative path. */
export function readPluginFiles(root: string = PLUGIN_ROOT): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (relative: string): void => {
    for (const entry of readdirSync(resolve(root, relative))) {
      const path = relative ? `${relative}/${entry}` : entry;
      const absolute = resolve(root, path);
      if (statSync(absolute).isDirectory()) walk(path);
      else if (/\.(md|ya?ml|json)$/.test(entry)) files.set(path, readFileSync(absolute, 'utf8'));
    }
  };
  if (!existsSync(resolve(root, 'skills'))) {
    throw new SkillCatalogError(`No skills directory under ${root}.`);
  }
  walk('');
  return files;
}

/** Render the catalog as the committed TypeScript module. */
export function renderSkillCatalogModule(catalog: SkillCatalog): string {
  return [
    '// Generated by `pnpm --filter @docket/api skills:generate` from plugins/docket/skills.',
    '// Do not edit: change the SKILL.md files and regenerate. See scripts/skill-catalog-policy.ts.',
    "import type { SkillCatalog } from './skill-catalog';",
    '',
    "/** Docket's plugin skills and their linked files, as `src/mcp/skills.ts` serves them. */",
    `export const SKILL_CATALOG: SkillCatalog = ${JSON.stringify(catalog, null, 2)};`,
    '',
  ].join('\n');
}
