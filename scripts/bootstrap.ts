/**
 * `pnpm bootstrap` — set up Docket for local development, and optionally provision production.
 *
 * @remarks
 * Dev-first flow:
 *   Phase 1 (always): check dev tools (openssl/docker) → write a local-only `.env.local`
 *     (its own freshly-generated dev secrets) → optionally walk through local integrations.
 *   Phase 2 (opt-in): provision production — gcloud/gh prereqs + account confirmation, GCP
 *     APIs/service account/WIF/Artifact Registry/Secret Manager, GitHub Actions vars + secrets,
 *     every production provider unless the operator explicitly passes `--skip-providers`.
 *
 * Production secrets are held in memory and pushed straight to Secret Manager / GitHub — never
 * written to disk. Idempotent — safe to re-run; existing resources are detected and skipped.
 * Cloud Run URLs are unknown until the first deploy; the script prints the follow-up commands.
 */

import { execSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { cancel, confirm, intro, note, outro } from '@clack/prompts';

import { checkDevPrereqs, checkProdPrereqs, ok, run, section, warn } from './bootstrap/cli';
import type { BootstrapConfig } from './bootstrap/contract';
import { setupDevTunnel } from './bootstrap/dev-tunnel';
import { bootstrapHelp, type BootstrapFlags, parseBootstrapFlags } from './bootstrap/flags';
import { setupGcp } from './bootstrap/gcp-provision';
import { setupGithub } from './bootstrap/github-provision';
import { reconcileLocalConfig } from './bootstrap/local-config';
import { gatherConfig, printNextSteps } from './bootstrap/prod-config';
import {
  confirmAuthAccounts,
  detectRepo,
  ensureRuntimeSecretAccess,
  runIntegrationSetup,
  tryRun,
  unwrap,
} from './integrations-setup';

export {
  API_RUNTIME_ORG_ROLE,
  API_RUNTIME_SA_NAME,
  AR_REPO,
  DEPLOY_SA_ROLES,
  normalizeWorkspaceDomain,
  OPERATOR_GROUPS,
  operatorGroupRoles,
  PRODUCTION_VAR_NAMES,
  REPO_VAR_NAMES,
  REQUIRED_GCP_APIS,
  SA_NAME,
  shellArg,
  WIF_POOL,
  WIF_PROVIDER,
} from './bootstrap/contract';
export { type BootstrapFlags, parseBootstrapFlags } from './bootstrap/flags';
export { API_RUNTIME_SA_ROLES } from './bootstrap/gcp-iam';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Reconcile `.env.local` against `.env.example` and report unresolved diagnostics.
 *
 * @throws When `.env.local` has one or more unresolved configuration problems.
 */
export function writeEnvLocal(): void {
  section('Local dev env (.env.local)');
  const result = reconcileLocalConfig({
    envPath: resolve(ROOT, '.env.local'),
    examplePath: resolve(ROOT, '.env.example'),
    platform: process.platform === 'darwin' ? 'darwin' : 'linux',
  });
  if (result.diagnostics.length > 0) {
    for (const issue of result.diagnostics) {
      warn(`${issue.id}: ${issue.message}\n  Recovery: ${issue.recovery}`);
    }
    throw new Error(
      `.env.local has ${String(result.diagnostics.length)} unresolved configuration problem(s)`,
    );
  }
  ok(result.changed ? '.env.local reconciled' : '.env.local already converged');
}

function provisionBaseSecrets(cfg: BootstrapConfig): void {
  // These PROD secrets are generated/entered, held only in memory, and piped straight into
  // Secret Manager via stdin (--data-file=-) — they are NEVER written to local disk. The local
  // .env.local later generates its OWN independent dev secrets (see writeEnvLocal).
  const secrets: { name: string; value: string; label: string }[] = [
    { name: 'docket-database-url', value: cfg.databaseUrl, label: 'DATABASE_URL' },
    {
      name: 'docket-auth-secret',
      value: run('openssl rand -base64 32'),
      label: 'BETTER_AUTH_SECRET',
    },
    { name: 'docket-cron-secret', value: run('openssl rand -hex 24'), label: 'CRON_SECRET' },
  ];

  const created: string[] = [];
  const skipped: string[] = [];
  for (const { name, value, label } of secrets) {
    const exists = tryRun(
      `gcloud secrets describe ${name} --project=${cfg.project} --format='value(name)'`,
    );
    if (exists) {
      skipped.push(`• ${name} (${label}) — already exists, left as-is`);
    } else {
      execSync(
        `gcloud secrets create ${name} --project=${cfg.project} --replication-policy=automatic --data-file=-`,
        { input: value, stdio: ['pipe', 'inherit', 'inherit'] },
      );
      created.push(`✓ ${name} (${label})`);
    }
    ensureRuntimeSecretAccess(cfg.project, name);
  }
  note([...created, ...skipped].join('\n') || '(none)', 'Secret Manager');
}

async function runLocalPhase(flags: BootstrapFlags): Promise<void> {
  if (flags.skipLocal) {
    ok('Skipped local setup (--skip-local).');
    return;
  }
  checkDevPrereqs();
  writeEnvLocal();
  if (!flags.skipProviders) {
    const localIntegrations = unwrap(
      await confirm({
        message: 'Set up all local provider credentials now (Google/GitHub/Linear/… for dev)?',
        initialValue: false,
      }),
    );
    if (localIntegrations) {
      await runIntegrationSetup({ environments: ['local'], embedded: true });
    }
  }
  if (!flags.skipTunnel) await setupDevTunnel(ROOT);
}

async function shouldProvisionProduction(flags: BootstrapFlags): Promise<boolean> {
  if (flags.skipProduction) return false;
  if (flags.production) return true;
  return unwrap(
    await confirm({
      message: 'Also provision production now (GCP + GitHub)? You can run this later.',
      initialValue: false,
    }),
  );
}

async function runExistingInfrastructureProviders(skipProviders: boolean): Promise<void> {
  const repo = detectRepo();
  if (!repo) throw new Error('Could not detect the GitHub owner/repo from origin');
  const githubProject = tryRun(`gh variable get GCP_PROJECT_ID --repo ${repo} 2>/dev/null`);
  const project =
    githubProject !== '' ? githubProject : tryRun('gcloud config get-value project 2>/dev/null');
  if (!project) {
    throw new Error('Could not resolve the production GCP project from GitHub or gcloud');
  }
  ok('Skipped production infrastructure provisioning (--skip-infrastructure).');
  if (!skipProviders) {
    await runIntegrationSetup({
      environments: ['production'],
      repo,
      defaultProject: project,
      authConfirmed: true,
      embedded: true,
    });
  } else {
    warn('Skipped mandatory production providers by explicit request (--skip-providers).');
  }
  outro('Bootstrap complete — existing production foundation reused.');
}

async function main(): Promise<void> {
  const flags = parseBootstrapFlags(process.argv.slice(2));
  intro('Docket bootstrap — local dev setup (+ optional production)');

  if (flags.help) {
    note(bootstrapHelp(), 'Bootstrap flags');
    outro('No changes made.');
    return;
  }

  note(
    [
      'First, this sets up your local development environment:',
      '  • writes a local-only .env.local (its own dev secrets, mock mode)',
      '  • optionally walks you through local OAuth/integration credentials',
      '',
      'Then it optionally provisions production (only if you opt in):',
      '  • GCP service account, Workload Identity, Artifact Registry, Secret Manager',
      '  • GitHub Actions variables + the Neon API key secret',
      '',
      'Prod secrets are pushed straight to Secret Manager / GitHub — never written to disk.',
      '',
      'Use `pnpm bootstrap -- --help` to skip or force whole phases explicitly.',
    ].join('\n'),
    'Overview',
  );

  await runLocalPhase(flags);

  if (!(await shouldProvisionProduction(flags))) {
    note(
      [
        'Local dev is ready. To run it:',
        '  • pnpm db:up        # start local Postgres (Docker)',
        '  • pnpm db:migrate   # apply migrations',
        '  • pnpm dev          # start the apps',
        '',
        'When you are ready for production, re-run `pnpm bootstrap` and opt in.',
      ].join('\n'),
      'Next steps — local dev',
    );
    outro('Local dev ready.');
    return;
  }

  checkProdPrereqs();
  await confirmAuthAccounts();
  if (flags.skipInfrastructure) {
    await runExistingInfrastructureProviders(flags.skipProviders);
    return;
  }
  const cfg = await gatherConfig();
  const { saEmail, apiRuntimeSaEmail, wifProvider, storage } = setupGcp(cfg, provisionBaseSecrets);
  setupGithub({ cfg, saEmail, apiRuntimeSaEmail, wifProvider, storage });

  if (!flags.skipProviders) {
    await runIntegrationSetup({
      environments: ['production'],
      repo: cfg.repo,
      defaultProject: cfg.project,
      authConfirmed: true,
      embedded: true,
    });
  } else {
    warn('Skipped mandatory production providers by explicit request (--skip-providers).');
  }

  printNextSteps(cfg);
  outro('Bootstrap complete — local dev + production provisioned.');
}

// Self-invoke only when run directly (tests import the pure flag parser).
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((err: unknown) => {
    cancel(`Bootstrap failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
