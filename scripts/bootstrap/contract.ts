/**
 * Shared Docket bootstrap constants, configuration shape, and pure domain helpers.
 *
 * @remarks
 * Centralizes the resource names, GCP APIs, IAM roles, and GitHub Actions variable lists
 * exported through `scripts/bootstrap.ts` so `pnpm doctor` and provisioning stay aligned.
 */

// Root scripts import workspace code by relative path (see scripts/seed-staff.ts) — the root
// package has no `@docket/db` dependency, so the bare specifier would not resolve here. The tier
// vocabulary is imported rather than restated so a typo here cannot produce a group mapping the
// API silently refuses to act on.
import type { StaffRole } from '../../packages/db/src/index';

/** Deployment service account name used by GitHub Actions CI. */
export const SA_NAME = 'docket-deploy';

/**
 * Runtime identity the `docket-api` Cloud Run service runs as.
 *
 * @remarks
 * Distinct from the deploy account above, and created even when operator SSO is off. Cloud Run
 * otherwise falls back to the project's default compute service account, which is broadly
 * privileged and is a shared identity — neither property is one you want on the service that
 * reads your Workspace directory. A dedicated, unprivileged account is also the only thing you
 * can name when granting the *Groups Reader* admin role in the Workspace admin console.
 */
export const API_RUNTIME_SA_NAME = 'docket-api';

/** One Google Workspace security group paired with the Docket operator tier it grants. */
export interface OperatorGroupSpec {
  readonly localPart: string;
  readonly role: StaffRole;
}

/**
 * The Workspace groups that grant operator access, and the tier each one carries.
 *
 * @remarks
 * Deterministic names so provisioning and the `ADMIN_GOOGLE_GROUP_ROLES` mapping cannot disagree.
 * They are created as SECURITY groups because that is the type an org-level
 * `roles/cloudidentity.groupsReader` binding can read — the same lookup against a discussion
 * forum answers `PERMISSION_DENIED`.
 */
export const OPERATOR_GROUPS: readonly OperatorGroupSpec[] = [
  { localPart: 'docket-support', role: 'support' },
  { localPart: 'docket-finance', role: 'finance' },
  { localPart: 'docket-admins', role: 'superadmin' },
];

/**
 * Quote a value for safe interpolation into a `sh -c` command string.
 *
 * @param value - Raw operator-supplied or computed argument value.
 * @returns Single-quoted shell argument with embedded single quotes escaped.
 * @remarks
 * Several commands here are built as strings and handed to a shell, and some of their pieces now
 * come from an operator's free-text answer. Single quotes disable every expansion the shell would
 * otherwise perform; an embedded quote is closed, escaped, and reopened.
 */
export function shellArg(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * Build the `ADMIN_GOOGLE_GROUP_ROLES` value for a Workspace domain.
 *
 * @param workspaceDomain - Bare Google Workspace domain name.
 * @returns Comma-separated `email:role` mapping parsed by the API.
 */
export function operatorGroupRoles(workspaceDomain: string): string {
  return OPERATOR_GROUPS.map((g) => `${g.localPart}@${workspaceDomain}:${g.role}`).join(',');
}

/**
 * Reduce an operator's answer to a bare domain, or '' when it is not one.
 *
 * @param answer - Raw domain, URL, or `@domain` input entered by an operator.
 * @returns Normalized bare domain, or `''` when the input cannot be a domain.
 * @remarks
 * The answer becomes the right-hand side of three group addresses and of a deployment variable
 * the API parses, so a pasted URL or a stray `@` has to be corrected here rather than surfacing
 * later as an opaque gcloud error and a mapping the sync quietly refuses to act on.
 */
export function normalizeWorkspaceDomain(answer: string): string {
  const bare = answer
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^@/, '')
    .replace(/\/.*$/, '')
    .replace(/\.$/, '');
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(bare) ? bare : '';
}

/**
 * Every Google Cloud API a Docket deployment depends on.
 *
 * @remarks
 * Exported so `pnpm doctor` reports a disabled API against the same list `pnpm bootstrap` enables.
 * A second copy would drift, and the failure it causes is remote from its cause: a disabled API
 * surfaces as a 403 from whichever feature happened to need it.
 */
export const REQUIRED_GCP_APIS: readonly string[] = [
  'run.googleapis.com',
  'artifactregistry.googleapis.com',
  'secretmanager.googleapis.com',
  'iam.googleapis.com',
  'iamcredentials.googleapis.com',
  'sts.googleapis.com', // required for WIF OIDC token exchange
  'cloudresourcemanager.googleapis.com',
  'cloudscheduler.googleapis.com', // drives the secret-guarded cron endpoints (pnpm scheduler:setup)
  'cloudidentity.googleapis.com', // reads Workspace group membership for operator SSO
  'aiplatform.googleapis.com', // runs Athena turns through Vertex with the API service account
  'storage.googleapis.com', // private API artifacts; Turbo artifacts use Cloudflare R2
];

/** Project roles the CI deploy account needs. */
export const DEPLOY_SA_ROLES: readonly string[] = [
  'roles/run.developer',
  'roles/artifactregistry.writer',
  'roles/secretmanager.secretAccessor',
  'roles/iam.serviceAccountUser',
  'roles/cloudscheduler.admin', // create/update the cron jobs from CI (pnpm scheduler:setup)
];

/** Org-level role the runtime account needs to resolve Workspace group membership. */
export const API_RUNTIME_ORG_ROLE = 'roles/cloudidentity.groupsReader';

/**
 * Repository-scoped GitHub Actions variables every deployment needs.
 *
 * @remarks
 * Names only. The values are `cfg`-derived and belong to `setupGithub`, but the names are shared
 * knowledge: `pnpm doctor` reports a missing one, and restating them there is how the two drift.
 */
export const REPO_VAR_NAMES: readonly string[] = [
  'GCP_PROJECT_ID',
  'GCP_REGION',
  'GCP_SERVICE_ACCOUNT',
  'GCP_API_RUNTIME_SERVICE_ACCOUNT',
  'GCP_WIF_PROVIDER',
  'GCP_TURBO_CACHE_WIF_PROVIDER',
  'GCP_TURBO_CACHE_SERVICE_ACCOUNT',
  'TURBO_API',
  'TURBO_TEAM',
  'NEON_PROJECT_ID',
];

/**
 * Production-environment variables every deployment needs.
 *
 * @remarks
 * The unconditional subset. Operator SSO adds `GOOGLE_WORKSPACE_DOMAIN` and
 * `ADMIN_GOOGLE_GROUP_ROLES` only when a Workspace domain was given, and `ADMIN_GOOGLE_SSO_ENABLED`
 * is a first-run default rather than an every-run assertion — so none of the three is something a
 * project is wrong to lack.
 */
export const PRODUCTION_VAR_NAMES: readonly string[] = [
  'PASSKEY_RP_ID',
  'API_URL',
  'WEB_URL',
  'ADMIN_URL',
  'BETTER_AUTH_ALLOWED_HOSTS',
  'GOOGLE_OAUTH_PUBLIC',
  'GCS_BLOB_BUCKET',
];

/** Artifact Registry repository name storing Docket container images. */
export const AR_REPO = 'docket';

/** Workload Identity Pool ID used by GitHub Actions OIDC federation. */
export const WIF_POOL = 'github';

/** Workload Identity Provider ID inside {@link WIF_POOL}. */
export const WIF_PROVIDER = 'github-actions';

/** Collected production configuration values used across GCP and GitHub provisioning. */
export interface BootstrapConfig {
  readonly project: string;
  readonly projectNumber: string;
  readonly region: string;
  /** GitHub `owner/repo` slug. */
  readonly repo: string;
  /** Registrable domain for passkeys (e.g. `example.com`). */
  readonly domain: string;
  readonly webUrl: string;
  readonly apiUrl: string;
  readonly adminUrl: string;
  readonly neonProjectId: string;
  /** Google Workspace domain backing operator SSO, or '' when the console stays passkey-only. */
  readonly workspaceDomain: string;
  /** `null` when already stored in GitHub; skip upload. */
  readonly neonApiKey: string | null;
  readonly databaseUrl: string;
  readonly databaseUrlUnpooled: string;
}
