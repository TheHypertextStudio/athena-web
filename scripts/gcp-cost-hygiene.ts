/**
 * `pnpm gcp:cost-hygiene` — idempotent live GCP cost-hygiene convergence script.
 *
 * @remarks
 * Converges the target GCP project (`athena-services` by default) to Docket's zero-idle-cost
 * baseline:
 *   1. Applies the Artifact Registry cleanup policy (`keep 5`, delete untagged/older >7d).
 *   2. Destroys superseded enabled Secret Manager versions, keeping the latest enabled version.
 *   3. Scales the production Cloud Run API service (`docket-api`) to `--min-instances=0`.
 *   4. Prints a clear summary (supports `--dry-run`).
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  applyArtifactRegistryCleanupPolicy,
  ARTIFACT_REGISTRY_KEEP_COUNT,
  ARTIFACT_REGISTRY_RETENTION_DAYS,
  type GcloudRunner,
} from './bootstrap/artifact-registry';
import { AR_REPO } from './bootstrap/contract';
import {
  destroySupersededSecretVersions,
  type DestroySupersededVersionsResult,
} from './integrations-setup/secret-versions';

const DEFAULT_PROJECT = 'athena-services';
const DEFAULT_REGION = 'us-central1';
const DEFAULT_SERVICE = 'docket-api';

/** Step execution status reported by {@link runGcpCostHygiene}. */
export type HygieneStepStatus =
  'applied' | 'already_clean' | 'dry_run' | 'blocked_billing_disabled' | 'failed';

/** CLI options parsed for `gcp-cost-hygiene`. */
export interface GcpCostHygieneOptions {
  readonly project: string;
  readonly region: string;
  readonly service: string;
  readonly repository: string;
  readonly dryRun: boolean;
  readonly runner?: GcloudRunner;
}

/** Artifact Registry reconciliation outcome. */
export interface ArtifactRegistryHygieneResult {
  readonly status: HygieneStepStatus;
  readonly repository: string;
  readonly command: readonly string[];
  readonly detail: string;
}

/** Secret Manager version cleanup outcome across the project. */
export interface SecretManagerHygieneResult {
  readonly status: HygieneStepStatus;
  readonly secretsInspected: number;
  readonly versionsDestroyed: number;
  readonly versionsPlanned: number;
  readonly perSecret: readonly DestroySupersededVersionsResult[];
  readonly detail: string;
}

/** Cloud Run `min-instances` reconciliation outcome. */
export interface CloudRunHygieneResult {
  readonly status: HygieneStepStatus;
  readonly service: string;
  readonly currentMinInstances: string;
  readonly command: readonly string[];
  readonly detail: string;
}

/** Full cost-hygiene execution summary. */
export interface GcpCostHygieneReport {
  readonly project: string;
  readonly region: string;
  readonly dryRun: boolean;
  readonly artifactRegistry: ArtifactRegistryHygieneResult;
  readonly secretManager: SecretManagerHygieneResult;
  readonly cloudRun: CloudRunHygieneResult;
  readonly hasBillingBlocked: boolean;
  readonly hasFailures: boolean;
}

function defaultRunner(file: string, args: readonly string[]): string {
  return execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object') {
    const details = error as { stderr?: Buffer | string; message?: string };
    const stderr = details.stderr?.toString().trim();
    if (stderr) return stderr;
    if (details.message) return details.message;
  }
  return String(error);
}

function summarizeError(error: unknown, fallback: string): string {
  const lines = errorMessage(error)
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const explicitError = lines.find((line) => line.startsWith('ERROR:'));
  return explicitError ?? lines[0] ?? fallback;
}

/**
 * Return `true` when `error` indicates GCP rejected the API call because billing is disabled.
 *
 * @param error - Caught error from `gcloud`.
 * @returns Whether the failure is caused by `BILLING_DISABLED`.
 */
export function isBillingDisabledError(error: unknown): boolean {
  const lower = errorMessage(error).toLowerCase();
  return lower.includes('billing_disabled') || lower.includes('requires billing to be enabled');
}

function readFlagValue(argv: readonly string[], index: number, flag: string): string {
  const eqPrefix = `${flag}=`;
  const current = argv[index] ?? '';
  if (current.startsWith(eqPrefix)) return current.slice(eqPrefix.length);
  const next = argv[index + 1];
  if (!next || next.startsWith('-')) {
    throw new Error(`Missing value for ${flag}`);
  }
  return next;
}

function nonEmptyString(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

interface MutableCliOptions {
  project: string;
  region: string;
  service: string;
  repository: string;
  dryRun: boolean;
}

type StringOptionKey = 'project' | 'region' | 'service' | 'repository';

const STRING_FLAGS: Readonly<Record<string, StringOptionKey>> = {
  '--project': 'project',
  '--region': 'region',
  '--service': 'service',
  '--repository': 'repository',
};

function applyCliToken(argv: readonly string[], index: number, state: MutableCliOptions): number {
  const arg = argv[index] ?? '';
  if (arg === '--') return index;
  if (arg === '--dry-run') {
    state.dryRun = true;
    return index;
  }
  const eqIndex = arg.indexOf('=');
  const flag = eqIndex === -1 ? arg : arg.slice(0, eqIndex);
  const key = STRING_FLAGS[flag];
  if (!key) throw new Error(`Unknown option: ${arg}`);
  state[key] = readFlagValue(argv, index, flag);
  return eqIndex === -1 ? index + 1 : index;
}

/**
 * Parse CLI arguments for `scripts/gcp-cost-hygiene.ts`.
 *
 * @param argv - Argument slice (`process.argv.slice(2)`).
 * @param env - Optional environment variables map.
 * @returns Resolved hygiene options.
 */
export function parseGcpCostHygieneArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): GcpCostHygieneOptions {
  const state: MutableCliOptions = {
    project: nonEmptyString(env['GCP_PROJECT_ID'], DEFAULT_PROJECT),
    region: nonEmptyString(env['GCP_REGION'], DEFAULT_REGION),
    service: DEFAULT_SERVICE,
    repository: AR_REPO,
    dryRun: env['DRY_RUN'] === '1',
  };

  for (let i = 0; i < argv.length; i += 1) {
    i = applyCliToken(argv, i, state);
  }

  return { ...state };
}

function reconcileArtifactRegistry(
  options: GcpCostHygieneOptions,
  runner: GcloudRunner,
): ArtifactRegistryHygieneResult {
  try {
    const result = applyArtifactRegistryCleanupPolicy(
      { project: options.project, region: options.region, repository: options.repository },
      { dryRun: options.dryRun, runner },
    );
    if (options.dryRun) {
      return {
        status: 'dry_run',
        repository: options.repository,
        command: result.command,
        detail: `would apply cleanup policy (keep ${String(ARTIFACT_REGISTRY_KEEP_COUNT)}, delete >${String(ARTIFACT_REGISTRY_RETENTION_DAYS)}d)`,
      };
    }
    return {
      status: 'applied',
      repository: options.repository,
      command: result.command,
      detail: `cleanup policy applied (keep ${String(ARTIFACT_REGISTRY_KEEP_COUNT)}, delete >${String(ARTIFACT_REGISTRY_RETENTION_DAYS)}d)`,
    };
  } catch (error: unknown) {
    const blocked = isBillingDisabledError(error);
    return {
      status: blocked ? 'blocked_billing_disabled' : 'failed',
      repository: options.repository,
      command: [],
      detail: summarizeError(error, 'Artifact Registry update failed'),
    };
  }
}

function reconcileSecrets(
  options: GcpCostHygieneOptions,
  runner: GcloudRunner,
): SecretManagerHygieneResult {
  try {
    const rawNames = runner('gcloud', [
      'secrets',
      'list',
      `--project=${options.project}`,
      '--format=value(name)',
    ]);
    const secretNames = rawNames
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    const perSecret: DestroySupersededVersionsResult[] = [];
    for (const secretName of secretNames) {
      perSecret.push(
        destroySupersededSecretVersions({
          project: options.project,
          secretName,
          dryRun: options.dryRun,
          runner,
        }),
      );
    }

    const versionsPlanned = perSecret.reduce(
      (sum, entry) => sum + entry.plannedDestroyVersions.length,
      0,
    );
    const versionsDestroyed = perSecret.reduce(
      (sum, entry) => sum + entry.destroyedVersions.length,
      0,
    );

    if (options.dryRun) {
      return {
        status: 'dry_run',
        secretsInspected: secretNames.length,
        versionsDestroyed: 0,
        versionsPlanned,
        perSecret,
        detail: `inspected ${String(secretNames.length)} secret(s); ${String(versionsPlanned)} superseded enabled version(s) would be destroyed`,
      };
    }
    if (versionsDestroyed === 0) {
      return {
        status: 'already_clean',
        secretsInspected: secretNames.length,
        versionsDestroyed: 0,
        versionsPlanned: 0,
        perSecret,
        detail: `inspected ${String(secretNames.length)} secret(s); no superseded enabled versions found`,
      };
    }
    return {
      status: 'applied',
      secretsInspected: secretNames.length,
      versionsDestroyed,
      versionsPlanned,
      perSecret,
      detail: `inspected ${String(secretNames.length)} secret(s); destroyed ${String(versionsDestroyed)} superseded enabled version(s)`,
    };
  } catch (error: unknown) {
    const blocked = isBillingDisabledError(error);
    return {
      status: blocked ? 'blocked_billing_disabled' : 'failed',
      secretsInspected: 0,
      versionsDestroyed: 0,
      versionsPlanned: 0,
      perSecret: [],
      detail: summarizeError(error, 'Secret Manager cleanup failed'),
    };
  }
}

interface CloudRunMetadata {
  readonly annotations?: Readonly<Record<string, string>>;
}
interface CloudRunTemplate {
  readonly metadata?: CloudRunMetadata;
}
interface CloudRunSpec {
  readonly template?: CloudRunTemplate;
}
interface CloudRunDescribePayload {
  readonly spec?: CloudRunSpec;
}

function readMinScale(rawJson: string): string {
  if (!rawJson.trim()) return '0';
  const parsed = JSON.parse(rawJson) as CloudRunDescribePayload;
  return parsed.spec?.template?.metadata?.annotations?.['autoscaling.knative.dev/minScale'] ?? '0';
}

function reconcileCloudRun(
  options: GcpCostHygieneOptions,
  runner: GcloudRunner,
): CloudRunHygieneResult {
  const describeArgs = [
    'run',
    'services',
    'describe',
    options.service,
    `--region=${options.region}`,
    `--project=${options.project}`,
    '--format=json',
  ];
  const updateArgs = [
    'run',
    'services',
    'update',
    options.service,
    `--region=${options.region}`,
    `--project=${options.project}`,
    '--min-instances=0',
    '--quiet',
  ];

  let currentMinInstances = 'unknown';
  try {
    currentMinInstances = readMinScale(runner('gcloud', describeArgs));
  } catch (error: unknown) {
    const blocked = isBillingDisabledError(error);
    return {
      status: blocked ? 'blocked_billing_disabled' : 'failed',
      service: options.service,
      currentMinInstances,
      command: ['gcloud', ...updateArgs],
      detail: summarizeError(error, 'Cloud Run describe failed'),
    };
  }

  if (currentMinInstances === '0') {
    return {
      status: 'already_clean',
      service: options.service,
      currentMinInstances,
      command: ['gcloud', ...updateArgs],
      detail: `${options.service} is already at minScale=0`,
    };
  }

  if (options.dryRun) {
    return {
      status: 'dry_run',
      service: options.service,
      currentMinInstances,
      command: ['gcloud', ...updateArgs],
      detail: `would update ${options.service} from minScale=${currentMinInstances} to --min-instances=0`,
    };
  }

  try {
    runner('gcloud', updateArgs);
    return {
      status: 'applied',
      service: options.service,
      currentMinInstances,
      command: ['gcloud', ...updateArgs],
      detail: `updated ${options.service} from minScale=${currentMinInstances} to --min-instances=0`,
    };
  } catch (error: unknown) {
    const blocked = isBillingDisabledError(error);
    return {
      status: blocked ? 'blocked_billing_disabled' : 'failed',
      service: options.service,
      currentMinInstances,
      command: ['gcloud', ...updateArgs],
      detail: summarizeError(error, 'Cloud Run update failed'),
    };
  }
}

/**
 * Execute all GCP cost-hygiene checks and updates idempotently.
 *
 * @param options - Project, region, service, repository, dry-run flag, and optional runner.
 * @returns Structured per-service report.
 */
export function runGcpCostHygiene(options: GcpCostHygieneOptions): GcpCostHygieneReport {
  const runner = options.runner ?? defaultRunner;
  const artifactRegistry = reconcileArtifactRegistry(options, runner);
  const secretManager = reconcileSecrets(options, runner);
  const cloudRun = reconcileCloudRun(options, runner);

  const statuses = [artifactRegistry.status, secretManager.status, cloudRun.status];
  const hasBillingBlocked = statuses.includes('blocked_billing_disabled');
  const hasFailures = statuses.includes('failed');

  return {
    project: options.project,
    region: options.region,
    dryRun: options.dryRun,
    artifactRegistry,
    secretManager,
    cloudRun,
    hasBillingBlocked,
    hasFailures,
  };
}

/**
 * Format a human-readable summary of a {@link GcpCostHygieneReport}.
 *
 * @param report - Output from {@link runGcpCostHygiene}.
 * @returns Multiline summary ready for stdout.
 */
export function formatGcpCostHygieneSummary(report: GcpCostHygieneReport): string {
  const modeLabel = report.dryRun ? 'dry-run' : 'live';
  const lines = [
    `GCP cost hygiene (${report.project} / ${report.region}, mode=${modeLabel}):`,
    `  1. Artifact Registry (${report.artifactRegistry.repository}): [${report.artifactRegistry.status}] ${report.artifactRegistry.detail}`,
    `  2. Secret Manager: [${report.secretManager.status}] ${report.secretManager.detail}`,
    `  3. Cloud Run (${report.cloudRun.service}): [${report.cloudRun.status}] ${report.cloudRun.detail}`,
  ];

  if (report.hasBillingBlocked) {
    lines.push(
      '',
      `Blocked by BILLING_DISABLED on ${report.project}. Re-enable billing and run:`,
      `  pnpm gcp:cost-hygiene -- --project=${report.project} --region=${report.region}`,
    );
  }
  return lines.join('\n');
}

function main(): void {
  const options = parseGcpCostHygieneArgs(process.argv.slice(2));
  const report = runGcpCostHygiene(options);
  console.log(formatGcpCostHygieneSummary(report));

  if (report.hasFailures || (!report.dryRun && report.hasBillingBlocked)) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
