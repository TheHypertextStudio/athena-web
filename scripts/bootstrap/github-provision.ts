/**
 * GitHub Actions variable and secret provisioning for `pnpm bootstrap`.
 */

import { execFileSync, execSync } from 'node:child_process';

import { buildApiSecretBindings, exec, tryRun } from '../integrations-setup';

import { ok, section } from './cli';
import {
  type BootstrapConfig,
  operatorGroupRoles,
  PRODUCTION_VAR_NAMES,
  REPO_VAR_NAMES,
  shellArg,
} from './contract';
import type { StorageBootstrapResult } from './gcp-storage';
import { assertWritesEveryName } from './github';

/** Provisioned GCP identities and storage metadata published to GitHub Actions. */
export interface GithubSetupInput {
  readonly cfg: BootstrapConfig;
  readonly saEmail: string;
  readonly apiRuntimeSaEmail: string;
  readonly wifProvider: string;
  readonly storage: StorageBootstrapResult;
}

function buildRepoVars(input: GithubSetupInput): Record<string, string> {
  const { cfg, saEmail, apiRuntimeSaEmail, wifProvider, storage } = input;
  return {
    GCP_PROJECT_ID: cfg.project,
    GCP_REGION: cfg.region,
    GCP_SERVICE_ACCOUNT: saEmail,
    GCP_API_RUNTIME_SERVICE_ACCOUNT: apiRuntimeSaEmail,
    GCP_WIF_PROVIDER: wifProvider,
    GCP_TURBO_CACHE_WIF_PROVIDER: wifProvider,
    GCP_TURBO_CACHE_SERVICE_ACCOUNT: storage.cacheClientSaEmail,
    TURBO_API: storage.cacheUrl,
    TURBO_TEAM: 'docket',
    NEON_PROJECT_ID: cfg.neonProjectId,
  };
}

function buildProductionVars(
  cfg: BootstrapConfig,
  storage: StorageBootstrapResult,
): Record<string, string> {
  return {
    PASSKEY_RP_ID: cfg.domain,
    API_URL: cfg.apiUrl,
    WEB_URL: cfg.webUrl,
    ADMIN_URL: cfg.adminUrl,
    BETTER_AUTH_ALLOWED_HOSTS: [
      new URL(cfg.webUrl).host,
      new URL(cfg.apiUrl).host,
      new URL(cfg.adminUrl).host,
    ].join(','),
    GOOGLE_OAUTH_PUBLIC: 'false',
    GCS_BLOB_BUCKET: storage.artifactBucket,
    ...(cfg.workspaceDomain
      ? {
          GOOGLE_WORKSPACE_DOMAIN: cfg.workspaceDomain,
          ADMIN_GOOGLE_GROUP_ROLES: operatorGroupRoles(cfg.workspaceDomain),
        }
      : {}),
  };
}

function syncProductionDefaults(repo: string, defaults: Readonly<Record<string, string>>): void {
  const existingProductionVars = new Set(
    tryRun(`gh variable list --env production --repo ${repo} --json name --jq '.[].name'`)
      .split('\n')
      .map((name) => name.trim())
      .filter(Boolean),
  );
  for (const [key, value] of Object.entries(defaults)) {
    if (existingProductionVars.has(key)) {
      ok(`${key} (production, kept existing)`);
      continue;
    }
    exec(`gh variable set ${key} --env production --body ${shellArg(value)} --repo ${repo}`);
    ok(`${key} (production, first run)`);
  }
}

function syncApiSecretBindings(cfg: BootstrapConfig): void {
  const configuredSecrets = new Set(
    tryRun(`gcloud secrets list --project=${cfg.project} --format='value(name)'`)
      .split('\n')
      .map((name) => name.trim())
      .filter(Boolean),
  );
  execFileSync(
    'gh',
    [
      'variable',
      'set',
      'API_SECRET_BINDINGS',
      '--env',
      'production',
      '--repo',
      cfg.repo,
      '--body',
      buildApiSecretBindings('production', configuredSecrets).join('\n'),
    ],
    { stdio: 'inherit' },
  );
  ok('API_SECRET_BINDINGS');
}

/**
 * Write repository variables, production environment variables, secret bindings, and Neon API key.
 *
 * @param input - Confirmed production configuration and provisioned GCP outputs.
 */
export function setupGithub(input: GithubSetupInput): void {
  const { cfg, storage } = input;
  section('GitHub — Repository Variables');

  const repoVars = buildRepoVars(input);
  const productionVars = buildProductionVars(cfg, storage);

  // The name lists are what `pnpm doctor` reports a project against, so they have to stay a
  // description of what this actually writes. Checked here rather than trusted, because a name
  // dropped from one side and not the other is precisely the drift doctor exists to catch.
  assertWritesEveryName(repoVars, REPO_VAR_NAMES, 'REPO_VAR_NAMES');
  assertWritesEveryName(productionVars, PRODUCTION_VAR_NAMES, 'PRODUCTION_VAR_NAMES');

  // Written only when absent. These are decisions an operator makes once and then lives with, so
  // re-running bootstrap for an unrelated reason must not silently revoke everyone's console
  // access by resetting the switch to its first-run default.
  const productionDefaults: Record<string, string> = {
    ADMIN_GOOGLE_SSO_ENABLED: 'false',
  };

  for (const [key, value] of Object.entries(repoVars)) {
    exec(`gh variable set ${key} --body ${shellArg(value)} --repo ${cfg.repo}`);
    ok(key);
  }
  for (const [key, value] of Object.entries(productionVars)) {
    exec(`gh variable set ${key} --env production --body ${shellArg(value)} --repo ${cfg.repo}`);
    ok(`${key} (production)`);
  }
  syncProductionDefaults(cfg.repo, productionDefaults);
  syncApiSecretBindings(cfg);

  section('GitHub — Repository Secrets');
  if (cfg.neonApiKey !== null) {
    execSync(`gh secret set NEON_API_KEY --repo ${cfg.repo}`, {
      encoding: 'utf8',
      stdio: ['pipe', 'inherit', 'inherit'],
      input: cfg.neonApiKey,
    });
    ok('NEON_API_KEY');
  }
}
