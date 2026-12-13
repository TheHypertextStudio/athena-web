/**
 * Idempotent Artifact Registry cleanup policy management.
 *
 * @remarks
 * Keeps the most recent tagged container images per package while expiring untagged digests and
 * older images after seven days so CI SHA tags and registry build caches do not grow unbounded.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { AR_REPO } from './contract';

/** Number of most recent versions retained per Artifact Registry package. */
export const ARTIFACT_REGISTRY_KEEP_COUNT = 5;

/** Age in days after which untagged digests and older tagged images are deleted. */
export const ARTIFACT_REGISTRY_RETENTION_DAYS = 7;

/** Cleanup policy action accepted by `gcloud artifacts repositories set-cleanup-policies`. */
export interface ArtifactRegistryCleanupAction {
  readonly type: 'KEEP' | 'DELETE';
}

/** Cleanup policy age/tag matcher accepted by `gcloud artifacts repositories set-cleanup-policies`. */
export interface ArtifactRegistryCleanupCondition {
  readonly tagState: 'TAGGED' | 'UNTAGGED' | 'ANY';
  readonly olderThan: string;
}

/** Cleanup policy retention matcher accepted by `gcloud artifacts repositories set-cleanup-policies`. */
export interface ArtifactRegistryMostRecentVersions {
  readonly keepCount: number;
}

/** One Artifact Registry cleanup policy rule written to `--policy=<file>`. */
export interface ArtifactRegistryCleanupPolicy {
  readonly name: string;
  readonly action: ArtifactRegistryCleanupAction;
  readonly condition?: ArtifactRegistryCleanupCondition;
  readonly mostRecentVersions?: ArtifactRegistryMostRecentVersions;
}

/** Coordinates for the target Artifact Registry repository. */
export interface ArtifactRegistryTarget {
  readonly project: string;
  readonly region: string;
  readonly repository?: string;
}

/** Command boundary used to invoke `gcloud` without shell interpolation. */
export type GcloudRunner = (file: string, args: readonly string[]) => string;

/** Options controlling {@link applyArtifactRegistryCleanupPolicy}. */
export interface ApplyCleanupPolicyOptions {
  readonly dryRun?: boolean;
  readonly bestEffort?: boolean;
  readonly keepCount?: number;
  readonly retentionDays?: number;
  readonly runner?: GcloudRunner;
  readonly onWarn?: (message: string) => void;
}

/** Structured outcome of enforcing the Artifact Registry cleanup policy. */
export interface ApplyCleanupPolicyResult {
  readonly applied: boolean;
  readonly skippedPermissionDenied: boolean;
  readonly command: readonly string[];
  readonly policies: readonly ArtifactRegistryCleanupPolicy[];
}

function defaultRunner(file: string, args: readonly string[]): string {
  return execFileSync(file, args, { encoding: 'utf8', stdio: 'pipe' }).trim();
}

function errorText(error: unknown): string {
  if (error && typeof error === 'object') {
    const details = error as { stderr?: Buffer | string; message?: string };
    const stderr = details.stderr?.toString().trim();
    if (stderr) return stderr;
    if (details.message) return details.message;
  }
  return String(error);
}

/**
 * Return `true` when `error` indicates a missing IAM/API prerequisite rather than billing or syntax.
 *
 * @param error - Error thrown by `gcloud`.
 * @returns Whether the failure is a permission or disabled-API prerequisite.
 */
export function isArtifactRegistryPrerequisiteError(error: unknown): boolean {
  const text = errorText(error).toLowerCase();
  if (text.includes('billing_disabled') || text.includes('requires billing to be enabled')) {
    return false;
  }
  return (
    text.includes('permission_denied') ||
    text.includes('permission denied') ||
    text.includes('artifactregistry.repositories.update') ||
    text.includes('service_disabled') ||
    text.includes('has not been used in project')
  );
}

/**
 * Build the Artifact Registry cleanup policies for Docket container images.
 *
 * @param keepCount - Most recent versions to retain per package.
 * @param retentionDays - Age threshold in days before deleting untagged or older images.
 * @returns Cleanup policy array formatted for `gcloud artifacts repositories set-cleanup-policies`.
 */
export function buildArtifactRegistryCleanupPolicies(
  keepCount = ARTIFACT_REGISTRY_KEEP_COUNT,
  retentionDays = ARTIFACT_REGISTRY_RETENTION_DAYS,
): readonly ArtifactRegistryCleanupPolicy[] {
  const olderThan = `${String(retentionDays)}d`;
  return [
    {
      name: 'keep-recent-tagged-versions',
      action: { type: 'KEEP' },
      mostRecentVersions: { keepCount },
    },
    {
      name: 'delete-untagged-digests',
      action: { type: 'DELETE' },
      condition: { tagState: 'UNTAGGED', olderThan },
    },
    {
      name: 'delete-old-tagged-images',
      action: { type: 'DELETE' },
      condition: { tagState: 'TAGGED', olderThan },
    },
  ];
}

/**
 * Build the `gcloud` argument vector that applies an Artifact Registry cleanup policy file.
 *
 * @param target - Repository project, region, and name.
 * @param policyFile - Path to the temporary policy JSON file.
 * @returns Argument vector for `gcloud`.
 */
export function artifactRegistryCleanupArgs(
  target: ArtifactRegistryTarget,
  policyFile: string,
): string[] {
  return [
    'artifacts',
    'repositories',
    'set-cleanup-policies',
    target.repository ?? AR_REPO,
    `--project=${target.project}`,
    `--location=${target.region}`,
    `--policy=${policyFile}`,
    '--no-dry-run',
    '--quiet',
  ];
}

/**
 * Idempotently enforce the Artifact Registry cleanup policy on an existing repository.
 *
 * @param target - Repository project, region, and name.
 * @param options - Execution, dry-run, and best-effort options.
 * @returns Whether the policy was applied or skipped on missing IAM prerequisites.
 */
export function applyArtifactRegistryCleanupPolicy(
  target: ArtifactRegistryTarget,
  options: ApplyCleanupPolicyOptions = {},
): ApplyCleanupPolicyResult {
  const policies = buildArtifactRegistryCleanupPolicies(options.keepCount, options.retentionDays);
  const repo = target.repository ?? AR_REPO;
  if (options.dryRun) {
    const args = artifactRegistryCleanupArgs(target, '<policy.json>');
    return {
      applied: false,
      skippedPermissionDenied: false,
      command: ['gcloud', ...args],
      policies,
    };
  }

  const tempDir = mkdtempSync(path.join(tmpdir(), 'docket-ar-policy-'));
  const policyFile = path.join(tempDir, 'cleanup-policy.json');
  const args = artifactRegistryCleanupArgs(target, policyFile);
  const runner = options.runner ?? defaultRunner;

  try {
    writeFileSync(policyFile, `${JSON.stringify(policies, null, 2)}\n`, 'utf8');
    runner('gcloud', args);
    return {
      applied: true,
      skippedPermissionDenied: false,
      command: ['gcloud', ...args],
      policies,
    };
  } catch (error: unknown) {
    if (options.bestEffort && isArtifactRegistryPrerequisiteError(error)) {
      const warn =
        options.onWarn ??
        ((msg: string): void => {
          console.warn(`  ⚠  ${msg}`);
        });
      warn(
        `Could not enforce Artifact Registry cleanup policy on ${repo} ` +
          '(grant artifactregistry.repositories.update or run `pnpm bootstrap`).',
      );
      return {
        applied: false,
        skippedPermissionDenied: true,
        command: ['gcloud', ...args],
        policies,
      };
    }
    throw error;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function main(): void {
  const project = process.env['GCP_PROJECT_ID']?.trim();
  if (!project) {
    console.error('GCP_PROJECT_ID is required.');
    process.exitCode = 1;
    return;
  }
  const rawRegion = process.env['GCP_REGION']?.trim();
  const region = rawRegion && rawRegion.length > 0 ? rawRegion : 'us-central1';
  const dryRun = process.argv.includes('--dry-run');
  const bestEffort = process.argv.includes('--best-effort');

  const result = applyArtifactRegistryCleanupPolicy(
    { project, region, repository: AR_REPO },
    { dryRun, bestEffort },
  );
  if (dryRun) {
    console.log(`[dry-run] ${result.command.join(' ')}`);
    return;
  }
  if (result.applied) {
    console.log(
      `Applied Artifact Registry cleanup policy to ${project}/${region}/${AR_REPO} ` +
        `(keep ${String(ARTIFACT_REGISTRY_KEEP_COUNT)} versions, delete older >${String(ARTIFACT_REGISTRY_RETENTION_DAYS)}d).`,
    );
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
