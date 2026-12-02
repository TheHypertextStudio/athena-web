/**
 * Top-level CLI argument parsing and multi-environment wizard runner for `pnpm integrations`.
 *
 * @remarks
 * Parses `--env`, `--provider`, and `--help` flags, builds CLI help text, and executes
 * {@link runIntegrationSetup} across one or more environments on behalf of `scripts/integrations-setup.ts`
 * and `scripts/bootstrap.ts`.
 */

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { intro, multiselect, outro } from '@clack/prompts';

import { PROVIDER_GROUPS, type Environment, type ProviderId } from '../integration-providers';
import { confirmAuthAccounts } from './auth-accounts';
import { detectRepo, ok, tryRun, unwrap } from './prompts-and-shell';
import { setupEnvironment } from './provider-setup';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ENVIRONMENTS: readonly Environment[] = ['local', 'staging', 'production'];
const PROVIDER_IDS: readonly ProviderId[] = PROVIDER_GROUPS.map((group) => group.id);

/** Options accepted by {@link runIntegrationSetup} when invoked programmatically or via CLI. */
export interface SetupOptions {
  /** GitHub owner/repo for cloud writes (detected from git when omitted). */
  readonly repo?: string;
  /** Default GCP project id to seed cloud prompts (e.g. bootstrap's chosen project). */
  readonly defaultProject?: string;
  /** Set when the caller (bootstrap) has already confirmed gcloud/gh accounts. */
  readonly authConfirmed?: boolean;
  /** Set when invoked inside another clack flow (bootstrap) — suppresses our own intro/outro. */
  readonly embedded?: boolean;
  /** Pre-scope the environments to configure; when set, the multiselect prompt is skipped. */
  readonly environments?: Environment[] | undefined;
  /** Pre-scope providers for automation/tests; otherwise the status picker is shown. */
  readonly providers?: ProviderId[] | undefined;
}

/** Parsed standalone CLI flags returned by {@link parseIntegrationArgs}. */
export interface IntegrationCliOptions {
  readonly environments?: Environment[] | undefined;
  readonly providers?: ProviderId[] | undefined;
  readonly help: boolean;
}

type IntegrationFlag = '--env' | '--provider';

function parseFlagValues(raw: string, flag: IntegrationFlag): string[] {
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      if (flag === '--env' && !ENVIRONMENTS.includes(value as Environment)) {
        throw new Error(`Unknown integration environment: ${value}`);
      }
      if (flag === '--provider' && !PROVIDER_IDS.includes(value as ProviderId)) {
        throw new Error(`Unknown integration provider: ${value}`);
      }
      return value;
    });
}

function appendFlagValues(
  flag: IntegrationFlag,
  values: readonly string[],
  environments: Environment[],
  providers: ProviderId[],
): void {
  for (const value of values) {
    if (flag === '--env' && !environments.includes(value as Environment)) {
      environments.push(value as Environment);
    }
    if (flag === '--provider' && !providers.includes(value as ProviderId)) {
      providers.push(value as ProviderId);
    }
  }
}

function consumeFlagArg(
  args: readonly string[],
  index: number,
  arg: string,
  environments: Environment[],
  providers: ProviderId[],
): number {
  const inline = /^(--env|--provider)=(.*)$/.exec(arg);
  const flag = (inline?.[1] ?? (arg === '--env' || arg === '--provider' ? arg : undefined)) as
    IntegrationFlag | undefined;
  if (!flag) throw new Error(`Unknown integrations flag: ${arg}`);
  const nextIndex = inline ? index : index + 1;
  const raw = inline?.[2] ?? args[nextIndex];
  if (!raw || raw.startsWith('--')) throw new Error(`${flag} requires a value`);
  appendFlagValues(flag, parseFlagValues(raw, flag), environments, providers);
  return nextIndex;
}

/**
 * Parse focused standalone wizard flags; repeated flags are accepted and de-duplicated.
 *
 * @param args - CLI arguments (typically `process.argv.slice(2)`).
 * @returns Normalized {@link IntegrationCliOptions}.
 * @throws When an unknown flag, missing value, unknown environment, or unknown provider is passed.
 */
export function parseIntegrationArgs(args: readonly string[]): IntegrationCliOptions {
  const environments: Environment[] = [];
  const providers: ProviderId[] = [];
  let help = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg || arg === '--') continue;
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    index = consumeFlagArg(args, index, arg, environments, providers);
  }

  return {
    environments: environments.length > 0 ? environments : undefined,
    providers: providers.length > 0 ? providers : undefined,
    help,
  };
}

/** Return formatted CLI usage instructions for `pnpm integrations -- --help`. */
export function integrationHelp(): string {
  return [
    'Usage: pnpm integrations -- [flags]',
    '',
    '  --env <name>       configure local, staging, or production (repeatable)',
    '  --provider <id>    focus on a provider id (repeatable; e.g. github)',
    '  --help, -h         show this help',
    '',
    'Examples:',
    '  pnpm integrations -- --env production --provider github',
    '  pnpm integrations -- --env staging,production --provider google',
    '',
    'With no flags, the wizard asks for the environment and providers interactively.',
  ].join('\n');
}

/**
 * Run the interactive integration setup across one or more environments.
 *
 * @param opts - Optional repo, default GCP project, and auth-confirmed flag (see {@link SetupOptions}).
 */
export async function runIntegrationSetup(opts: SetupOptions = {}): Promise<void> {
  if (!opts.embedded) {
    intro('Docket integrations — OAuth providers, Stripe, Anthropic, email, observability');
  }

  const repo = opts.repo ?? detectRepo();

  // The caller may pre-scope the environments (bootstrap drives one per phase); otherwise ask.
  const chosen =
    opts.environments ??
    unwrap(
      await multiselect<Environment>({
        message: 'Which environments to configure? (each uses its own credentials)',
        initialValues: ['local'],
        required: true,
        options: [
          { value: 'local', label: 'local', hint: 'writes .env.local' },
          { value: 'staging', label: 'staging', hint: 'GCP Secret Manager + GitHub env' },
          { value: 'production', label: 'production', hint: 'GCP Secret Manager + GitHub env' },
        ],
      }),
    );

  // Confirm gcloud/gh accounts before any cloud writes (never assume the active one).
  const needsCloud = chosen.some((env) => env !== 'local');
  if (needsCloud && !opts.authConfirmed) await confirmAuthAccounts();
  const defaultProject =
    opts.defaultProject ?? (needsCloud ? tryRun('gcloud config get-value project') : '');

  for (const env of chosen) {
    await setupEnvironment({
      env,
      repo,
      defaultProject,
      rootDir: ROOT,
      providerIds: opts.providers,
    });
  }

  const doneMsg = chosen.includes('local')
    ? 'Integrations done — run `pnpm env:check` to validate the local contract.'
    : 'Integrations done.';
  if (opts.embedded) {
    ok(doneMsg);
  } else {
    outro(doneMsg);
  }
}
