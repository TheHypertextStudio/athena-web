/**
 * The shape of Docket's MCP skill catalog, generated from `plugins/docket/skills`.
 *
 * @remarks
 * `scripts/skill-catalog-policy.ts` builds the catalog and `skill-catalog.generated.ts` holds it;
 * `skills.ts` serves it as prompts, resources and the `get_skill` tool.
 */

/** URI of the skill index resource. */
export const SKILL_INDEX_URI = 'docket://skills';

/** URI prefix of non-skill plugin files a skill links to. */
export const SKILL_FILE_URI_PREFIX = 'docket://skills/files/';

/** One skill, ready to serve as an MCP prompt, resource and tool result. */
export interface SkillCatalogSkill {
  /** The skill's `name` from its front matter; also its directory name. */
  readonly name: string;
  /** The skill's `description` from its front matter: when a host should load it. */
  readonly description: string;
  /** `docket://skills/{name}`. */
  readonly uri: string;
  /** The `SKILL.md` body without front matter, with relative links resolved to `docket://` URIs. */
  readonly text: string;
}

/** A non-skill plugin file that at least one skill links to. */
export interface SkillCatalogFile {
  /** Path relative to the plugin root, with forward slashes. */
  readonly path: string;
  /** `docket://skills/files/{path}`. */
  readonly uri: string;
  /** The file's text, with relative links resolved to `docket://` URIs. */
  readonly text: string;
}

/** The generated catalog: every skill and every plugin file reachable from one by a link. */
export interface SkillCatalog {
  readonly skills: readonly SkillCatalogSkill[];
  readonly files: readonly SkillCatalogFile[];
}
