/**
 * Local OAuth proxy and persistent cloudflared tunnel setup for `pnpm bootstrap`.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import process from 'node:process';

import { confirm, note, password } from '@clack/prompts';

import { parseEnvFile } from '../env-file';
import { exec, tryRun, unwrap, upsertEnvVars } from '../integrations-setup';
import { cloudflaredConfigYaml, launchAgentPlist, tunnelRegistrationUrls } from '../tunnel';

import { ensureCloudflared, firstLine, ok, prompt, warn } from './cli';

/** Merge a host/origin into a comma-separated env var in `.env.local` (idempotent). */
function mergeCsvEnvVar(envPath: string, key: string, value: string): void {
  const current = parseEnvFile(envPath)[key] ?? '';
  const parts = current
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.includes(value)) return;
  upsertEnvVars(envPath, { [key]: [...parts, value].join(',') });
}

/** Resolve a cloudflared tunnel's id by name, creating it if absent. Returns '' on failure. */
function ensureTunnel(name: string): string {
  const findId = (): string => {
    try {
      const list = JSON.parse(tryRun('cloudflared tunnel list --output json')) as {
        id: string;
        name: string;
      }[];
      return list.find((t) => t.name === name)?.id ?? '';
    } catch {
      return '';
    }
  };
  const existing = findId();
  if (existing) {
    ok(`Reusing tunnel ${name} (${existing}).`);
    return existing;
  }
  try {
    exec(`cloudflared tunnel create ${name}`);
  } catch {
    return '';
  }
  return findId();
}

/**
 * The local port the API is listening on, read from portless's route table.
 *
 * @remarks
 * portless assigns each app a stable per-name port and records it in `~/.portless/routes.json`. The
 * tunnel routes `/api`+`/v1` straight to this port (preserving the public Host — see `tunnel.ts`),
 * so the table must be populated, i.e. `pnpm dev` must have run at least once. Matches the `api.*`
 * route by name so it works in worktrees too.
 */
function readPortlessApiPort(): number | undefined {
  const routesPath = resolve(homedir(), '.portless', 'routes.json');
  if (!existsSync(routesPath)) return undefined;
  try {
    const routes = JSON.parse(readFileSync(routesPath, 'utf8')) as readonly {
      hostname?: string;
      port?: number;
    }[];
    const api = routes.find((r) => typeof r.hostname === 'string' && r.hostname.startsWith('api.'));
    return typeof api?.port === 'number' ? api.port : undefined;
  } catch {
    return undefined;
  }
}

/** Write + (re)load the user LaunchAgent so the tunnel runs at login (persistent, no sudo). */
function installTunnelAgent(cfBin: string, configPath: string, tunnel: string): void {
  if (process.platform !== 'darwin') {
    note(
      `Run the tunnel persistently for your OS, e.g.:  ${cfBin} tunnel --config ${configPath} run ${tunnel}`,
      'tunnel persistence',
    );
    return;
  }
  const label = 'studio.hypertext.docket-tunnel';
  const plistPath = resolve(homedir(), 'Library/LaunchAgents', `${label}.plist`);
  const logPath = resolve(homedir(), '.cloudflared', 'docket-tunnel.log');
  writeFileSync(
    plistPath,
    launchAgentPlist({ label, cloudflaredBin: cfBin, configPath, tunnel, logPath }),
  );
  tryRun(`launchctl unload ${plistPath}`);
  tryRun(`launchctl load -w ${plistPath}`);
  ok(`Tunnel runs persistently via LaunchAgent (${plistPath}).`);
}

/** Ensure `BETTER_AUTH_ALLOWED_HOSTS` carries the local hosts + the tunnel host (idempotent). */
function ensureAllowlistHosts(envPath: string, hostname: string): void {
  const current = parseEnvFile(envPath)['BETTER_AUTH_ALLOWED_HOSTS'] ?? '';
  const base =
    current.trim().length > 0
      ? current
      : 'docket.localhost,admin.docket.localhost,marketing.docket.localhost,api.docket.localhost';
  const parts = base
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.includes(hostname)) parts.push(hostname);
  upsertEnvVars(envPath, { BETTER_AUTH_ALLOWED_HOSTS: parts.join(',') });
}

async function configureOAuthProxy(envPath: string): Promise<void> {
  const useProxy = unwrap(
    await confirm({
      message:
        'Link real Google/GitHub locally via the team OAuth proxy? (no tunnel; needs the shared anchor URL + secret)',
      initialValue: false,
    }),
  );
  if (!useProxy) return;

  const anchor = await prompt(
    'Shared anchor URL (the team host registered with Google)',
    '',
    'https://docket-dev.hypertext.studio',
  );
  const secret = unwrap(
    await password({
      message: 'OAUTH_PROXY_SECRET (shared across the team — from your secret store)',
    }),
  );
  if (anchor && secret) {
    upsertEnvVars(envPath, { OAUTH_PROXY_PRODUCTION_URL: anchor, OAUTH_PROXY_SECRET: secret });
    ok('OAuth proxy configured — local sign-in relays through the shared anchor.');
  } else {
    warn('Skipped OAuth proxy (both the anchor URL and secret are required).');
  }
}

function ensureCloudflaredCert(cfDir: string): boolean {
  if (existsSync(resolve(cfDir, 'cert.pem'))) return true;
  note(
    'Authorizing cloudflared with your Cloudflare account — a browser will open.',
    'cloudflared login',
  );
  try {
    exec('cloudflared tunnel login');
    return true;
  } catch {
    warn('Login did not complete — run `cloudflared tunnel login`, then re-run bootstrap.');
    return false;
  }
}

function printTunnelNextSteps(hostname: string): void {
  const urls = tunnelRegistrationUrls(hostname);
  note(
    [
      'Tunnel is live + persistent. Two things only you can do:',
      '',
      '1. In your Google OAuth client, add:',
      `   • Authorized redirect URI : ${urls.googleRedirectUri}`,
      `   • Authorized JS origin     : ${urls.googleOrigin}`,
      '2. Restart `pnpm dev` (loads BETTER_AUTH_ALLOWED_HOSTS), then sign in at:',
      `   ${urls.googleOrigin}`,
      '',
      `GitHub firehose (optional): point a GitHub App webhook at ${urls.githubWebhook}`,
    ].join('\n'),
    'cloudflared tunnel — set up',
  );
}

/**
 * Set up local OAuth proxy and a persistent `cloudflared` tunnel (Phase 1, opt-in).
 *
 * @param root - Repository root containing `.env.local`.
 * @remarks
 * Two independent opt-ins, folded into bootstrap (no separate command):
 *  - **Shared OAuth proxy** — point this machine at the team's always-on anchor host so real
 *    Google/GitHub sign-in works locally with NO per-dev Google registration (Better Auth's
 *    `oAuthProxy` relays through the one registered callback). Just two env vars; no tunnel.
 *  - **Personal cloudflared tunnel** — give this stack a public, Google-acceptable URL. Ensures
 *    cloudflared, logs in, creates/reuses the named tunnel, routes DNS, writes the config, runs
 *    it persistently via a user LaunchAgent, and allowlists the host in `.env.local`.
 */
export async function setupDevTunnel(root: string): Promise<void> {
  const envPath = resolve(root, '.env.local');
  await configureOAuthProxy(envPath);

  const wantTunnel = unwrap(
    await confirm({
      message:
        'Set up a persistent cloudflared tunnel for this machine (real OAuth + inbound webhooks)?',
      initialValue: false,
    }),
  );
  if (!wantTunnel) return;

  if (!(await ensureCloudflared())) return;
  const cfBin = firstLine('command -v cloudflared') || 'cloudflared';
  const cfDir = resolve(homedir(), '.cloudflared');
  if (!ensureCloudflaredCert(cfDir)) return;

  const tunnel = await prompt('Tunnel name', 'docket-dev', 'docket-dev');
  const hostname = await prompt(
    'Public hostname (a subdomain on YOUR Cloudflare zone)',
    '',
    'docket-dev.hypertext.studio',
  );
  if (!hostname) {
    warn('Skipped tunnel setup (a public hostname is required).');
    return;
  }

  const id = ensureTunnel(tunnel);
  if (!id) {
    warn('Could not create/find the tunnel — check `cloudflared tunnel list` and re-run.');
    return;
  }
  tryRun(`cloudflared tunnel route dns ${tunnel} ${hostname}`);
  const apiPort = readPortlessApiPort();
  if (!apiPort) {
    warn(
      'Could not find the local API port in ~/.portless/routes.json — the tunnel routes /api + /v1 ' +
        'straight to it. Start `pnpm dev` once (so portless registers the route), then re-run bootstrap.',
    );
    return;
  }
  const configPath = resolve(cfDir, 'config.yml');
  writeFileSync(
    configPath,
    cloudflaredConfigYaml({
      tunnel,
      hostname,
      credentialsFile: resolve(cfDir, `${id}.json`),
      apiPort,
    }),
  );
  ok(`Wrote ${configPath} (API → :${String(apiPort)}) and routed ${hostname}.`);

  installTunnelAgent(cfBin, configPath, tunnel);
  ensureAllowlistHosts(envPath, hostname);
  mergeCsvEnvVar(envPath, 'BETTER_AUTH_TRUSTED_ORIGINS', `https://${hostname}`);
  ok(`Allowlisted ${hostname} in .env.local.`);
  printTunnelNextSteps(hostname);
}
