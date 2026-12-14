import { test } from 'node:test';
import process from 'node:process';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolveAndroidPlayStoreUrl } from '@docket/marketing-sites/config';
const preview = process.env['SITE_BUILD_MODE'] === 'preview';
const publicBuild = process.env['SITE_BUILD_MODE'] === 'public';
const output = new URL(
  preview || publicBuild ? '../.cloudflare/output/v0/workers/default/assets/' : '../dist/',
  import.meta.url,
);
const html = readFileSync(new URL('index.html', output), 'utf8');
await test('the independent artifact has resolved metadata and every local resource', () => {
  assert.match(html, /<link[^>]+rel="canonical"/);
  assert.doesNotMatch(
    html,
    /__SITE_URL__|__SIBLING_URL__|__APP_URL__|__API_URL__|__ANDROID_PLAY_STORE_URL__/,
  );
  assert.doesNotMatch(html, /<!-- PLAY_BETA_CTA_START -->|<!-- PLAY_BETA_CTA_END -->/);
  for (const match of html.matchAll(/(?:src|href)="(\/[^"#?]+)"/g)) {
    assert.ok(existsSync(new URL('.' + match[1], output)), match[1]);
  }
  assert.ok(existsSync(new URL('404.html', output)));
});
await test('a visitor can read the product and follow destinations without client rendering', () => {
  assert.match(html, /<main[^>]*>/);
  assert.match(html, /<h1[^>]*>/);
  assert.match(html, /<hypertext-studio-credit>/);
  assert.match(html, /src="\/studio-credit\/studio-credit.mjs"/);
  assert.match(html, /href="mailto:support@clearthedocket.com/);
  assert.doesNotMatch(html, /[↗↳↑↓→←↶↖↘↙]/u);
  assert.doesNotMatch(html, /theme-controls|data-appearance|appearance-init|siblings\/index/);
});

await test('built CSS assets resolve and the artifact meets the static page budgets', () => {
  for (const file of readdirSync(new URL('assets/', output))) {
    const asset = new URL('assets/' + file, output);
    assert.ok(statSync(asset).size <= 512 * 1024, file + ' exceeds the 512 KiB asset budget');
    if (!file.endsWith('.css')) continue;
    const css = readFileSync(asset, 'utf8');
    for (const match of css.matchAll(/url\(["']?(\/[^"')]+)["']?\)/g)) {
      assert.ok(existsSync(new URL('.' + match[1], output)), match[1]);
    }
  }
  const scripts = readdirSync(new URL('assets/', output)).filter((file) => file.endsWith('.js'));
  const scriptBytes = scripts.reduce(
    (sum, file) => sum + statSync(new URL('assets/' + file, output)).size,
    0,
  );
  assert.ok(scriptBytes <= 8 * 1024, 'Optional appearance enhancement exceeds 8 KiB');
});

/** Count the files that will actually be deployed. @param {URL} directory @returns {number} */
function artifactSize(directory) {
  return readdirSync(directory).reduce((total, name) => {
    const child = new URL(name, directory);
    return (
      total +
      (statSync(child).isDirectory()
        ? artifactSize(new URL(name + '/', directory))
        : statSync(child).size)
    );
  }, 0);
}
await test('the whole independent artifact is below one MiB', () => {
  assert.ok(artifactSize(output) <= 1024 * 1024);
});

await test('Play store URL validator accepts only trusted Docket listings and tracks', () => {
  assert.equal(
    resolveAndroidPlayStoreUrl('https://play.google.com/apps/testing/studio.hypertext.apps.docket'),
    'https://play.google.com/apps/testing/studio.hypertext.apps.docket',
  );
  assert.equal(
    resolveAndroidPlayStoreUrl(
      'https://play.google.com/store/apps/details?id=studio.hypertext.apps.docket',
    ),
    'https://play.google.com/store/apps/details?id=studio.hypertext.apps.docket',
  );
  assert.equal(resolveAndroidPlayStoreUrl('https://play.google.com/apps/testing/com.other'), '');
  assert.equal(
    resolveAndroidPlayStoreUrl('http://play.google.com/apps/testing/studio.hypertext.apps.docket'),
    '',
  );
  assert.equal(resolveAndroidPlayStoreUrl(''), '');
});

await test('robots.txt blocks indexing outside public builds', () => {
  const robots = readFileSync(new URL('robots.txt', output), 'utf8');
  if (publicBuild) {
    assert.match(robots, /Allow: \//);
  } else {
    assert.match(robots, /Disallow: \//);
  }
});

if (preview) {
  await test('hosted previews exclude indexing and contain no local destinations', () => {
    assert.match(html, /name="robots" content="noindex,nofollow"/);
    assert.doesNotMatch(html, /https?:\/\/(?:localhost|127\.0\.0\.1)/);
    assert.match(readFileSync(new URL('404.html', output), 'utf8'), /content="noindex"/);
  });
}
