/**
 * GCP Secret Manager version hygiene helpers.
 *
 * @remarks
 * Secret Manager bills $0.06/month per active version above the free tier. Every secret rotation
 * must destroy superseded enabled versions once the latest version is active so stale versions
 * stop accruing ongoing monthly charges.
 */

import { execFileSync } from 'node:child_process';

/** Command boundary used to invoke `gcloud` without shell interpolation. */
export type SecretVersionRunner = (file: string, args: readonly string[]) => string;

/** One Secret Manager version entry returned by `gcloud secrets versions list --format=json`. */
export interface SecretVersionEntry {
  readonly name: string;
  readonly state: string;
}

/** Options controlling {@link destroySupersededSecretVersions}. */
export interface DestroySupersededVersionsOptions {
  readonly project: string;
  readonly secretName: string;
  readonly keepVersion?: string;
  readonly dryRun?: boolean;
  readonly runner?: SecretVersionRunner;
}

/** Result of pruning superseded enabled versions on one Secret Manager secret. */
export interface DestroySupersededVersionsResult {
  readonly secretName: string;
  readonly keptVersion: string | null;
  readonly plannedDestroyVersions: readonly string[];
  readonly destroyedVersions: readonly string[];
}

function defaultRunner(file: string, args: readonly string[]): string {
  return execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/**
 * Extract the trailing numeric version identifier from a Secret Manager version name.
 *
 * @param versionName - Resource path (`projects/.../secrets/.../versions/3`) or bare version number.
 * @returns Numeric version string, or `null` when the string is not a numeric version.
 */
export function parseSecretVersionId(versionName: string): string | null {
  const trimmed = versionName.trim();
  if (/^\d+$/.test(trimmed)) return trimmed;
  const match = /\/versions\/(\d+)$/.exec(trimmed);
  return match?.[1] ?? null;
}

/**
 * Parse JSON output from `gcloud secrets versions list --format=json`.
 *
 * @param raw - Raw stdout returned by `gcloud`.
 * @returns Parsed version entries.
 */
export function parseSecretVersionList(raw: string): SecretVersionEntry[] {
  if (!raw.trim()) return [];
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) return [];
  const entries: SecretVersionEntry[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record['name'] === 'string' && typeof record['state'] === 'string') {
      entries.push({ name: record['name'], state: record['state'] });
    }
  }
  return entries;
}

/**
 * Determine which enabled versions are superseded and safe to destroy.
 *
 * @param versions - Version entries for one secret.
 * @param explicitKeepVersion - Optional newly created version to keep; defaults to the highest enabled version.
 * @returns Kept version id and ordered ascending list of older enabled version ids to destroy.
 */
export function selectSupersededEnabledVersions(
  versions: readonly SecretVersionEntry[],
  explicitKeepVersion?: string,
): { readonly keptVersion: string | null; readonly supersededVersions: readonly string[] } {
  const enabledIds = versions
    .filter((entry) => entry.state.toUpperCase() === 'ENABLED')
    .map((entry) => parseSecretVersionId(entry.name))
    .filter((id): id is string => id !== null)
    .sort((a, b) => Number(b) - Number(a));

  if (enabledIds.length === 0) {
    return { keptVersion: null, supersededVersions: [] };
  }

  const kept =
    explicitKeepVersion && enabledIds.includes(explicitKeepVersion)
      ? explicitKeepVersion
      : (enabledIds[0] ?? null);

  if (!kept) {
    return { keptVersion: null, supersededVersions: [] };
  }

  const superseded = enabledIds.filter((id) => id !== kept).sort((a, b) => Number(a) - Number(b));

  return { keptVersion: kept, supersededVersions: superseded };
}

/**
 * Build arguments for listing enabled versions on a Secret Manager secret.
 *
 * @param project - GCP project id.
 * @param secretName - Secret Manager secret id.
 * @returns Argument vector for `gcloud`.
 */
export function listEnabledSecretVersionsArgs(project: string, secretName: string): string[] {
  return [
    'secrets',
    'versions',
    'list',
    secretName,
    `--project=${project}`,
    '--filter=state=ENABLED',
    '--format=json',
  ];
}

/**
 * Build arguments for destroying one superseded Secret Manager version.
 *
 * @param project - GCP project id.
 * @param secretName - Secret Manager secret id.
 * @param versionId - Numeric version id to destroy.
 * @returns Argument vector for `gcloud`.
 */
export function destroySecretVersionArgs(
  project: string,
  secretName: string,
  versionId: string,
): string[] {
  return [
    'secrets',
    'versions',
    'destroy',
    versionId,
    `--secret=${secretName}`,
    `--project=${project}`,
    '--quiet',
  ];
}

/**
 * Destroy all enabled Secret Manager versions except the active kept version.
 *
 * @param options - Project, secret name, optional version to keep, and runner.
 * @returns Summary of kept and destroyed versions.
 */
export function destroySupersededSecretVersions(
  options: DestroySupersededVersionsOptions,
): DestroySupersededVersionsResult {
  const runner = options.runner ?? defaultRunner;
  const rawList = runner(
    'gcloud',
    listEnabledSecretVersionsArgs(options.project, options.secretName),
  );
  const versions = parseSecretVersionList(rawList);
  const { keptVersion, supersededVersions } = selectSupersededEnabledVersions(
    versions,
    options.keepVersion,
  );

  if (options.dryRun || supersededVersions.length === 0) {
    return {
      secretName: options.secretName,
      keptVersion,
      plannedDestroyVersions: supersededVersions,
      destroyedVersions: [],
    };
  }

  const destroyed: string[] = [];
  for (const versionId of supersededVersions) {
    runner('gcloud', destroySecretVersionArgs(options.project, options.secretName, versionId));
    destroyed.push(versionId);
  }

  return {
    secretName: options.secretName,
    keptVersion,
    plannedDestroyVersions: supersededVersions,
    destroyedVersions: destroyed,
  };
}
