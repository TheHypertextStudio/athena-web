/**
 * Local `.env.local` atomic persistence and cloud (GCP Secret Manager + GitHub) I/O.
 *
 * @remarks
 * Owns reading/writing environment configuration for both local (`.env.local`) and hosted
 * (`staging` / `production`) targets, along with secret normalization, error redaction, and
 * least-privilege Cloud Run runtime Secret Manager IAM bindings.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

import { confirm } from '@clack/prompts';

import { findVar } from '../../packages/env/src/registry';
import {
  PROVIDER_GROUPS,
  providerVars,
  type Environment,
  type ProviderGroup,
} from '../integration-providers';
import { captureCommand, exec, ok, tryRun, unwrap } from './prompts-and-shell';
import {
  buildApiSecretBindings,
  classifyCredentialValue,
  legacySecretName,
  secretName,
  type CredentialStatus,
} from './provider-status';
import {
  destroySupersededSecretVersions,
  parseSecretVersionId,
  type SecretVersionRunner,
} from './secret-versions';

/** Repository and GCP project coordinates for hosted integration reads and writes. */
export interface CloudTarget {
  readonly repo: string;
  readonly project: string;
}

/** Snapshot of credential readiness and in-memory secret/variable values for one environment. */
export interface CloudConfigurationState {
  readonly configuredVars: Set<string>;
  readonly secretNames: Set<string>;
  readonly variableValues: Map<string, string>;
  /** Secret values held only in memory so managed provisioners can repair partial setup. */
  readonly secretValues: Map<string, string>;
  readonly fieldStatuses: Map<string, CredentialStatus>;
  /** Secret objects whose latest versions contain usable values. */
  readonly usableSecretNames: Set<string>;
}

/** Options passed to {@link persistCollectedValues}. */
export interface PersistCollectedOptions {
  readonly env: Environment;
  readonly rootDir: string;
  readonly group: ProviderGroup;
  readonly collected: Readonly<Record<string, string>>;
  readonly state: CloudConfigurationState;
  readonly cloud?: CloudTarget | undefined;
}

interface SecretLookupResult {
  readonly accessible: boolean;
  readonly names: Set<string>;
}

/**
 * Merge `kv` into the env file at `path`, replacing existing keys in place and appending
 * new ones. Preserves comments, ordering, and untouched keys. Writes atomically.
 *
 * @param path - Absolute path to the `.env` file (created if absent).
 * @param kv - Keys to set; empty-string values are skipped (a skip never clears a key).
 */
export function upsertEnvVars(path: string, kv: Record<string, string>): void {
  let existing: string;
  try {
    existing = readFileSync(path, 'utf8');
  } catch {
    existing = '';
  }
  const lines = existing.length > 0 ? existing.split('\n') : [];
  const remaining = new Map(Object.entries(kv).filter(([, v]) => v !== ''));

  const next = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const eq = trimmed.indexOf('=');
    if (eq < 1) return line;
    const key = trimmed.slice(0, eq).trim();
    if (remaining.has(key)) {
      const value = remaining.get(key) ?? '';
      remaining.delete(key);
      return `${key}=${value}`;
    }
    return line;
  });

  // Drop trailing blank lines so appended keys don't get an orphaned gap before them.
  while (next.length > 0 && next[next.length - 1]?.trim() === '') next.pop();
  for (const [key, value] of remaining) next.push(`${key}=${value}`);

  const body = next.join('\n').replace(/\n*$/, '\n');
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, body, { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, path);
}

/**
 * Read a non-secret GitHub Actions variable, preferring the selected environment scope.
 *
 * @param repo - GitHub `owner/repo` slug.
 * @param env - Environment scope name.
 * @param name - Variable name.
 * @returns Variable value or `''` if unset.
 */
export function readGitHubVariable(repo: string, env: Environment, name: string): string {
  const scoped = captureCommand('gh', ['variable', 'get', name, '--env', env, '--repo', repo]);
  if (scoped) return scoped;
  return captureCommand('gh', ['variable', 'get', name, '--repo', repo]) ?? '';
}

function parseGitHubVariableList(raw: string): Map<string, string> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Map();
    const rows: (readonly [string, string])[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;
      const name = typeof record['name'] === 'string' ? record['name'] : '';
      const value = typeof record['value'] === 'string' ? record['value'] : '';
      if (name) rows.push([name, value]);
    }
    return new Map(rows);
  } catch {
    return new Map();
  }
}

/**
 * Read non-secret GitHub variables from repository or environment scope.
 *
 * @param repo - GitHub `owner/repo` slug.
 * @param env - Optional environment scope; omits `--env` when reading repo-wide variables.
 * @returns Map of variable names to values.
 */
export function readGitHubVariables(repo: string, env?: Environment): Map<string, string> {
  const args = ['variable', 'list'];
  if (env) args.push('--env', env);
  args.push('--repo', repo, '--json', 'name,value');
  const raw = captureCommand('gh', args);
  return raw ? parseGitHubVariableList(raw) : new Map<string, string>();
}

function listGcloudSecretNames(project: string): SecretLookupResult {
  const listedSecrets = captureCommand('gcloud', [
    'secrets',
    'list',
    `--project=${project}`,
    '--format=value(name)',
  ]);
  const names = new Set(
    (listedSecrets ?? '')
      .split('\n')
      .map((name) => name.trim())
      .filter(Boolean),
  );
  return { accessible: listedSecrets !== null, names };
}

function resolveSecretSource(
  env: Environment,
  varName: string,
  listedSecretNames: ReadonlySet<string>,
): string | undefined {
  const canonical = secretName(env, varName);
  if (listedSecretNames.has(canonical)) return canonical;
  const legacy = legacySecretName(env, varName);
  return legacy && listedSecretNames.has(legacy) ? legacy : undefined;
}

function readCloudSecretField(
  env: Environment,
  target: CloudTarget,
  varName: string,
  listedSecrets: SecretLookupResult,
  state: CloudConfigurationState,
): void {
  const source = resolveSecretSource(env, varName, listedSecrets.names);
  if (!source) {
    state.fieldStatuses.set(varName, listedSecrets.accessible ? 'missing' : 'inaccessible');
    return;
  }
  const value = captureCommand('gcloud', [
    'secrets',
    'versions',
    'access',
    'latest',
    `--secret=${source}`,
    `--project=${target.project}`,
  ]);
  const status: CredentialStatus = value === null ? 'inaccessible' : classifyCredentialValue(value);
  state.fieldStatuses.set(varName, status);
  if (status === 'ready') {
    state.configuredVars.add(varName);
    state.secretNames.add(source);
    state.usableSecretNames.add(source);
    if (value) state.secretValues.set(varName, value);
  }
}

/**
 * Read local `.env.local` readiness into a {@link CloudConfigurationState}.
 *
 * @param envLocal - Parsed `.env.local` key-value entries.
 * @param env - Target environment.
 * @param groups - Provider groups to inspect.
 * @returns Metadata and variable map for the local environment.
 */
export function readLocalConfiguration(
  envLocal: Readonly<Record<string, string>>,
  env: Environment,
  groups: readonly ProviderGroup[] = PROVIDER_GROUPS,
): CloudConfigurationState {
  const variableValues = new Map(Object.entries(envLocal));
  const configuredVars = new Set<string>();
  const fieldStatuses = new Map<string, CredentialStatus>();
  for (const group of groups) {
    for (const varName of providerVars(group, env)) {
      const status = classifyCredentialValue(envLocal[varName]);
      fieldStatuses.set(varName, status);
      if (status === 'ready') configuredVars.add(varName);
    }
  }
  return {
    configuredVars,
    secretNames: new Set(),
    variableValues,
    secretValues: new Map(),
    fieldStatuses,
    usableSecretNames: new Set(),
  };
}

interface CloudFieldContext {
  readonly env: Environment;
  readonly target: CloudTarget;
  readonly listedSecrets: SecretLookupResult;
  readonly state: CloudConfigurationState;
}

function readCloudGroupField(ctx: CloudFieldContext, group: ProviderGroup, varName: string): void {
  const { env, target, listedSecrets, state } = ctx;
  if (group.cloudVariables?.includes(varName)) {
    const status = state.variableValues.has(varName)
      ? classifyCredentialValue(state.variableValues.get(varName))
      : 'missing';
    state.fieldStatuses.set(varName, status);
    if (status === 'ready') state.configuredVars.add(varName);
    return;
  }
  readCloudSecretField(env, target, varName, listedSecrets, state);
}

/**
 * Read cloud readiness across GCP Secret Manager and GitHub variables without printing values.
 *
 * @param env - Hosted environment (`staging` or `production`).
 * @param target - Repository and GCP project coordinates.
 * @param groups - Provider groups to inspect (defaults to all {@link PROVIDER_GROUPS}).
 * @returns Populated {@link CloudConfigurationState}.
 */
export function readCloudConfiguration(
  env: Environment,
  target: CloudTarget,
  groups: readonly ProviderGroup[] = PROVIDER_GROUPS,
): CloudConfigurationState {
  const listedSecrets = listGcloudSecretNames(target.project);
  const variableValues = readGitHubVariables(target.repo);
  for (const [name, value] of readGitHubVariables(target.repo, env)) {
    variableValues.set(name, value);
  }
  const state: CloudConfigurationState = {
    configuredVars: new Set<string>(),
    secretNames: new Set<string>(),
    variableValues,
    secretValues: new Map<string, string>(),
    fieldStatuses: new Map<string, CredentialStatus>(),
    usableSecretNames: new Set<string>(),
  };
  const fieldCtx: CloudFieldContext = { env, target, listedSecrets, state };

  for (const group of groups) {
    for (const varName of providerVars(group, env)) {
      readCloudGroupField(fieldCtx, group, varName);
    }
  }
  return state;
}

/**
 * Verify the selected `gcloud` session before prompting the operator for cloud credentials.
 *
 * @param target - Repository and GCP project coordinates.
 * @throws When the operator declines reauthentication or login still cannot access the project.
 */
export async function ensureCloudSession(target: CloudTarget): Promise<void> {
  const probe = (): boolean =>
    Boolean(
      tryRun(`gcloud projects describe ${target.project} --format='value(projectId)' 2>/dev/null`),
    );
  if (probe()) return;
  const account = process.env['CLOUDSDK_CORE_ACCOUNT'] ?? '';
  const reauthenticate = unwrap(
    await confirm({
      message: `The selected gcloud session${account ? ` (${account})` : ''} cannot access ${target.project}. Reauthenticate now?`,
      initialValue: true,
    }),
  );
  if (!reauthenticate) throw new Error(`gcloud access to ${target.project} is required.`);
  exec(`gcloud auth login${account ? ` ${account}` : ''}`);
  if (!probe()) throw new Error(`gcloud still cannot access ${target.project} after login.`);
}

/**
 * Normalize one operator-provided secret before it crosses the Secret Manager boundary.
 *
 * @remarks
 * Provider credentials are single logical values, so surrounding clipboard whitespace is never
 * meaningful. Trimming here prevents an invisible trailing newline from becoming part of an OAuth
 * client id while preserving internal spaces such as `Docket <no-reply@example.com>`.
 *
 * @param value - Raw operator input.
 * @returns Trimmed non-empty secret string.
 * @throws When the supplied value contains only whitespace.
 */
export function normalizeCloudSecret(value: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error('Cloud secret value must not be empty.');
  return normalized;
}

/**
 * Remove credential-shaped values from provider errors before terminal output.
 *
 * @param value - Caught error or unknown failure payload.
 * @returns Redacted error string safe for logs.
 */
export function redactIntegrationError(value: unknown): string {
  const message = value instanceof Error ? value.message : String(value);
  return message
    .replace(/(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9_*]+/gu, '[Stripe key redacted]')
    .replace(/whsec_[A-Za-z0-9]+/gu, '[Stripe webhook secret redacted]');
}

/**
 * Build the least-privilege Secret Manager binding for the default Cloud Run runtime identity.
 *
 * @param projectNumber - Numeric GCP project number.
 * @param name - Secret Manager secret id.
 * @param project - GCP project id.
 * @returns `gcloud` argument vector for `add-iam-policy-binding`.
 */
export function runtimeSecretAccessorBindingArgs(
  projectNumber: string,
  name: string,
  project: string,
): string[] {
  return [
    'secrets',
    'add-iam-policy-binding',
    name,
    `--project=${project}`,
    `--member=serviceAccount:${projectNumber}-compute@developer.gserviceaccount.com`,
    '--role=roles/secretmanager.secretAccessor',
    '--quiet',
  ];
}

/**
 * Ensure the Cloud Run runtime can read one mounted secret without broad project access.
 *
 * @param project - GCP project id.
 * @param name - Secret Manager secret id.
 * @throws When the project number cannot be resolved.
 */
export function ensureRuntimeSecretAccess(project: string, name: string): void {
  const projectNumber = tryRun(
    `gcloud projects describe ${project} --format='value(projectNumber)'`,
  );
  if (!projectNumber) {
    throw new Error(`Could not resolve the project number for ${project}`);
  }
  execFileSync('gcloud', runtimeSecretAccessorBindingArgs(projectNumber, name, project), {
    stdio: 'inherit',
  });
}

/** Options for writing a single GCP Secret Manager secret version and pruning older ones. */
export interface PushCloudSecretOptions {
  readonly env: Environment;
  readonly target: CloudTarget;
  readonly varName: string;
  readonly value: string;
  readonly tryRunFn?: (cmd: string) => string;
  readonly writeSecretFn?: (args: readonly string[], input: string) => string;
  readonly ensureAccessFn?: (project: string, name: string) => void;
  readonly runner?: SecretVersionRunner;
}

function execGcloudSecretWrite(args: readonly string[], input: string): string {
  return execFileSync('gcloud', args, {
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'inherit'],
  }).trim();
}

/**
 * Create or rotate a Secret Manager secret and destroy superseded enabled versions.
 *
 * @param options - Target environment, GCP project, secret name, and credential value.
 * @returns Version identifiers destroyed during cleanup.
 */
export function pushCloudSecret(options: PushCloudSecretOptions): readonly string[] {
  const { env, target, varName, value } = options;
  const normalized = normalizeCloudSecret(value);
  const name = secretName(env, varName);
  const runTry = options.tryRunFn ?? tryRun;
  const writeSecret = options.writeSecretFn ?? execGcloudSecretWrite;
  const ensureAccess = options.ensureAccessFn ?? ensureRuntimeSecretAccess;

  const exists = Boolean(
    runTry(`gcloud secrets describe ${name} --project=${target.project} --format='value(name)'`),
  );
  const args = exists
    ? [
        'secrets',
        'versions',
        'add',
        name,
        `--project=${target.project}`,
        '--data-file=-',
        '--format=value(name)',
      ]
    : [
        'secrets',
        'create',
        name,
        `--project=${target.project}`,
        '--replication-policy=automatic',
        '--data-file=-',
      ];
  // Pipe via stdin so staging/prod secrets stay in memory and never touch disk or argv.
  const createdResource = writeSecret(args, normalized);
  ensureAccess(target.project, name);

  let destroyed: readonly string[] = [];
  if (exists) {
    const keepVersion = parseSecretVersionId(createdResource) ?? undefined;
    destroyed = destroySupersededSecretVersions({
      project: target.project,
      secretName: name,
      ...(keepVersion ? { keepVersion } : {}),
      ...(options.runner ? { runner: options.runner } : {}),
    }).destroyedVersions;
  }

  const prunedNote =
    destroyed.length > 0 ? `, destroyed ${String(destroyed.length)} old version(s)` : '';
  ok(`${varName} → secret ${name} (${exists ? `new version${prunedNote}` : 'created'})`);
  return destroyed;
}

function pushSecret(env: Environment, target: CloudTarget, varName: string, value: string): void {
  pushCloudSecret({ env, target, varName, value });
}

function pushVariable(env: Environment, target: CloudTarget, key: string, value: string): void {
  exec(`gh variable set ${key} --env ${env} --repo ${target.repo} --body ${JSON.stringify(value)}`);
  ok(`${key} → GitHub ${env} variable`);
}

/**
 * Publish the non-secret list of Cloud Run env-to-secret bindings consumed by `deploy.yml`.
 *
 * @param env - Hosted environment.
 * @param target - Repository and GCP project coordinates.
 * @param secretNames - Usable Secret Manager secret ids.
 */
export function pushApiSecretBindings(
  env: Environment,
  target: CloudTarget,
  secretNames: ReadonlySet<string>,
): void {
  const body = buildApiSecretBindings(env, secretNames).join('\n');
  execFileSync(
    'gh',
    ['variable', 'set', 'API_SECRET_BINDINGS', '--env', env, '--repo', target.repo, '--body', body],
    { stdio: 'inherit' },
  );
  ok(`API_SECRET_BINDINGS → GitHub ${env} variable`);
}

/**
 * Persist collected provider credentials to `.env.local` or GCP/GitHub and update `state`.
 *
 * @param opts - Target environment, collected values, and state cache to update in place.
 */
export function persistCollectedValues(opts: PersistCollectedOptions): void {
  const { env, rootDir, group, collected, state, cloud } = opts;
  if (env === 'local') {
    upsertEnvVars(resolve(rootDir, '.env.local'), collected);
    for (const [name, value] of Object.entries(collected)) {
      state.variableValues.set(name, value);
      const status = classifyCredentialValue(value);
      state.fieldStatuses.set(name, status);
      if (status === 'ready') state.configuredVars.add(name);
    }
    ok(`wrote ${Object.keys(collected).join(', ')} to .env.local`);
    return;
  }
  if (!cloud) return;
  for (const [name, value] of Object.entries(collected)) {
    const spec = findVar(name);
    if (group.cloudVariables?.includes(name) || spec?.scope === 'client') {
      pushVariable(env, cloud, name, value);
    } else {
      pushSecret(env, cloud, name, value);
      state.secretNames.add(secretName(env, name));
      state.usableSecretNames.add(secretName(env, name));
      state.secretValues.set(name, value);
    }
    state.variableValues.set(name, value);
    const status = classifyCredentialValue(value);
    state.fieldStatuses.set(name, status);
    if (status === 'ready') state.configuredVars.add(name);
  }
}
