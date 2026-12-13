/**
 * GCP foundation and Google Workspace operator-group provisioning for `pnpm bootstrap`.
 */

import { note } from '@clack/prompts';

import { exec, tryRun } from '../integrations-setup';

import { ok, section, step, warn } from './cli';
import {
  applyArtifactRegistryCleanupPolicy,
  ARTIFACT_REGISTRY_KEEP_COUNT,
  ARTIFACT_REGISTRY_RETENTION_DAYS,
  type GcloudRunner,
} from './artifact-registry';
import {
  API_RUNTIME_SA_NAME,
  AR_REPO,
  type BootstrapConfig,
  DEPLOY_SA_ROLES,
  OPERATOR_GROUPS,
  REQUIRED_GCP_APIS,
  SA_NAME,
  shellArg,
  WIF_POOL,
  WIF_PROVIDER,
} from './contract';
import { API_RUNTIME_SA_ROLES, grantProjectRoles } from './gcp-iam';
import { setupDocketStorage, type StorageBootstrapResult } from './gcp-storage';

/** Result of provisioning the GCP foundation and storage resources. */
export interface GcpProvisionResult {
  readonly saEmail: string;
  readonly apiRuntimeSaEmail: string;
  readonly wifProvider: string;
  readonly storage: StorageBootstrapResult;
}

/** Create a deployment service account only when it does not already exist. */
function ensureServiceAccount(project: string, name: string, displayName: string): void {
  const email = `${name}@${project}.iam.gserviceaccount.com`;
  const existing = tryRun(
    `gcloud iam service-accounts describe ${email} --project=${project} --format='value(email)'`,
  );
  if (existing) {
    ok(`service account exists: ${email}`);
    return;
  }
  exec(
    `gcloud iam service-accounts create ${name} --project=${project} --display-name="${displayName}"`,
  );
  ok(`created: ${email}`);
}

/**
 * Create the operator groups, idempotently.
 *
 * @remarks
 * Best-effort and never fatal: a Workspace the operator cannot administer, or a deployment with
 * no Workspace at all, must still finish bootstrapping a working product. Creating a group makes
 * the creator a member of it, so whoever runs this becomes an operator once the mapping is live —
 * which is the intended way to get the first one.
 */
function provisionOperatorGroups(cfg: BootstrapConfig, orgId: string): void {
  if (!cfg.workspaceDomain) {
    note('skipped — no Workspace domain given, so the console stays passkey-only.', 'Operator SSO');
    return;
  }

  section('Google Workspace — operator groups');
  // The Cloud Identity API refuses an ADC call that names no quota project, and the refusal is
  // reported as "There is no such a group" — indistinguishable from absence. Naming the project
  // up front is what keeps the existence check below meaningful.
  const identity = `CLOUDSDK_BILLING_QUOTA_PROJECT=${shellArg(cfg.project)} gcloud identity groups`;

  for (const group of OPERATOR_GROUPS) {
    const email = `${group.localPart}@${cfg.workspaceDomain}`;
    if (tryRun(`${identity} describe ${shellArg(email)} --format='value(name)'`)) {
      ok(`group exists: ${email}`);
      continue;
    }
    const created = tryRun(`${identity} create ${shellArg(email)} \
      --organization=${shellArg(orgId)} \
      --group-type=security \
      --display-name=${shellArg(`Docket operators — ${group.role}`)} \
      --description=${shellArg(`Grants Docket admin console ${group.role}-tier operator access.`)}`);
    if (created) {
      ok(`created: ${email}`);
    } else {
      warn(
        `could not create ${email}. Check that the active gcloud account administers ` +
          `${cfg.workspaceDomain}; otherwise create it by hand as a SECURITY group, or operator ` +
          'SSO will grant nothing for that tier.',
      );
    }
  }
}

function ensureOrgGroupsReader(cfg: BootstrapConfig, apiRuntimeSaEmail: string): void {
  // This org role only covers security groups. The grant is best-effort because the project can
  // lack an organization or the operator can lack org-level IAM rights.
  const orgId = tryRun(`gcloud projects describe ${cfg.project} --format='value(parent.id)'`);
  if (!orgId) {
    warn(
      'project has no parent organization — skipping roles/cloudidentity.groupsReader; ' +
        'operator SSO needs it to read Workspace groups.',
    );
    return;
  }
  // `tryRun` yields '' on failure and the updated policy on success, so emptiness IS the signal.
  const bound = tryRun(`gcloud organizations add-iam-policy-binding ${orgId} \
      --member="serviceAccount:${apiRuntimeSaEmail}" \
      --role="roles/cloudidentity.groupsReader" \
      --condition=None \
      --quiet`);
  if (bound) {
    ok(`roles/cloudidentity.groupsReader (${API_RUNTIME_SA_NAME}, org ${orgId})`);
  } else {
    warn(
      `could not grant roles/cloudidentity.groupsReader on organization ${orgId} — operator ` +
        'SSO will not resolve groups until someone with org-level IAM rights grants it.',
    );
  }
  // Group creation uses separate Workspace authority, so attempt it even when the IAM grant fails.
  provisionOperatorGroups(cfg, orgId);
}

/** Optional command boundaries injected into {@link ensureArtifactRegistry} by tests. */
export interface EnsureArtifactRegistryOptions {
  readonly tryRunFn?: (cmd: string) => string;
  readonly execFn?: (cmd: string) => void;
  readonly runner?: GcloudRunner;
}

/**
 * Ensure the Artifact Registry repository exists and enforce its cleanup policy on every run.
 *
 * @param cfg - Confirmed production configuration.
 * @param options - Optional command boundaries for unit tests.
 */
export function ensureArtifactRegistry(
  cfg: BootstrapConfig,
  options: EnsureArtifactRegistryOptions = {},
): void {
  const runTry = options.tryRunFn ?? tryRun;
  const runExec = options.execFn ?? exec;
  section('GCP — Artifact Registry');
  const arExists = runTry(`gcloud artifacts repositories describe ${AR_REPO} \
    --location=${cfg.region} --project=${cfg.project} --format='value(name)'`);
  if (arExists) {
    ok(`repository exists: ${AR_REPO}`);
  } else {
    runExec(`gcloud artifacts repositories create ${AR_REPO} \
      --repository-format=docker \
      --location=${cfg.region} \
      --project=${cfg.project} \
      --description="Docket container images"`);
    ok(`created: ${AR_REPO}`);
  }
  applyArtifactRegistryCleanupPolicy(
    { project: cfg.project, region: cfg.region, repository: AR_REPO },
    options.runner ? { runner: options.runner } : {},
  );
  ok(
    `cleanup policy applied: ${AR_REPO} (keep ${String(ARTIFACT_REGISTRY_KEEP_COUNT)} versions, delete older >${String(ARTIFACT_REGISTRY_RETENTION_DAYS)}d)`,
  );
}

function ensureWorkloadIdentity(cfg: BootstrapConfig, saEmail: string): string {
  section('GCP — Workload Identity Federation');

  const poolExists = tryRun(`gcloud iam workload-identity-pools describe ${WIF_POOL} \
    --location=global --project=${cfg.project} --format='value(name)'`);
  if (poolExists) {
    ok(`pool exists: ${WIF_POOL}`);
  } else {
    exec(`gcloud iam workload-identity-pools create ${WIF_POOL} \
      --location=global \
      --project=${cfg.project} \
      --display-name="GitHub Actions"`);
    ok(`created pool: ${WIF_POOL}`);
  }

  const providerExists =
    tryRun(`gcloud iam workload-identity-pools providers describe ${WIF_PROVIDER} \
    --workload-identity-pool=${WIF_POOL} \
    --location=global --project=${cfg.project} --format='value(name)'`);
  if (providerExists) {
    ok(`provider exists: ${WIF_PROVIDER}`);
  } else {
    exec(`gcloud iam workload-identity-pools providers create-oidc ${WIF_PROVIDER} \
      --workload-identity-pool=${WIF_POOL} \
      --location=global \
      --project=${cfg.project} \
      --issuer-uri="https://token.actions.githubusercontent.com" \
      --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
      --attribute-condition="assertion.repository=='${cfg.repo}'"`);
    ok(`created provider: ${WIF_PROVIDER}`);
  }

  // Bind SA to WIF pool (scoped to this repo only).
  const member = `principalSet://iam.googleapis.com/projects/${cfg.projectNumber}/locations/global/workloadIdentityPools/${WIF_POOL}/attribute.repository/${cfg.repo}`;
  exec(`gcloud iam service-accounts add-iam-policy-binding ${saEmail} \
    --project=${cfg.project} \
    --role="roles/iam.workloadIdentityUser" \
    --member="${member}" \
    --condition=None`);
  ok('SA bound to WIF pool (scoped to this repo)');

  return `projects/${cfg.projectNumber}/locations/global/workloadIdentityPools/${WIF_POOL}/providers/${WIF_PROVIDER}`;
}

/**
 * Provision GCP APIs, service accounts, WIF, base Secret Manager entries, and private storage.
 *
 * @param cfg - Confirmed production configuration.
 * @param provisionSecrets - Callback that creates base Secret Manager entries and binds runtime access.
 * @returns Provisioned GCP identities and storage outputs needed by GitHub setup.
 */
export function setupGcp(
  cfg: BootstrapConfig,
  provisionSecrets: (cfg: BootstrapConfig) => void,
): GcpProvisionResult {
  section('GCP — APIs');
  step(`enabling ${REQUIRED_GCP_APIS.length} APIs (may take ~30s)…`);
  exec(`gcloud services enable ${REQUIRED_GCP_APIS.join(' ')} --project=${cfg.project}`);
  ok('APIs enabled');

  section('GCP — Service Account');
  const saEmail = `${SA_NAME}@${cfg.project}.iam.gserviceaccount.com`;
  ensureServiceAccount(cfg.project, SA_NAME, 'Docket GitHub Deploy');

  const apiRuntimeSaEmail = `${API_RUNTIME_SA_NAME}@${cfg.project}.iam.gserviceaccount.com`;
  ensureServiceAccount(cfg.project, API_RUNTIME_SA_NAME, 'Docket API runtime');

  grantProjectRoles(cfg.project, saEmail, DEPLOY_SA_ROLES, exec, ok);
  grantProjectRoles(cfg.project, apiRuntimeSaEmail, API_RUNTIME_SA_ROLES, exec, ok);
  ensureOrgGroupsReader(cfg, apiRuntimeSaEmail);

  ensureArtifactRegistry(cfg);
  const wifProvider = ensureWorkloadIdentity(cfg, saEmail);

  section('GCP — Secret Manager');
  provisionSecrets(cfg);

  section('GCP — Private artifacts and Turbo cache client identity');
  const storage = setupDocketStorage({ ...cfg, apiRuntimeSaEmail, wifPool: WIF_POOL });
  ok('Private API storage, cache identity and client signing key configured');

  return { saEmail, apiRuntimeSaEmail, wifProvider, storage };
}
