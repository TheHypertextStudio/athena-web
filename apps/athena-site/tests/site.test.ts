import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import process from 'node:process';
import { test } from 'node:test';

const preview = process.env['SITE_BUILD_MODE'] === 'preview';
const stagingBuild = process.env['SITE_BUILD_MODE'] === 'staging';
const publicBuild = process.env['SITE_BUILD_MODE'] === 'public';
const cloudflareAssets = new URL(
  '../.cloudflare/output/v1/workers/default/assets/',
  import.meta.url,
);
const distAssets = new URL('../dist/', import.meta.url);
const output =
  preview || stagingBuild || publicBuild || existsSync(new URL('index.html', cloudflareAssets))
    ? cloudflareAssets
    : distAssets;
const html = readFileSync(new URL('index.html', output), 'utf8');

function artifactSize(directory: URL): number {
  return readdirSync(directory).reduce((total, name) => {
    const child = new URL(name, directory);
    return (
      total +
      (statSync(child).isDirectory()
        ? artifactSize(new URL(`${name}/`, directory))
        : statSync(child).size)
    );
  }, 0);
}

await test('the independent artifact has resolved metadata, OG tags, CSP-safe assets, and local links', () => {
  assert.match(html, /<link[^>]+rel="canonical"/);
  assert.match(
    html,
    /<meta[^>]+property="og:image"[^>]+content="https?:\/\/[^"]+\/assets\/og-card\.jpg"/,
  );
  assert.match(html, /<meta[^>]+property="og:image:alt"[^>]+content="[^"]+"/);
  assert.match(html, /<meta[^>]+name="twitter:card"[^>]+content="summary_large_image"/);
  assert.doesNotMatch(
    html,
    /__SITE_URL__|__SIBLING_URL__|__APP_URL__|__API_URL__|__ANDROID_PLAY_STORE_URL__/,
  );
  assert.doesNotMatch(html, /\/open["'?]/, 'index.html must not link to legacy /open route');
  assert.doesNotMatch(html, /docket-api\.hypertext\.studio/, 'index.html leaked legacy API host');
  if (publicBuild) {
    assert.doesNotMatch(
      html,
      /\.workers\.dev/i,
      'index.html leaked workers.dev host in public build',
    );
    assert.doesNotMatch(html, /https?:\/\/(?:localhost|127\.0\.0\.1)/);
  }
  assert.doesNotMatch(html, /<style\b/i, 'index.html must not inline <style> tags under CSP');
  for (const script of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = script[1];
    const body = script[2].trim();
    assert.ok(
      /\bsrc=/.test(attrs) || body.length === 0,
      'index.html must not emit inline executable scripts under script-src self',
    );
  }
  for (const match of html.matchAll(/(?:src|href)="(\/[^"#?]+)"/g)) {
    const href = match[1];
    assert.ok(existsSync(new URL(`.${href}`, output)), href);
  }
  assert.ok(existsSync(new URL('404.html', output)));
  if (publicBuild) {
    assert.ok(existsSync(new URL('sitemap-index.xml', output)));
    assert.ok(existsSync(new URL('sitemap.xml', output)));
  }
});

await test('source files contain zero hardcoded internal URLs or workers.dev hosts', () => {
  const srcRoot = new URL('../src/', import.meta.url);
  const scan = (dir: URL): void => {
    for (const entry of readdirSync(dir)) {
      const child = new URL(entry, dir);
      if (statSync(child).isDirectory()) {
        scan(new URL(`${entry}/`, dir));
        continue;
      }
      if (!/\.(?:astro|ts|js|md|css)$/.test(entry)) continue;
      const content = readFileSync(child, 'utf8');
      assert.doesNotMatch(
        content,
        /https?:\/\/(?:[a-z0-9-]+\.)*clearthedocket\.com|https?:\/\/[a-z0-9-]+\.workers\.dev|docket-api\.hypertext\.studio|\/open\b/i,
        `hardcoded internal URL in ${child.pathname}`,
      );
    }
  };
  scan(srcRoot);
});

await test('a visitor can read the product and follow destinations without client rendering', () => {
  assert.match(html, /<main[^>]*>/);
  assert.match(html, /<h1[^>]*>/);
  assert.match(html, /<hypertext-studio-credit>/);
  assert.match(html, /src="\/studio-credit\/studio-credit\.mjs"/);
  assert.match(html, /<form[^>]+data-waitlist-form/);
  assert.match(html, /action="https?:\/\/[^"]+\/v1\/public\/waitlist"/);
  assert.match(html, /name="email"[^>]+type="email"/);
  assert.match(html, /href="mailto:support@clearthedocket.com"/);
  assert.doesNotMatch(
    html,
    /\bthe\s+hypertext\s+studio\b/i,
    'index.html used forbidden "the Hypertext Studio" phrasing',
  );
  assert.doesNotMatch(html, /[↗↳↑↓→←↶↖↘↙·]/u);
  assert.doesNotMatch(html, /theme-controls|data-appearance|appearance-init|siblings\/index/);
});

await test('built CSS assets resolve and static page budgets hold', () => {
  for (const file of readdirSync(new URL('assets/', output))) {
    const asset = new URL(`assets/${file}`, output);
    if (statSync(asset).isDirectory()) continue;
    assert.ok(statSync(asset).size <= 512 * 1024, `${file} exceeds the 512 KiB asset budget`);
    if (!file.endsWith('.css')) continue;
    const css = readFileSync(asset, 'utf8');
    for (const match of css.matchAll(/url\(["']?(\/[^"')]+)["']?\)/g)) {
      const target = match[1];
      assert.ok(existsSync(new URL(`.${target}`, output)), target);
    }
  }
  const scripts = readdirSync(new URL('assets/', output)).filter((file) => file.endsWith('.js'));
  const scriptBytes = scripts.reduce(
    (sum, file) => sum + statSync(new URL(`assets/${file}`, output)).size,
    0,
  );
  assert.ok(scriptBytes <= 8 * 1024, `Client JS (${scriptBytes} B) exceeds 8 KiB budget`);
  // Includes the 1200x630 Open Graph card (~116 KiB), which is fetched only by link unfurlers.
  assert.ok(artifactSize(output) <= 1.15 * 1024 * 1024, 'Athena artifact exceeds 1.15 MiB budget');
});

await test('robots.txt blocks indexing outside public builds and headers allow waitlist API', () => {
  const robots = readFileSync(new URL('robots.txt', output), 'utf8');
  if (publicBuild) {
    assert.match(robots, /Allow: \//);
  } else {
    assert.match(robots, /Disallow: \//);
  }
  const headersPath = new URL(
    '_headers',
    existsSync(new URL('_headers', output)) ? output : new URL('../public/', import.meta.url),
  );
  const headers = readFileSync(headersPath, 'utf8');
  assert.doesNotMatch(headers, /__API_URL__/);
  assert.match(headers, /connect-src[^;]*https?:\/\/[^;\s]+/);
  assert.match(headers, /form-action[^;]*https?:\/\/[^;\s]+/);
  if (publicBuild) {
    assert.match(headers, /connect-src[^;]*https:\/\/api\.clearthedocket\.com/);
    assert.match(headers, /form-action[^;]*https:\/\/api\.clearthedocket\.com/);
  }
});

if (preview || stagingBuild) {
  await test('non-public hosted builds exclude indexing and contain no local destinations', () => {
    assert.match(html, /name="robots" content="noindex,nofollow"/);
    assert.doesNotMatch(html, /https?:\/\/(?:localhost|127\.0\.0\.1)/);
    assert.match(readFileSync(new URL('404.html', output), 'utf8'), /content="noindex,nofollow"/);
    const headers = readFileSync(new URL('_headers', output), 'utf8');
    assert.match(headers, /X-Robots-Tag:\s*noindex,\s*nofollow/);
    if (stagingBuild) {
      assert.doesNotMatch(html, /\.workers\.dev/i, 'index.html leaked workers.dev in staging');
      assert.doesNotMatch(
        html,
        /https:\/\/(?:api|app)\.clearthedocket\.com/,
        'index.html leaked production app/api host in staging',
      );
      assert.match(headers, /connect-src[^;]*https:\/\/api-staging\.clearthedocket\.com/);
      assert.match(headers, /form-action[^;]*https:\/\/api-staging\.clearthedocket\.com/);
    }
  });
}
