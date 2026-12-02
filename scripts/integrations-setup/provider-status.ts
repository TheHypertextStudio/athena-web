/**
 * Provider variable partitioning, readiness classification, and Cloud Run secret bindings.
 *
 * @remarks
 * Leaf domain-logic module imported by `cloud`, `guided-steps`, and `provider-setup`. Computes
 * GCP Secret Manager names, categorizes required/policy/optional variables per environment, and
 * derives metadata-only readiness status without retaining or exposing credential values.
 */

import { isRealValue } from '../../packages/env/src';
import { findVar } from '../../packages/env/src/registry';
import {
  PROVIDER_GROUPS,
  providerVars,
  type Environment,
  type ProviderGroup,
} from '../integration-providers';

/** Metadata-only readiness state shown in the provider picker and final handoff. */
export type ProviderConfigurationStatus = 'missing' | 'partial' | 'configured';

/** Value state used to repair placeholders without displaying credential contents. */
export type CredentialStatus = 'missing' | 'placeholder' | 'ready' | 'inaccessible';

/** Operator action for one provider in the guided setup flow. */
export type ProviderSetupAction = 'keep' | 'configure' | 'replace' | 'skip' | 'exit';

const LEGACY_SECRET_NAMES: Readonly<Partial<Record<string, string>>> = {
  GITHUB_APP_CLIENT_ID: 'docket-github-client-id',
  GITHUB_APP_CLIENT_SECRET: 'docket-github-client-secret',
};

/**
 * GCP Secret Manager name for a var in a given environment.
 *
 * @remarks
 * Production keeps the existing unqualified `docket-…` names so `deploy.yml` stays unchanged;
 * staging is prefixed with `docket-staging-…`.
 *
 * @param env - Target environment.
 * @param varName - Environment variable name from `VAR_REGISTRY`.
 * @returns Secret Manager secret id.
 */
export function secretName(env: Environment, varName: string): string {
  const kebab = varName.toLowerCase().replace(/_/g, '-');
  return env === 'production' ? `docket-${kebab}` : `docket-${env}-${kebab}`;
}

/**
 * Return the legacy production Secret Manager name for `varName`, if one exists.
 *
 * @param env - Target environment.
 * @param varName - Environment variable name.
 * @returns Legacy secret name in production, or `undefined`.
 */
export function legacySecretName(env: Environment, varName: string): string | undefined {
  return env === 'production' ? LEGACY_SECRET_NAMES[varName] : undefined;
}

/**
 * Classify a credential value without retaining or displaying its contents.
 *
 * @param value - Raw value from `.env.local`, GitHub variables, or Secret Manager.
 * @returns `'missing'`, `'placeholder'`, or `'ready'`.
 */
export function classifyCredentialValue(value: string | undefined): CredentialStatus {
  if (!value || value.trim().length === 0) return 'missing';
  return isRealValue(value) ? 'ready' : 'placeholder';
}

/**
 * Return the required (non-policy, non-optional) variable names for `group` in `env`.
 *
 * @param group - Provider group definition.
 * @param env - Target environment.
 * @returns Ordered list of required variable names.
 */
export function requiredProviderVars(group: ProviderGroup, env: Environment): readonly string[] {
  const vars = providerVars(group, env);
  if (group.requiredVars) return group.requiredVars.filter((name) => vars.includes(name));
  const policy = new Set(group.policyVars ?? []);
  const optional = new Set(group.optionalVars ?? []);
  return vars.filter((name) => !policy.has(name) && !optional.has(name));
}

/**
 * Return the Docket policy variable names for `group` in `env`.
 *
 * @param group - Provider group definition.
 * @param env - Target environment.
 * @returns Policy variable names configured for `env`.
 */
export function policyProviderVars(group: ProviderGroup, env: Environment): readonly string[] {
  const vars = new Set(providerVars(group, env));
  return (group.policyVars ?? []).filter((name) => vars.has(name));
}

/**
 * Return the optional connector variable names for `group` in `env`.
 *
 * @param group - Provider group definition.
 * @param env - Target environment.
 * @returns Optional variable names configured for `env`.
 */
export function optionalProviderVars(group: ProviderGroup, env: Environment): readonly string[] {
  const vars = new Set(providerVars(group, env));
  return (group.optionalVars ?? []).filter((name) => vars.has(name));
}

/**
 * Return the ordered, de-duplicated promptable variables for `group` in `env`.
 *
 * @param group - Provider group definition.
 * @param env - Target environment.
 * @param includeOptional - Whether to include optional connector variables.
 * @returns Variable names excluding provisioner-managed outputs.
 */
export function setupProviderVars(
  group: ProviderGroup,
  env: Environment,
  includeOptional: boolean,
): readonly string[] {
  const managed = new Set(group.managedVars ?? []);
  return [
    ...requiredProviderVars(group, env),
    ...policyProviderVars(group, env),
    ...(includeOptional ? optionalProviderVars(group, env) : []),
  ].filter((name, index, all) => !managed.has(name) && all.indexOf(name) === index);
}

function classifyCapability(
  capability: readonly string[],
  configuredVars: ReadonlySet<string>,
): ProviderConfigurationStatus {
  const ready = capability.filter((name) => configuredVars.has(name)).length;
  if (ready === 0) return 'missing';
  return ready === capability.length ? 'configured' : 'partial';
}

function classifyOptionalOnlyStatus(
  group: ProviderGroup,
  configuredVars: ReadonlySet<string>,
  env: Environment,
): ProviderConfigurationStatus {
  const optional = optionalProviderVars(group, env);
  const configuredCount = optional.filter((name) => configuredVars.has(name)).length;
  if (configuredCount === 0) return 'missing';
  const optionalSet = new Set(optional);
  const capabilities =
    group.optionalCapabilities
      ?.filter(
        (capability) => capability.length > 0 && capability.every((name) => optionalSet.has(name)),
      )
      .map((capability) => [...capability]) ?? optional.map((name) => [name]);
  const capabilityStates = capabilities.map((capability) =>
    classifyCapability(capability, configuredVars),
  );
  if (capabilityStates.includes('partial')) return 'partial';
  return capabilityStates.includes('configured') ? 'configured' : 'partial';
}

/**
 * Classify primary capability readiness, or coherent optional-only capabilities.
 *
 * @param group - Provider group definition.
 * @param configuredVars - Set of variable names currently classified as `'ready'`.
 * @param env - Target environment (defaults to `'production'`).
 * @returns `'missing'`, `'partial'`, or `'configured'`.
 */
export function classifyProviderStatus(
  group: ProviderGroup,
  configuredVars: ReadonlySet<string>,
  env: Environment = 'production',
): ProviderConfigurationStatus {
  const vars = requiredProviderVars(group, env);
  if (vars.length === 0) {
    return classifyOptionalOnlyStatus(group, configuredVars, env);
  }
  const configuredCount = vars.filter((name) => configuredVars.has(name)).length;
  if (configuredCount === 0) return 'missing';
  return vars.every((name) => configuredVars.has(name)) ? 'configured' : 'partial';
}

/**
 * Determine whether a provider action must reconcile its managed external resources.
 *
 * @param group - Provider group definition.
 * @param action - Operator-chosen action for the provider.
 * @returns `true` when the group defines a provisioner and the action is neither `skip` nor `exit`.
 */
export function shouldRunProviderProvisioner(
  group: ProviderGroup,
  action: ProviderSetupAction,
): boolean {
  return group.provisioner !== undefined && action !== 'skip' && action !== 'exit';
}

function resolveSecretBinding(
  env: Environment,
  varName: string,
  configuredSecrets: ReadonlySet<string>,
): string | undefined {
  const secret = secretName(env, varName);
  if (configuredSecrets.has(secret)) return `${varName}=${secret}:latest`;
  const legacy = legacySecretName(env, varName);
  if (legacy && configuredSecrets.has(legacy)) return `${varName}=${legacy}:latest`;
  return undefined;
}

/**
 * Build canonical Cloud Run secret bindings for configured server-side provider variables.
 *
 * @param env - Target environment.
 * @param configuredSecrets - Secret Manager secret ids known to exist with usable values.
 * @returns Lines of the form `ENV_VAR=secret-id:latest`.
 */
export function buildApiSecretBindings(
  env: Environment,
  configuredSecrets: ReadonlySet<string>,
): string[] {
  const bindings = [
    'DATABASE_URL=docket-database-url:latest',
    'BETTER_AUTH_SECRET=docket-auth-secret:latest',
    'CRON_SECRET=docket-cron-secret:latest',
  ];
  for (const group of PROVIDER_GROUPS) {
    for (const varName of providerVars(group, env)) {
      if (group.cloudVariables?.includes(varName)) continue;
      const spec = findVar(varName);
      if (!spec || spec.scope === 'client') continue;
      const binding = resolveSecretBinding(env, varName, configuredSecrets);
      if (binding) bindings.push(binding);
    }
  }
  return bindings;
}

/**
 * Build the short explanatory note shown before prompting for a provider variable.
 *
 * @param group - Provider group definition.
 * @param varName - Environment variable name.
 * @returns Lines of guidance for the operator.
 */
export function providerFieldNote(group: ProviderGroup, varName: string): readonly string[] {
  if (varName === 'GOOGLE_OAUTH_PUBLIC') {
    return [
      'Docket access policy — GOOGLE_OAUTH_PUBLIC.',
      'Enter false while the Google consent screen is in Testing or Google verification is pending.',
      'Change it to true only after Google public OAuth verification is approved.',
    ];
  }
  if (varName === 'GOOGLE_OAUTH_TEST_EMAILS') {
    return [
      'Docket access policy — GOOGLE_OAUTH_TEST_EMAILS.',
      'Enter the comma-separated Google account emails allowed to sign in while the consent screen',
      'is in Testing. This is a Docket allowlist, not a Google Console credential.',
    ];
  }
  const spec = findVar(varName);
  return [
    `Provider credential — ${varName}.`,
    `Enter it from ${group.label}${spec?.where ? ` (${spec.where})` : ''}.`,
  ];
}

/**
 * Render a metadata-only readiness summary across `groups` for display in a clack `note()`.
 *
 * @param groups - Selected provider groups.
 * @param env - Target environment.
 * @param configuredVars - Set of variable names currently classified as `'ready'`.
 * @returns Newline-joined status summary without credential values.
 */
export function providerStatusSummary(
  groups: readonly ProviderGroup[],
  env: Environment,
  configuredVars: ReadonlySet<string>,
): string {
  return groups
    .map((group) => {
      const primary = classifyProviderStatus(group, configuredVars, env);
      const optional = optionalProviderVars(group, env);
      if (optional.length === 0) return `${group.label}: ${primary}`;
      const optionalReady = optional.filter((name) => configuredVars.has(name)).length;
      return `${group.label}: ${primary} · optional connector ${optionalReady}/${optional.length}`;
    })
    .join('\n');
}
