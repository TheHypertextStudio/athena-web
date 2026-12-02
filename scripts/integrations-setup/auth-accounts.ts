/**
 * Authenticated CLI account discovery and GCP project selection for `pnpm integrations`.
 *
 * @remarks
 * Confirms which `gcloud` and `gh` accounts are active before cloud writes run, and presents
 * accessible GCP projects (preferring the repository's `GCP_PROJECT_ID` variable over machine
 * defaults). Depends only on `prompts-and-shell`.
 */

import process from 'node:process';

import { select, text } from '@clack/prompts';

import { exec, ok, tryRun, unwrap, warn } from './prompts-and-shell';

/** An authenticated CLI account (`gcloud` email or `gh` login) and whether it is active. */
export interface Account {
  readonly id: string;
  readonly active: boolean;
}

/** Sentinel option value meaning "let me type an id that isn't in the list". */
const MANUAL_PROJECT = '__manual__';

let gcloudAccountsCache: Account[] | undefined;
let ghAccountsCache: Account[] | undefined;
let gcloudProjectsCache: string[] | undefined;

/** Return the active account's id, or the first, or `''` — the natural default selection. */
function activeId(accounts: readonly Account[]): string {
  return accounts.find((a) => a.active)?.id ?? accounts[0]?.id ?? '';
}

function parseGcloudAccountEntry(entry: unknown): Account | undefined {
  if (typeof entry !== 'object' || entry === null) return undefined;
  if (!('account' in entry) || typeof entry.account !== 'string') return undefined;
  const status = 'status' in entry && typeof entry.status === 'string' ? entry.status : '';
  return { id: entry.account, active: status.toUpperCase() === 'ACTIVE' };
}

/**
 * List every authenticated `gcloud` account (memoized for the lifetime of the process).
 *
 * @returns Authenticated `gcloud` accounts with active status.
 */
export function listGcloudAccounts(): Account[] {
  if (gcloudAccountsCache) return gcloudAccountsCache;
  const result: Account[] = [];
  const json = tryRun('gcloud auth list --format=json 2>/dev/null');
  let parsed: unknown;
  try {
    parsed = json ? JSON.parse(json) : [];
  } catch {
    parsed = [];
  }
  if (Array.isArray(parsed)) {
    for (const entry of parsed as unknown[]) {
      const account = parseGcloudAccountEntry(entry);
      if (account) result.push(account);
    }
  }
  gcloudAccountsCache = result;
  return result;
}

/**
 * List every authenticated `gh` account for `github.com` (memoized), parsed from `gh auth status`.
 *
 * @returns Authenticated GitHub CLI accounts with active status.
 */
export function listGhAccounts(): Account[] {
  if (ghAccountsCache) return ghAccountsCache;
  const out = tryRun('gh auth status --hostname github.com 2>&1');
  const accounts: { id: string; active: boolean }[] = [];
  for (const raw of out.split('\n')) {
    const line = raw.trim();
    const loggedIn = /Logged in to \S+ account (\S+)/.exec(line);
    if (loggedIn?.[1]) {
      accounts.push({ id: loggedIn[1], active: false });
      continue;
    }
    if (/Active account:\s*true/i.test(line)) {
      const last = accounts[accounts.length - 1];
      if (last) last.active = true;
    }
  }
  if (accounts.length === 0) {
    // Older gh phrasing: "Logged in to github.com as <user>".
    const legacy = /Logged in to \S+ as (\S+)/.exec(out);
    if (legacy?.[1]) accounts.push({ id: legacy[1], active: true });
  }
  ghAccountsCache = accounts;
  return accounts;
}

/** Pick one account id from a list — defaults to active, only prompting when there's a choice. */
async function chooseAccount(message: string, accounts: readonly Account[]): Promise<string> {
  const active = activeId(accounts);
  if (accounts.length <= 1) return active;
  return unwrap(
    await select<string>({
      message,
      initialValue: active,
      options: accounts.map((a) => ({
        value: a.id,
        label: a.id,
        ...(a.active ? { hint: 'active' } : {}),
      })),
    }),
  );
}

/**
 * Confirm which `gcloud` and `gh` accounts to use — never silently assume the active one.
 *
 * @remarks
 * Sets `CLOUDSDK_CORE_ACCOUNT` for this process (and its child `gcloud` calls) rather than
 * mutating the user's global `gcloud` config. For `gh` it switches the active account only when a
 * different one is chosen.
 */
export async function confirmAuthAccounts(): Promise<void> {
  const gcloud = listGcloudAccounts();
  if (gcloud.length === 0) {
    warn('no authenticated gcloud account — run: gcloud auth login (cloud writes will fail)');
  } else {
    const chosen = await chooseAccount('Which gcloud account?', gcloud);
    process.env['CLOUDSDK_CORE_ACCOUNT'] = chosen;
    ok(`gcloud account: ${chosen}`);
  }

  const gh = listGhAccounts();
  if (gh.length === 0) {
    warn('no authenticated gh account — run: gh auth login (GitHub writes will fail)');
  } else {
    const before = activeId(gh);
    const chosen = await chooseAccount('Which GitHub (gh) account?', gh);
    if (chosen && chosen !== before) {
      exec(`gh auth switch --hostname github.com --user ${chosen}`);
      ok(`gh account switched to: ${chosen}`);
    } else {
      ok(`gh account: ${chosen}`);
    }
  }
}

/** List GCP project ids the chosen account can access (memoized; empty if unavailable). */
function listGcloudProjects(): string[] {
  if (gcloudProjectsCache) return gcloudProjectsCache;
  const out = tryRun(
    'gcloud projects list --format="value(projectId)" --sort-by=projectId 2>/dev/null',
  );
  gcloudProjectsCache = out
    ? out
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    : [];
  return gcloudProjectsCache;
}

/**
 * Pick a GCP project — never just assume the config default.
 *
 * @remarks
 * Presents a menu of the projects the active account can access (with the fallback flagged as
 * current), plus a manual-entry option; falls back to a plain text prompt when the list cannot
 * be fetched.
 *
 * @param fallback - Default project id (prefer the repo's `GCP_PROJECT_ID` GitHub variable over
 *   local `gcloud config get-value project`).
 * @param label - Context suffix shown in the prompt (e.g. `'staging'`).
 * @returns Chosen GCP project id.
 */
export async function chooseGcloudProject(fallback: string, label = ''): Promise<string> {
  const suffix = label ? ` for ${label}` : '';
  const typeId = async (): Promise<string> =>
    unwrap(
      await text({
        message: `GCP project id${suffix}`,
        defaultValue: fallback,
        placeholder: fallback || 'my-gcp-project',
      }),
    );

  const projects = listGcloudProjects();
  if (projects.length === 0) {
    warn(
      `Could not list GCP projects for the active account (\`gcloud projects list\` returned ` +
        `nothing — re-run \`gcloud auth login\` if this persists). Falling back to typed entry.`,
    );
    return typeId();
  }

  const chosen = unwrap(
    await select<string>({
      message: `Which GCP project${suffix}?`,
      initialValue: fallback !== '' ? fallback : (projects[0] ?? ''),
      options: [
        ...projects.map((p) => ({
          value: p,
          label: p,
          ...(p === fallback ? { hint: 'current' } : {}),
        })),
        { value: MANUAL_PROJECT, label: '✎ Enter a different project id…' },
      ],
    }),
  );
  return chosen === MANUAL_PROJECT ? typeId() : chosen;
}
