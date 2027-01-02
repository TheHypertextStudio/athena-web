import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { APP_REDIRECT_ROUTES } from '../src/data/app-routes.ts';
import worker from '../src/worker.ts';

const SITE = 'https://site.example';
const APP = 'https://app.example';

/** App pages with nothing below them, which are matched exactly. */
const SINGLE_PAGES = new Set(['sign-up']);

const env = {
  APP_URL: APP,
  ASSETS: { fetch: () => Promise.resolve(new Response('this site')) },
};
const context = { waitUntil: () => undefined };

function visit(path: string): Promise<Response> {
  return worker.fetch(new Request(`${SITE}${path}`), env, context);
}

/** Whether Cloudflare hands `path` to the Worker instead of looking for a static file. */
function reachesWorker(path: string): boolean {
  return APP_REDIRECT_ROUTES.some((route) =>
    route.endsWith('/*') ? path.startsWith(route.slice(0, -1)) : path === route,
  );
}

/** Top-level names of the app's pages, read from its route folders. */
function appPageNames(): string[] {
  const root = new URL('../../web/src/app/', import.meta.url);
  const groups = ['(activity)', '(app)', '(auth)', '(focus)', '(marketing)', '(public)'];
  const nested = groups.flatMap((group) =>
    readdirSync(new URL(`${group}/`, root), { withFileTypes: true }),
  );
  return [...new Set(nested.filter((entry) => entry.isDirectory()).map(({ name }) => name))].filter(
    (name) =>
      !name.startsWith('_') &&
      !['about', 'legal', 'oauth', 'pricing', 'privacy', 'terms'].includes(name),
  );
}

await test('an invitation link keeps its token and query', async () => {
  const path = '/invitations/tok_A-b%2Fc?from=email&next=%2Ftoday';
  const response = await visit(path);
  assert.equal(response.status, 307);
  assert.equal(response.headers.get('location'), `${APP}${path}`);
  assert.ok(reachesWorker('/invitations/tok_A-b%2Fc'));
});

await test('every page of the app is sent on from the old address', async () => {
  const names = appPageNames();
  assert.ok(names.length > 20, 'the app route folders were not found');
  for (const name of [...names, 'onboarding', 'oauth/authorize']) {
    const children = SINGLE_PAGES.has(name) ? [] : [`/${name}/child`];
    for (const path of [`/${name}`, `/${name}/`, ...children]) {
      const response = await visit(path);
      assert.equal(response.headers.get('location'), `${APP}${path}`, path);
      if (!path.endsWith('/')) assert.ok(reachesWorker(path), `${path} never reaches the Worker`);
    }
  }
});

await test('pages of this site and lookalike names stay here', async () => {
  const pages = readdirSync(new URL('../src/pages/', import.meta.url))
    .filter((name) => name.endsWith('.astro'))
    .map((name) => `/${name.replace(/\.astro$/, '')}/`);
  const legalPages = [
    '/about/',
    '/privacy/',
    '/terms/',
    '/legal/history/',
    '/legal/history/terms-2026-08-28/',
    '/legal/history/privacy-2026-09-08/',
    '/legal/history/privacy-2026-10-14/',
    '/legal/history/privacy-2027-01-01/',
  ];
  for (const path of [...pages, ...legalPages, '/for/teams/', '/todays', '/planning']) {
    const response = await visit(path);
    assert.equal(response.headers.get('location'), null, path);
    assert.ok(!reachesWorker(path), path);
  }
});

await test('legacy auth, MCP, invite, and workspace deep-links return 308 while Android OAuth stays 200', async () => {
  const permanentPaths = [
    '/api/auth/oauth2/authorize?client_id=test',
    '/api/auth',
    '/today',
    '/inbox',
    '/orgs/123',
    '/orgs',
    '/tasks/42',
    '/projects/alpha',
    '/initiatives/q1',
    '/programs/core',
    '/library/doc-1',
    '/calendar',
    '/settings/billing',
    '/oauth/authorize?response_type=code',
    '/invite/tok_123',
    '/accept-invite/tok_123',
  ];
  for (const path of permanentPaths) {
    const response = await visit(path);
    assert.equal(response.status, 308, path);
    assert.equal(response.headers.get('location'), `${APP}${path}`, path);
    assert.ok(reachesWorker(path.split('?')[0] ?? path), `${path} never reaches the Worker`);
  }

  const androidCallback = await visit('/oauth/callback/native/android?code=abc&state=xyz');
  assert.equal(androidCallback.status, 200);
  assert.equal(androidCallback.headers.get('location'), null);
});

await test('the trust files are served here and never redirected', async () => {
  for (const name of ['assetlinks.json', 'apple-app-site-association']) {
    const response = await visit(`/.well-known/${name}`);
    assert.equal(response.status, 200);
    assert.ok(existsSync(new URL(`../public/.well-known/${name}`, import.meta.url)));
  }
});

await test('accounts linked to Lovelace before the move keep a client document at the old address', async () => {
  const path = '/.well-known/lattice-client.json';
  const response = await visit(path);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('location'), null);
  assert.ok(!reachesWorker(path), 'Cloudflare must answer with the file itself');

  const document = JSON.parse(
    readFileSync(new URL(`../public${path}`, import.meta.url), 'utf8'),
  ) as Record<string, unknown>;
  const site = 'https://clearthedocket.com';
  assert.equal(document['client_id'], `${site}${path}`);
  assert.equal(document['client_uri'], site);
  // Lovelace's approval covers exactly these three values. Changing one ends every older link.
  assert.equal(document['policy_uri'], `${site}/privacy`);
  assert.equal(document['tos_uri'], `${site}/terms`);
  assert.deepEqual(document['contacts'], ['support@clearthedocket.com']);
});
