/** The skill catalog is generated from plugins/docket/skills and stays in step with it. */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  GENERATED_PATH,
  SkillCatalogError,
  buildSkillCatalog,
  readPluginFiles,
  renderSkillCatalogModule,
} from '../../scripts/skill-catalog-policy';

const SKILL = (name: string, body: string): string =>
  `---\nname: ${name}\ndescription: Use when testing ${name}.\n---\n\n${body}`;

function fixture(files: Record<string, string>): Map<string, string> {
  return new Map(Object.entries(files));
}

describe('buildSkillCatalog', () => {
  it('serves each SKILL.md body without front matter and resolves links to docket URIs', () => {
    const catalog = buildSkillCatalog(
      fixture({
        'skills/alpha/SKILL.md': SKILL(
          'alpha',
          'Read [guide](../../references/guide.md#start), [beta](../beta/SKILL.md), [local](references/notes.md) and [web](https://example.com/x).\n',
        ),
        'skills/alpha/references/notes.md': 'Back to [guide](../../../references/guide.md).\n',
        'skills/beta/SKILL.md': SKILL('beta', 'No links.\n'),
        'references/guide.md': 'Guide.\n',
        'references/unlinked.md': 'Never linked.\n',
      }),
    );

    expect(catalog.skills.map((skill) => skill.name)).toEqual(['alpha', 'beta']);
    const alpha = catalog.skills[0];
    expect(alpha).toEqual({
      name: 'alpha',
      description: 'Use when testing alpha.',
      uri: 'docket://skills/alpha',
      text: 'Read [guide](docket://skills/files/references/guide.md#start), [beta](docket://skills/beta), [local](docket://skills/files/skills/alpha/references/notes.md) and [web](https://example.com/x).\n',
    });
    expect(catalog.files).toEqual([
      {
        path: 'references/guide.md',
        uri: 'docket://skills/files/references/guide.md',
        text: 'Guide.\n',
      },
      {
        path: 'skills/alpha/references/notes.md',
        uri: 'docket://skills/files/skills/alpha/references/notes.md',
        text: 'Back to [guide](docket://skills/files/references/guide.md).\n',
      },
    ]);
  });

  it.each([
    [
      'a link to a missing file',
      { 'skills/a/SKILL.md': SKILL('a', '[x](gone.md)') },
      'missing file',
    ],
    [
      'a link outside the plugin',
      { 'skills/a/SKILL.md': SKILL('a', '[x](../../../x.md)') },
      'outside',
    ],
    ['a name that differs from its directory', { 'skills/a/SKILL.md': SKILL('b', '') }, 'name: a'],
    ['no front matter', { 'skills/a/SKILL.md': '# A\n' }, 'no front matter'],
    ['no skills at all', { 'README.md': '# Plugin\n' }, 'no skills'],
  ])('rejects %s', (_label, files, message) => {
    expect(() => buildSkillCatalog(fixture(files))).toThrow(SkillCatalogError);
    expect(() => buildSkillCatalog(fixture(files))).toThrow(message);
  });

  it('reads a plugin directory from disk', () => {
    const root = mkdtempSync(join(tmpdir(), 'skills-'));
    const write = (path: string, text: string): void => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    };
    write('skills/alpha/SKILL.md', SKILL('alpha', 'Body.\n'));
    write('assets/logo.png', 'not text');
    const files = readPluginFiles(root);
    expect([...files.keys()]).toEqual(['skills/alpha/SKILL.md']);
    expect(() => readPluginFiles(join(root, 'assets'))).toThrow(SkillCatalogError);
  });
});

describe('committed skill catalog', () => {
  it('matches plugins/docket/skills exactly, so no skill is missing from MCP', () => {
    const expected = renderSkillCatalogModule(buildSkillCatalog(readPluginFiles()));
    expect(
      readFileSync(GENERATED_PATH, 'utf8'),
      'Run `pnpm --filter @docket/api skills:generate` and commit the result.',
    ).toBe(expected);
  });
});
