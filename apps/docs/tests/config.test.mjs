import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const docs = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const MINTLIFY_SCHEMA = 'https://mintlify.com/docs.json';

function inside(root, target) {
  const offset = relative(root, target);
  return offset !== '..' && !offset.startsWith(`..${sep}`) && !isAbsolute(offset);
}

function collectPages(value) {
  if (Array.isArray(value)) return value.flatMap(collectPages);
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) =>
    key === 'pages' && Array.isArray(child)
      ? child.flatMap((page) => (typeof page === 'string' ? [page] : collectPages(page)))
      : collectPages(child),
  );
}

test('docs.json preserves Docket appearance, navigation, redirects, and links', () => {
  assert.equal(existsSync(join(docs, 'docs.site.json')), false, 'docs.site.json must stay deleted');
  const configPath = join(docs, 'docs.json');
  assert.equal(lstatSync(configPath).isSymbolicLink(), false, 'docs.json must not be a symlink');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  assert.equal(typeof config, 'object');
  assert.notEqual(config, null);
  assert.equal(Array.isArray(config), false);
  assert.equal(config.$schema, MINTLIFY_SCHEMA);
  assert.equal(config.theme, 'maple');
  assert.equal(config.fonts.heading.family, 'Onest');
  assert.equal(config.fonts.body.family, 'Onest');
  assert.equal(config.navbar.primary.href, 'https://clearthedocket.com');
  assert.equal(config.redirects.length, 6);
});

test('every local navigation target resolves inside apps/docs', () => {
  const config = JSON.parse(readFileSync(join(docs, 'docs.json'), 'utf8'));
  const pages = collectPages(config.navigation);
  assert.ok(pages.length > 0);
  for (const page of pages) {
    if (/^https:\/\//.test(page)) continue;
    const pathname = page.split(/[?#]/)[0];
    const target = resolve(docs, pathname.replace(/^\//, ''));
    assert.ok(
      inside(docs, target) && !pathname.includes('\\'),
      `Navigation target must stay inside apps/docs: ${page}`,
    );
    const file = [`${target}.mdx`, `${target}.md`].find(existsSync);
    assert.ok(file, `Missing navigation target: ${page}`);
    assert.ok(inside(docs, realpathSync(file)), `Navigation target escapes apps/docs: ${page}`);
  }
});
