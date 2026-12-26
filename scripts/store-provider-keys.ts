/**
 * `scripts/store-provider-keys.ts` — put provider keys on the production API straight from the files
 * the providers hand out, so nobody copies a secret by hand.
 *
 * @remarks
 * Google gives a `client_secret_….json` and a GitHub App gives a `….private-key.pem`. The private
 * key is enough to ask GitHub for everything else that isn't secret and to set the app's webhook
 * address and signing secret, so a person clicks "Generate a private key" once and nothing more.
 *
 * Without `--apply` nothing changes: it reads the files, checks them with the provider, and lists
 * the names it would store. It prints names, addresses and missing permissions, never a value.
 *
 * Usage:
 *   pnpm provider:keys --google ~/Downloads/client_secret.json
 *   pnpm provider:keys --github-key ~/Downloads/app.private-key.pem --github-app-id 123456
 *   … then again with --apply
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { buildAppJwt } from '../packages/integrations/src/github-app';

const GITHUB_API = 'https://api.github.com';
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Where the API takes GitHub's updates. It sits outside `/v1`, which needs a signed-in person. */
export const GITHUB_WEBHOOK_PATH = '/internal/ingest/github';

/** What Docket reads from GitHub, by the names GitHub's API uses. */
const GITHUB_PERMISSIONS = ['issues', 'pull_requests', 'contents'] as const;
const GITHUB_EVENTS = [
  'issues',
  'issue_comment',
  'pull_request',
  'pull_request_review_comment',
  'push',
] as const;

/** Secret names and their values, ready to store. */
export type SecretValues = Readonly<Record<string, string>>;

/** The parts of a GitHub App that its private key can read. */
export interface GitHubAppDetails {
  readonly id: number;
  readonly slug: string;
  readonly client_id: string;
  readonly permissions: Readonly<Record<string, string>>;
  readonly events: readonly string[];
}

/** The app id and downloaded key that identify a GitHub App. */
export interface GitHubAppKey {
  readonly appId: string;
  readonly privateKeyPem: string;
}

/** Narrow parsed JSON to a record. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Read a Google web client's id and secret from the file Google offers for download.
 *
 * @param json - The downloaded file's contents.
 * @param requiredRedirects - Callback addresses the client has to allow.
 * @returns the two secrets to store.
 * @throws when the file is for another kind of client or a callback address is missing.
 */
export function googleSecrets(json: string, requiredRedirects: readonly string[]): SecretValues {
  const parsed: unknown = JSON.parse(json);
  const web = isRecord(parsed) ? parsed['web'] : undefined;
  if (!isRecord(web)) throw new Error('The Google file is not for a "Web application" client.');
  const { client_id: id, client_secret: secret, redirect_uris: redirects } = web;
  if (typeof id !== 'string' || typeof secret !== 'string') {
    throw new Error('The Google file has no client id or client secret.');
  }
  const allowed: readonly unknown[] = Array.isArray(redirects) ? redirects : [];
  const missing = requiredRedirects.filter((redirect) => !allowed.includes(redirect));
  if (missing.length > 0) {
    throw new Error(`The Google client is missing redirect URIs: ${missing.join(', ')}`);
  }
  return { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret };
}

/** Call GitHub as the app itself. */
async function githubApp(
  key: GitHubAppKey,
  path: string,
  init: RequestInit,
  fetcher: typeof fetch,
): Promise<unknown> {
  const jwt = buildAppJwt({ ...key, nowSeconds: Math.floor(Date.now() / 1000) });
  const response = await fetcher(`${GITHUB_API}${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${jwt}`,
      'content-type': 'application/json',
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!response.ok) throw new Error(`GitHub answered ${String(response.status)} for ${path}.`);
  return response.json();
}

/**
 * Ask GitHub which app a key belongs to. This also proves the key works.
 *
 * @param key - The app id and private key.
 * @param fetcher - HTTP transport.
 * @returns the app's public details.
 */
export async function readGitHubApp(
  key: GitHubAppKey,
  fetcher: typeof fetch = fetch,
): Promise<GitHubAppDetails> {
  return (await githubApp(key, '/app', {}, fetcher)) as GitHubAppDetails;
}

/**
 * List what the app still can't read. The key can't grant these; the app's owner has to.
 *
 * @param app - The app's details.
 * @returns the missing permissions and events, by GitHub's names.
 */
export function missingGitHubAccess(app: GitHubAppDetails): readonly string[] {
  return [
    ...GITHUB_PERMISSIONS.filter((name) => !app.permissions[name]).map((n) => `permission ${n}`),
    ...GITHUB_EVENTS.filter((name) => !app.events.includes(name)).map((n) => `event ${n}`),
  ];
}

/**
 * Build the secrets the API needs to read GitHub and check its updates.
 *
 * @param key - The app id and private key.
 * @param app - The app's details.
 * @param webhookSecret - The signing secret GitHub will use from now on.
 * @returns the secrets to store.
 */
export function githubSecrets(
  key: GitHubAppKey,
  app: GitHubAppDetails,
  webhookSecret: string,
): SecretValues {
  return {
    GITHUB_APP_ID: String(app.id),
    GITHUB_APP_SLUG: app.slug,
    GITHUB_APP_CLIENT_ID: app.client_id,
    GITHUB_APP_PRIVATE_KEY: Buffer.from(key.privateKeyPem, 'utf8').toString('base64'),
    GITHUB_APP_WEBHOOK_SECRET: webhookSecret,
  };
}

/**
 * Point the app's updates at the API and sign them with the stored secret.
 *
 * @param key - The app id and private key.
 * @param apiUrl - The API's public address.
 * @param webhookSecret - The signing secret the API already has.
 * @param fetcher - HTTP transport.
 */
export async function setGitHubWebhook(
  key: GitHubAppKey,
  apiUrl: string,
  webhookSecret: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const url = new URL(GITHUB_WEBHOOK_PATH, apiUrl).href;
  const body = JSON.stringify({
    url,
    content_type: 'json',
    insecure_ssl: '0',
    secret: webhookSecret,
  });
  await githubApp(key, '/app/hook/config', { method: 'PATCH', body }, fetcher);
}

/** The request that stores several secrets as one new version of a Worker. */
export function secretsRequest(values: SecretValues): string {
  const secrets = Object.fromEntries(
    Object.entries(values).map(([name, text]) => [name, { name, text, type: 'secret_text' }]),
  );
  return JSON.stringify({ secrets });
}

/** Store secrets on a Worker. They pass through a private file, never the command line. */
function storeSecrets(values: SecretValues, worker: string, profile: string | undefined): void {
  const directory = mkdtempSync(join(tmpdir(), 'docket-keys-'));
  try {
    const file = join(directory, 'secrets.json');
    writeFileSync(file, secretsRequest(values), { mode: 0o600 });
    const args = ['exec', 'cf', 'workers', 'secrets', 'bulk-edit', '--worker', worker];
    args.push('--file', file, '--quiet', ...(profile ? ['--profile', profile] : []));
    execFileSync('pnpm', args, {
      cwd: join(REPO_ROOT, 'apps/api'),
      stdio: ['ignore', 'ignore', 'inherit'],
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Every address a Google sign-in can return to. */
function googleRedirects(origins: string): string[] {
  return origins.split(',').map((origin) => `${origin}/api/auth/callback/google`);
}

/** The app id and key the command line names, or nothing when GitHub isn't being set up. */
function githubKeyFrom(path: string | undefined, appId: string | undefined): GitHubAppKey | null {
  if (!path) return null;
  if (!appId) throw new Error('--github-key needs --github-app-id, shown on the app page.');
  return { appId, privateKeyPem: readFileSync(resolve(path), 'utf8') };
}

async function main(): Promise<void> {
  const { values: flags } = parseArgs({
    options: {
      google: { type: 'string' },
      'github-key': { type: 'string' },
      'github-app-id': { type: 'string' },
      worker: { type: 'string', default: 'docket-api-production' },
      profile: { type: 'string' },
      apply: { type: 'boolean', default: false },
    },
  });
  const { productionVars } = await import('../apps/api/cloudflare.config');
  const github = githubKeyFrom(flags['github-key'], flags['github-app-id']);
  if (!flags.google && !github) throw new Error('Name a file with --google or --github-key.');

  const webhookSecret = randomBytes(32).toString('hex');
  let secrets: SecretValues = {};
  if (flags.google) {
    const json = readFileSync(resolve(flags.google), 'utf8');
    const redirects = googleRedirects(productionVars.BETTER_AUTH_TRUSTED_ORIGINS);
    secrets = { ...secrets, ...googleSecrets(json, redirects) };
  }
  if (github) {
    const app = await readGitHubApp(github);
    secrets = { ...secrets, ...githubSecrets(github, app, webhookSecret) };
    console.log(`GitHub App: ${app.slug}`);
    for (const missing of missingGitHubAccess(app)) console.log(`  still missing: ${missing}`);
  }

  console.log(`${flags.apply ? 'Storing' : 'Would store'} on ${flags.worker}:`);
  for (const name of Object.keys(secrets)) console.log(`  ${name}`);
  if (!flags.apply) {
    console.log('Nothing changed. Run again with --apply.');
    return;
  }
  storeSecrets(secrets, flags.worker, flags.profile);
  // Last, because GitHub signs with the new secret from this moment on.
  if (github) {
    await setGitHubWebhook(github, productionVars.API_URL, webhookSecret);
    console.log(`GitHub now sends updates to ${productionVars.API_URL}${GITHUB_WEBHOOK_PATH}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
