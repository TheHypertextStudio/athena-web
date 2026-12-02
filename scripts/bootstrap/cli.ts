/**
 * Clack UI wrappers, shell execution helpers, and prerequisite checks for `pnpm bootstrap`.
 */

import { execSync } from 'node:child_process';
import process from 'node:process';

import { cancel, confirm, log, note, password, text } from '@clack/prompts';

import { exec, listGcloudAccounts, listGhAccounts, tryRun, unwrap } from '../integrations-setup';

/**
 * Execute a shell command synchronously and return its trimmed stdout.
 *
 * @param cmd - Shell command string to run.
 * @returns Trimmed UTF-8 standard output.
 */
export function run(cmd: string): string {
  return execSync(cmd, { encoding: 'utf8', stdio: 'pipe' }).trim();
}

/** Log a completed step via `@clack/prompts`. */
export function ok(msg: string): void {
  log.success(msg);
}

/** Log an in-progress step via `@clack/prompts`. */
export function step(msg: string): void {
  log.step(msg);
}

/** Log a non-fatal warning via `@clack/prompts`. */
export function warn(msg: string): void {
  log.warn(msg);
}

/** Log a section heading via `@clack/prompts`. */
export function section(title: string): void {
  log.info(title);
}

/**
 * Prompt for plain text via clack; empty input resolves to `fallback`.
 *
 * @param question - Prompt label shown to the operator.
 * @param fallback - Value returned when the operator submits an empty string.
 * @param placeholder - Grey hint text; defaults to `fallback`.
 * @returns Trimmed answer or `fallback`.
 */
export async function prompt(
  question: string,
  fallback = '',
  placeholder?: string,
): Promise<string> {
  const answer = unwrap(
    await text({
      message: question,
      defaultValue: fallback,
      placeholder: placeholder ?? fallback,
    }),
  );
  return answer.trim() || fallback;
}

/**
 * Prompt for a masked secret value via clack.
 *
 * @param question - Prompt label shown to the operator.
 * @returns Trimmed secret string.
 */
export async function promptSecret(question: string): Promise<string> {
  return unwrap(await password({ message: question })).trim();
}

/**
 * Read the first trimmed line of a CLI tool's version or probe output.
 *
 * @param cmd - Command to run via `tryRun`.
 * @returns First line of output, or `''` when the command fails or produces nothing.
 */
export function firstLine(cmd: string): string {
  return tryRun(cmd).split('\n')[0]?.trim() ?? '';
}

/**
 * Verify the tools local development needs (`openssl` required; `docker` optional).
 */
export function checkDevPrereqs(): void {
  const openssl = firstLine('openssl version');
  const docker = firstLine('docker --version');
  note(
    [
      openssl ? `✓ openssl  ${openssl}` : '✗ openssl  not found — install: brew install openssl',
      docker
        ? `✓ docker   ${docker}`
        : '• docker   optional — needed for local Postgres (pnpm db:up); pglite works without it',
    ].join('\n'),
    openssl ? 'Checked: local dev prerequisites' : 'Missing: local dev prerequisites (openssl)',
  );
  if (!openssl) {
    cancel('Install openssl, then re-run pnpm bootstrap.');
    process.exit(1);
  }
}

/**
 * Ensure `cloudflared` is installed before the tunnel step, installing via Homebrew if approved.
 *
 * @returns Whether `cloudflared` is available after the check or install.
 */
export async function ensureCloudflared(): Promise<boolean> {
  const found = firstLine('cloudflared --version');
  if (found) {
    ok(`cloudflared ${found}`);
    return true;
  }
  const brew = firstLine('brew --version');
  if (!brew) {
    warn(
      'cloudflared is not installed, and Homebrew is unavailable to install it. Install it manually:\n' +
        '  https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/',
    );
    return false;
  }
  const install = unwrap(
    await confirm({
      message: 'cloudflared is not installed. Install it now (brew install cloudflared)?',
      initialValue: true,
    }),
  );
  if (!install) {
    warn('Skipped — cloudflared is required for the tunnel.');
    return false;
  }
  return installCloudflaredViaBrew();
}

function installCloudflaredViaBrew(): boolean {
  try {
    exec('brew install cloudflared');
  } catch {
    warn('brew install cloudflared failed — install it manually and re-run.');
    return false;
  }
  const now = firstLine('cloudflared --version');
  if (now) {
    ok(`Installed cloudflared ${now}`);
    return true;
  }
  warn('cloudflared still not found after install — install it manually and re-run.');
  return false;
}

/**
 * Verify `gcloud` and `gh` are installed and authenticated before production provisioning.
 */
export function checkProdPrereqs(): void {
  const gcloud = firstLine('gcloud --version');
  const gh = firstLine('gh --version');
  note(
    [
      gcloud
        ? `✓ gcloud  ${gcloud}`
        : '✗ gcloud  not found — install: https://cloud.google.com/sdk',
      gh ? `✓ gh      ${gh}` : '✗ gh      not found — install: https://cli.github.com',
    ].join('\n'),
    gcloud && gh ? 'Checked: production tools' : 'Missing: production tools',
  );
  if (!gcloud || !gh) {
    cancel('Install the missing tool(s) above, then re-run and opt into production.');
    process.exit(1);
  }
  checkAuthenticatedProdClis();
}

interface AuthenticatedAccount {
  readonly id: string;
  readonly active?: boolean;
}

function activeAccountId(accounts: readonly AuthenticatedAccount[]): string {
  return accounts.find((a) => a.active)?.id ?? accounts[0]?.id ?? '';
}

function checkAuthenticatedProdClis(): void {
  // Show which accounts are authenticated; interactive selection happens next in confirmAuthAccounts.
  const gcloudAccounts = listGcloudAccounts();
  const ghAccounts = listGhAccounts();
  const gcloudActive = activeAccountId(gcloudAccounts);
  const ghActive = activeAccountId(ghAccounts);
  note(
    [
      gcloudActive
        ? `✓ gcloud  ${gcloudAccounts.length} account(s), active: ${gcloudActive}`
        : '✗ gcloud  not authenticated — run: gcloud auth login',
      ghActive ? `✓ gh      ${ghActive}` : '✗ gh      not authenticated — run: gh auth login',
    ].join('\n'),
    'Checked: authenticated CLIs (you choose which to use next)',
  );
  if (gcloudAccounts.length === 0 || !ghActive) {
    cancel('Authenticate the tool(s) above, then re-run and opt into production.');
    process.exit(1);
  }
}
