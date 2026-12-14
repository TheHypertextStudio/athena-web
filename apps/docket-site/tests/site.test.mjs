import { test } from 'node:test';
import process from 'node:process';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolveAndroidPlayStoreUrl } from '@docket/marketing-sites/config';

const preview = process.env['SITE_BUILD_MODE'] === 'preview';
const publicBuild = process.env['SITE_BUILD_MODE'] === 'public';
const playBetaExpected =
  resolveAndroidPlayStoreUrl(process.env['VITE_ANDROID_PLAY_STORE_URL']) !== '';
const cloudflareAssets = new URL(
  '../.cloudflare/output/v0/workers/default/assets/',
  import.meta.url,
);
const distAssets = new URL('../dist/', import.meta.url);
const output =
  preview || publicBuild || existsSync(new URL('index.html', cloudflareAssets))
    ? cloudflareAssets
    : distAssets;
const pages = ['index.html', 'download/index.html', 'pricing/index.html', 'developers/index.html'];
const documents = pages.map((page) => ({
  page,
  html: readFileSync(new URL(page, output), 'utf8'),
}));
const html = documents[0].html;

await test('every independent page has resolved metadata and local destinations', () => {
  for (const { page, html: content } of documents) {
    assert.match(content, /<link[^>]+rel="canonical"/, page);
    assert.doesNotMatch(
      content,
      /__SITE_URL__|__SIBLING_URL__|__APP_URL__|__API_URL__|__ANDROID_PLAY_STORE_URL__/,
      page,
    );
    assert.doesNotMatch(content, /<!-- PLAY_BETA_CTA_START -->|<!-- PLAY_BETA_CTA_END -->/, page);
    for (const match of content.matchAll(/(?:src|href)="(\/[^"#?]+)"/g)) {
      const target = new URL('.' + match[1], output);
      assert.ok(existsSync(target), `${page} -> ${match[1]}`);
      if (match[1].endsWith('/')) {
        assert.ok(existsSync(new URL('index.html', target)), `${page} -> ${match[1]}index.html`);
      }
    }
  }
  assert.ok(existsSync(new URL('404.html', output)));
});

await test('a visitor can read every page and follow destinations without client rendering', () => {
  for (const { page, html: content } of documents) {
    assert.match(content, /<main[^>]*>/, page);
    assert.match(content, /<h1[^>]*>/, page);
    assert.match(content, /<hypertext-studio-credit>/, page);
    assert.match(content, /src="\/studio-credit\/studio-credit\.mjs"/, page);
    assert.match(content, /href="mailto:support@clearthedocket\.com/, page);
    assert.doesNotMatch(content, /[↗↳↑↓→←↶↖↘↙·]/u, page);
    assert.doesNotMatch(
      content,
      /class="(?:hero-schematic|spec-tag|subpage-summary|platform-badge)"|RELEASE STATUS\s*\/\//i,
      page,
    );
    assert.doesNotMatch(
      content,
      /theme-controls|data-appearance|appearance-init|siblings\/index/,
      page,
    );
  }
  assert.match(html, /class="outcome-hero wrap"/);
  assert.match(html, /class="athena-briefing-paper"/);
  assert.doesNotMatch(html, /id="systems"|Streamable HTTP|PKCE|OAuth 2\.1/i);
  assert.match(html, /id="surfaces"/);
  if (playBetaExpected) {
    assert.match(html, /Join Android beta/);
    assert.match(documents[1].html, /Join Android beta/);
  } else {
    assert.doesNotMatch(html, /Join Android beta/);
    assert.doesNotMatch(documents[1].html, /Join Android beta/);
  }
  const redirectsPath = new URL(
    '_redirects',
    existsSync(new URL('_redirects', output)) ? output : new URL('../public/', import.meta.url),
  );
  assert.match(readFileSync(redirectsPath, 'utf8'), /^\/android\/\s+\/download\/#android\s+301/m);
  assert.match(
    readFileSync(redirectsPath, 'utf8'),
    /^\/security\/\s+\/pricing\/#billing-rules\s+301/m,
  );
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
  assert.ok(scriptBytes <= 8 * 1024, 'Optional enhancement script exceeds 8 KiB');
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
    for (const { page, html: content } of documents) {
      assert.match(content, /name="robots" content="noindex,nofollow"/, page);
      assert.doesNotMatch(content, /https?:\/\/(?:localhost|127\.0\.0\.1)/, page);
    }
    assert.match(readFileSync(new URL('404.html', output), 'utf8'), /content="noindex"/);
  });
}
