import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import process from 'node:process';
import { test } from 'node:test';
import { DISCOUNT_PROGRAMS, PLAN_CATALOG } from '@docket/billing/catalog';
import { resolveAndroidPlayStoreUrl } from '@docket/marketing-sites/config';
import worker from '../src/worker.ts';

const preview = process.env['SITE_BUILD_MODE'] === 'preview';
const stagingBuild = process.env['SITE_BUILD_MODE'] === 'staging';
const publicBuild = process.env['SITE_BUILD_MODE'] === 'public';
const athenaEnabled =
  (process.env['PUBLIC_ATHENA_ENABLED'] ?? process.env['PUBLIC_ABOUT_ATHENA_ENABLED']) === 'true';
const playBetaExpected =
  resolveAndroidPlayStoreUrl(
    process.env['PUBLIC_ANDROID_PLAY_STORE_URL'] ?? process.env['VITE_ANDROID_PLAY_STORE_URL'],
  ) !== '' ||
  publicBuild ||
  stagingBuild ||
  preview;
const cloudflareAssets = new URL(
  '../.cloudflare/output/v1/workers/default/assets/',
  import.meta.url,
);
const distAssets = new URL('../dist/', import.meta.url);
const output =
  preview || stagingBuild || publicBuild || existsSync(new URL('index.html', cloudflareAssets))
    ? cloudflareAssets
    : distAssets;

const pages = [
  'index.html',
  'about/index.html',
  'features/index.html',
  'solutions/index.html',
  'for/individuals/index.html',
  'for/students/index.html',
  'for/teams/index.html',
  'for/nonprofits/index.html',
  'for/engineering/index.html',
  'for/marketing/index.html',
  'for/operations/index.html',
  'pricing/index.html',
  'download/index.html',
  'developers/index.html',
  'changelog/index.html',
  'privacy/index.html',
  'terms/index.html',
  'legal/history/index.html',
  'legal/history/terms-2026-08-28/index.html',
  'legal/history/privacy-2026-09-08/index.html',
  'legal/history/privacy-2026-10-14/index.html',
];

const documents = pages.map((page) => ({
  page,
  html: readFileSync(new URL(page, output), 'utf8'),
}));
const homeHtml = documents[0]?.html ?? '';
const downloadHtml = documents.find((doc) => doc.page === 'download/index.html')?.html ?? '';
const pricingHtml = documents.find((doc) => doc.page === 'pricing/index.html')?.html ?? '';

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

await test('every Astro route has resolved metadata, OG tags, CSP-safe assets, and local links', () => {
  for (const { page, html } of documents) {
    assert.match(html, /<link[^>]+rel="canonical"/, page);
    assert.match(
      html,
      /<meta[^>]+property="og:image"[^>]+content="https?:\/\/[^"]+\/assets\/og-card\.png"/,
      page,
    );
    assert.match(html, /<meta[^>]+property="og:image:alt"[^>]+content="[^"]+"/, page);
    assert.match(html, /<meta[^>]+name="twitter:card"[^>]+content="summary_large_image"/, page);
    assert.doesNotMatch(
      html,
      /__SITE_URL__|__SIBLING_URL__|__APP_URL__|__API_URL__|__ANDROID_PLAY_STORE_URL__/,
      page,
    );
    assert.doesNotMatch(html, /\/open["'?]/, `${page} must not link to legacy /open route`);
    assert.doesNotMatch(html, /docket-api\.hypertext\.studio/, `${page} leaked legacy API host`);
    if (publicBuild) {
      assert.doesNotMatch(
        html,
        /\.workers\.dev/i,
        `${page} leaked workers.dev host in public build`,
      );
      assert.doesNotMatch(html, /https?:\/\/(?:localhost|127\.0\.0\.1)/, page);
    }
    assert.doesNotMatch(html, /<!-- PLAY_BETA_CTA_START -->|<!-- PLAY_BETA_CTA_END -->/, page);
    assert.doesNotMatch(html, /<style\b/i, `${page} must not inline <style> tags under CSP`);
    for (const script of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      const attrs = script[1];
      const body = script[2].trim();
      assert.ok(
        /\bsrc=/.test(attrs) || body.length === 0,
        `${page} must not emit inline executable scripts under script-src 'self'`,
      );
    }
    for (const match of html.matchAll(/(?:src|href)="(\/[^"#?]+)"/g)) {
      const href = match[1];
      const target = new URL(`.${href}`, output);
      assert.ok(existsSync(target), `${page} -> ${href}`);
      if (href.endsWith('/')) {
        assert.ok(existsSync(new URL('index.html', target)), `${page} -> ${href}index.html`);
      }
    }
  }
  assert.ok(existsSync(new URL('404.html', output)));
  // Passkeys belong to this address, so Android and Apple both look here for the apps that may use them.
  for (const name of ['assetlinks.json', 'apple-app-site-association']) {
    const built = new URL(`.well-known/${name}`, output);
    const web = new URL(`../../web/public/.well-known/${name}`, import.meta.url);
    assert.ok(existsSync(built), `missing .well-known/${name}`);
    assert.equal(readFileSync(built, 'utf8'), readFileSync(web, 'utf8'));
  }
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

function isLegalPage(page: string): boolean {
  return page.startsWith('legal/') || page === 'terms/index.html' || page === 'privacy/index.html';
}

function assertSingleStudioLink(page: string, html: string): void {
  const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html);
  if (!mainMatch || !/\bHypertext Studio\b/.test(mainMatch[1])) return;
  const studioLinks =
    mainMatch[1].match(
      /<a\b[^>]*href="https:\/\/hypertext\.studio\/?"[^>]*>Hypertext Studio(?:,\s*LLC)?<\/a>/g,
    ) ?? [];
  assert.equal(
    studioLinks.length,
    1,
    `${page} must link its first Hypertext Studio mention in <main> exactly once`,
  );
}

function assertPageStructure(page: string, html: string): void {
  assert.match(html, /<main[^>]*>/, page);
  assert.match(html, /<h1[^>]*>/, page);
  assert.match(html, /<hypertext-studio-credit>/, page);
  assert.match(html, /src="\/studio-credit\/studio-credit\.mjs"/, page);
  assert.match(html, /href="mailto:support@clearthedocket\.com/, page);
  assert.doesNotMatch(
    html,
    /\bthe\s+hypertext\s+studio\b/i,
    `${page} used forbidden "the Hypertext Studio" phrasing`,
  );
  assertSingleStudioLink(page, html);
  assert.doesNotMatch(html, /[↗↳↑↓→←↶↖↘↙·]/u, page);
  assert.doesNotMatch(
    html,
    /class="(?:hero-schematic|spec-tag|subpage-summary|platform-badge)"|RELEASE STATUS\s*\/\//i,
    page,
  );
  assert.doesNotMatch(html, /theme-controls|data-appearance|appearance-init|siblings\/index/, page);
  if (!isLegalPage(page)) {
    assert.doesNotMatch(
      html,
      /\.well-known\/oauth|\bPKCE\b|\bS256\b|RFC 9457|Problem JSON|Docket-Version|refresh-token recovery|HEAD \/v1\/|POST \/mcp|GET \/mcp|DELETE \/mcp|claude mcp add|\[mcp_servers\.|undoable change set|before anything mutates|40-edit undo|up to forty edits|Billing settings|from settings|at Checkout|enrollment document|IRS determination letter|credit for unused days|annual eligibility review|switch to read-only|create your account in the Docket app|Continue in the Docket app/i,
      `${page} leaked internal implementation details`,
    );
  }
}

function assertNoLeakedAthenaCopy(): void {
  assert.doesNotMatch(homeHtml, /id="athena"|class="athena-briefing-paper"|mobile-nav-athena/);
  for (const { page, html } of documents) {
    if (isLegalPage(page)) continue;
    const bodyStart = html.search(/<body\b/i);
    const bodyHtml = bodyStart === -1 ? html : html.slice(bodyStart);
    const visibleText = bodyHtml
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(visibleText, /\bathena\b/i, `${page} leaked Athena copy while flag is off`);
  }
}

await test('a visitor can read every page and follow destinations without client rendering', () => {
  for (const { page, html } of documents) {
    assertPageStructure(page, html);
  }
  assert.match(homeHtml, /class="outcome-hero wrap"/);
  if (athenaEnabled) {
    assert.match(homeHtml, /id="athena"/);
    assert.match(homeHtml, /class="athena-briefing-paper"/);
  } else {
    assertNoLeakedAthenaCopy();
  }
  assert.doesNotMatch(homeHtml, /id="systems"|Streamable HTTP|PKCE|OAuth 2\.1|\bMCP\b/i);
  assert.match(homeHtml, /id="why"/);
  assert.match(homeHtml, /id="surfaces"/);
  if (playBetaExpected) {
    assert.match(homeHtml, /Join Android beta/);
    assert.match(downloadHtml, /Join Android beta/);
  } else {
    assert.doesNotMatch(homeHtml, /Join Android beta/);
    assert.doesNotMatch(downloadHtml, /Join Android beta/);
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
  // Includes the 4 optimized Today workspace hero showcase WebP captures (~129 KiB), 1200x630 Open
  // Graph card (~51 KiB), and the legal, history, and about pages added in the 21-page site.
  assert.ok(artifactSize(output) <= 1.75 * 1024 * 1024, '21-page artifact exceeds 1.75 MiB budget');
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

await test('pricing page stays synchronized with @docket/billing/catalog', () => {
  assert.ok(pricingHtml.includes(PLAN_CATALOG.docket_pro.priceDisplay));
  assert.ok(pricingHtml.includes(PLAN_CATALOG.docket_teams.priceDisplay));
  assert.ok(pricingHtml.includes(`${String(PLAN_CATALOG.docket_pro.trialDays)}-day`));
  assert.ok(pricingHtml.includes(DISCOUNT_PROGRAMS.student.formattedDiscountedPrice));
  if (athenaEnabled) {
    assert.ok(pricingHtml.includes(PLAN_CATALOG.docket_pro.athena.matrixLabel));
  } else {
    assert.ok(!pricingHtml.includes(PLAN_CATALOG.docket_pro.athena.matrixLabel));
  }
});

await test('robots.txt blocks indexing outside public builds', () => {
  const robots = readFileSync(new URL('robots.txt', output), 'utf8');
  if (publicBuild) {
    assert.match(robots, /Allow: \//);
  } else {
    assert.match(robots, /Disallow: \//);
  }
});

await test('worker preserves legacy auth/app deep-links with 308 while keeping Android OAuth and marketing routes local', async () => {
  const appOrigin = 'https://app.example';
  const siteOrigin = 'https://site.example';
  const workerEnv = {
    APP_URL: appOrigin,
    ASSETS: { fetch: () => Promise.resolve(new Response('marketing-page', { status: 200 })) },
  };
  const ctx = { waitUntil: () => undefined };
  const requestPath = (path: string): Promise<Response> =>
    worker.fetch(new Request(`${siteOrigin}${path}`), workerEnv, ctx);

  for (const path of [
    '/api/auth/oauth2/authorize?client_id=mcp&state=1',
    '/today',
    '/orgs/123',
    '/inbox',
    '/tasks/99',
    '/projects/launch',
    '/initiatives/h1',
    '/programs/platform',
    '/library/briefs',
    '/calendar',
    '/settings',
    '/oauth/authorize',
    '/invite/abc',
    '/accept-invite/abc',
  ]) {
    const res = await requestPath(path);
    assert.equal(res.status, 308, path);
    assert.equal(res.headers.get('location'), `${appOrigin}${path}`, path);
  }

  const androidCallback = await requestPath('/oauth/callback/native/android');
  assert.equal(androidCallback.status, 200);
  assert.equal(androidCallback.headers.get('location'), null);

  for (const marketingPath of ['/', '/pricing/', '/features/', '/download/', '/solutions/']) {
    const res = await requestPath(marketingPath);
    assert.equal(res.status, 200, marketingPath);
    assert.equal(res.headers.get('location'), null, marketingPath);
  }
});

if (preview || stagingBuild) {
  await test('non-public hosted builds exclude indexing and contain no local destinations', () => {
    for (const { page, html } of documents) {
      assert.match(html, /name="robots" content="noindex,nofollow"/, page);
      assert.doesNotMatch(html, /https?:\/\/(?:localhost|127\.0\.0\.1)/, page);
      if (stagingBuild) {
        assert.doesNotMatch(html, /\.workers\.dev/i, `${page} leaked workers.dev in staging`);
        assert.doesNotMatch(
          html,
          /https:\/\/(?:api|app)\.clearthedocket\.com/,
          `${page} leaked production app/api host in staging`,
        );
      }
    }
    assert.match(readFileSync(new URL('404.html', output), 'utf8'), /content="noindex,nofollow"/);
    assert.match(
      readFileSync(new URL('_headers', output), 'utf8'),
      /X-Robots-Tag:\s*noindex,\s*nofollow/,
    );
    if (stagingBuild) {
      assert.match(homeHtml, /https:\/\/app-staging\.clearthedocket\.com/);
    }
  });
}
