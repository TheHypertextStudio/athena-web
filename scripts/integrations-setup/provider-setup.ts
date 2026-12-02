/**
 * Per-environment integration orchestration across selected providers.
 *
 * @remarks
 * Coordinates one environment pass (`local`, `staging`, or `production`): resolves the target
 * environment via `auth-accounts` and `cloud`, walks operators through primary, optional, and
 * policy guides via `guided-steps`, delegates bundle import and Stripe reconciliation to
 * `provider-provisioning`, and persists confirmed values via `cloud`.
 */

import { resolve } from 'node:path';

import { multiselect, note, select, text } from '@clack/prompts';

import { parseEnvFile } from '../env-file';
import {
  PROVIDER_GROUPS,
  type Environment,
  type ProviderGroup,
  type ProviderId,
  type SetupUrls,
} from '../integration-providers';
import { chooseGcloudProject } from './auth-accounts';
import {
  ensureCloudSession,
  persistCollectedValues,
  pushApiSecretBindings,
  readCloudConfiguration,
  readGitHubVariable,
  readLocalConfiguration,
  type CloudConfigurationState,
  type CloudTarget,
} from './cloud';
import { runGuidedSteps, type GuidedResult } from './guided-steps';
import { ok, splitInstructionSteps, unwrap, warn } from './prompts-and-shell';
import {
  importCredentialBundleIfChosen,
  reconcileProvisioner,
  resolveSetupUrls,
  reviewCollectedValues,
  type ProviderRunContext,
} from './provider-provisioning';
import {
  classifyProviderStatus,
  optionalProviderVars,
  policyProviderVars,
  providerFieldNote,
  providerStatusSummary,
  requiredProviderVars,
  setupProviderVars,
  type ProviderConfigurationStatus,
  type ProviderSetupAction,
} from './provider-status';

/** Input options for {@link setupEnvironment}. */
export interface SetupEnvironmentOptions {
  readonly env: Environment;
  readonly repo: string;
  readonly defaultProject: string;
  readonly rootDir: string;
  readonly providerIds?: readonly ProviderId[] | undefined;
}

interface EnvironmentTarget {
  readonly cloud?: CloudTarget | undefined;
  readonly urls: SetupUrls;
  readonly state: CloudConfigurationState;
}

interface OptionalSelection {
  readonly includeOptional: boolean;
  readonly replaceOptional: boolean;
}

interface ProviderCollectionInput {
  readonly ctx: ProviderRunContext;
  readonly action: ProviderSetupAction;
  readonly optional: OptionalSelection;
  readonly editPolicy: boolean;
  readonly collected: Record<string, string>;
  readonly generatedValues: Readonly<Record<string, string>>;
}

async function resolveEnvironmentTarget(
  opts: SetupEnvironmentOptions,
  chosenGroups: readonly ProviderGroup[],
): Promise<EnvironmentTarget | undefined> {
  const envLocal = opts.env === 'local' ? parseEnvFile(resolve(opts.rootDir, '.env.local')) : {};
  if (opts.env === 'local') {
    const urls = await resolveSetupUrls(opts.env, opts.repo, envLocal);
    return { urls, state: readLocalConfiguration(envLocal, opts.env, chosenGroups) };
  }
  const repoForCloud =
    opts.repo || unwrap(await text({ message: 'GitHub owner/repo', placeholder: 'owner/repo' }));
  // The repo's own `GCP_PROJECT_ID` is the source of truth for which project this environment
  // deploys into — prefer it over local `gcloud` config, which is unrelated machine state.
  const ghProjectDefault = repoForCloud
    ? readGitHubVariable(repoForCloud, opts.env, 'GCP_PROJECT_ID')
    : '';
  const project = await chooseGcloudProject(ghProjectDefault || opts.defaultProject, opts.env);
  if (!repoForCloud || !project) {
    warn(`Cannot configure ${opts.env} without both a GitHub repo and GCP project.`);
    return undefined;
  }
  const cloud: CloudTarget = { repo: repoForCloud, project };
  await ensureCloudSession(cloud);
  const urls = await resolveSetupUrls(opts.env, repoForCloud, envLocal, project);
  // Read every provider so selecting one provider cannot retire usable mounts for another.
  return { cloud, urls, state: readCloudConfiguration(opts.env, cloud) };
}

async function choosePrimaryAction(
  group: ProviderGroup,
  primaryStatus: ProviderConfigurationStatus,
  optionalOnly: boolean,
): Promise<ProviderSetupAction> {
  const message =
    primaryStatus === 'configured'
      ? optionalOnly
        ? `${group.label} is configured. What should happen?`
        : `${group.label} is configured. What should happen to its primary sign-in capability?`
      : `${group.label} is ${primaryStatus}. What should happen next?`;
  const primaryChoice =
    primaryStatus === 'configured'
      ? [
          {
            value: 'keep' as const,
            label: group.provisioner ? 'Reconcile using existing credentials' : 'Keep existing',
          },
          {
            value: 'replace' as const,
            label: optionalOnly ? 'Replace configured values' : 'Replace primary credentials',
          },
        ]
      : [
          { value: 'configure' as const, label: 'Set up or repair missing fields' },
          { value: 'keep' as const, label: 'Leave it incomplete for now' },
        ];
  return unwrap(
    await select<ProviderSetupAction>({
      message,
      initialValue: primaryStatus === 'configured' ? 'keep' : 'configure',
      options: [
        ...primaryChoice,
        { value: 'skip' as const, label: 'Skip this provider' },
        { value: 'exit' as const, label: 'Exit integration setup' },
      ],
    }),
  );
}

async function chooseOptionalSelection(
  ctx: ProviderRunContext,
  optionalOnly: boolean,
  action: ProviderSetupAction,
): Promise<OptionalSelection> {
  const configurePrimary = action === 'configure' || action === 'replace';
  const replacePrimary = action === 'replace';
  const optionalVars = optionalProviderVars(ctx.group, ctx.env);
  if (optionalVars.length === 0 || optionalOnly) {
    return {
      includeOptional: optionalOnly && configurePrimary,
      replaceOptional: optionalOnly && replacePrimary,
    };
  }
  const optionalReady = optionalVars.every((name) => ctx.state.fieldStatuses.get(name) === 'ready');
  const optionalAction = unwrap(
    await select<'keep' | 'configure' | 'replace'>({
      message: optionalReady
        ? `Optional ${ctx.group.optionalLabel ?? 'connector settings'} are ready. What should happen?`
        : `Set up the optional ${ctx.group.optionalLabel ?? 'connector settings'} now?`,
      initialValue: 'keep',
      options: [
        { value: 'keep', label: 'Leave optional settings as they are' },
        { value: 'configure', label: 'Set up or repair optional settings' },
        ...(optionalReady
          ? [{ value: 'replace' as const, label: 'Replace optional settings' }]
          : []),
      ],
    }),
  );
  return {
    includeOptional: optionalAction !== 'keep',
    replaceOptional: optionalAction === 'replace',
  };
}

async function choosePolicyEdit(ctx: ProviderRunContext): Promise<boolean> {
  const policyVars = policyProviderVars(ctx.group, ctx.env);
  if (policyVars.length === 0) return false;
  const policyReady = policyVars.every((name) => ctx.state.fieldStatuses.get(name) === 'ready');
  const policyAction = unwrap(
    await select<'keep' | 'edit'>({
      message: policyReady
        ? `${ctx.group.label} Docket access policy is configured. Keep or edit it?`
        : `${ctx.group.label} Docket access policy is incomplete. Configure it now?`,
      initialValue: policyReady ? 'keep' : 'edit',
      options: [
        { value: 'keep', label: 'Keep current policy' },
        { value: 'edit', label: 'Configure or edit policy' },
      ],
    }),
  );
  return policyAction === 'edit';
}

async function runPrimaryGuide(input: ProviderCollectionInput): Promise<GuidedResult> {
  const { ctx, action, collected, generatedValues } = input;
  const { group, env, urls, state, cloud } = ctx;
  const replacePrimary = action === 'replace';
  const setupUrl = group.launchUrl?.(env, urls) ?? group.consoleUrl;
  const steps = group.steps
    ? group.steps(env, urls)
    : group.instructions
      ? splitInstructionSteps(group.instructions(env, urls))
      : undefined;
  if (!steps) return 'complete';
  return runGuidedSteps({
    group,
    steps,
    env,
    currentValues: state.variableValues,
    fieldStatuses: state.fieldStatuses,
    replaceAll: replacePrimary,
    collected,
    generatedValues,
    setupUrl,
    project: cloud?.project,
  });
}

async function runOptionalGuide(input: ProviderCollectionInput): Promise<GuidedResult> {
  const { ctx, optional, collected, generatedValues } = input;
  if (!optional.includeOptional || !ctx.group.optionalSteps) return 'complete';
  return runGuidedSteps({
    group: ctx.group,
    steps: ctx.group.optionalSteps(ctx.env, ctx.urls),
    env: ctx.env,
    currentValues: ctx.state.variableValues,
    fieldStatuses: ctx.state.fieldStatuses,
    replaceAll: optional.replaceOptional,
    collected,
    generatedValues,
    project: ctx.cloud?.project,
  });
}

async function collectRemainingProviderVars(input: ProviderCollectionInput): Promise<GuidedResult> {
  const { ctx, action, optional, editPolicy, collected, generatedValues } = input;
  const requiredVars = requiredProviderVars(ctx.group, ctx.env);
  const policyVars = policyProviderVars(ctx.group, ctx.env);
  const configurePrimary = action === 'configure' || action === 'replace';
  const replacePrimary = action === 'replace';

  const captureVars = setupProviderVars(ctx.group, ctx.env, optional.includeOptional).filter(
    (name) => {
      if (name in collected) return false;
      if (ctx.env === 'local' && name === 'GITHUB_APP_WEBHOOK_SECRET') return false;
      const status = ctx.state.fieldStatuses.get(name) ?? 'missing';
      if (requiredVars.includes(name)) {
        return configurePrimary && (status !== 'ready' || replacePrimary);
      }
      if (policyVars.includes(name)) return editPolicy;
      return optional.includeOptional && (status !== 'ready' || optional.replaceOptional);
    },
  );
  if (captureVars.length === 0) return 'complete';

  return runGuidedSteps({
    group: ctx.group,
    steps: captureVars.map((varName) => ({
      note: policyVars.includes(varName) ? providerFieldNote(ctx.group, varName) : [],
      var: varName,
    })),
    env: ctx.env,
    currentValues: ctx.state.variableValues,
    fieldStatuses: ctx.state.fieldStatuses,
    replaceAll: editPolicy,
    collected,
    generatedValues,
    project: ctx.cloud?.project,
  });
}

async function collectProviderInputs(input: ProviderCollectionInput): Promise<GuidedResult> {
  const { ctx, action, collected } = input;
  if (action === 'configure' || action === 'replace') {
    const primaryResult = await runPrimaryGuide(input);
    if (primaryResult !== 'complete') return primaryResult;
    await importCredentialBundleIfChosen(ctx, action === 'replace', collected);
  }
  const optResult = await runOptionalGuide(input);
  if (optResult !== 'complete') return optResult;
  return collectRemainingProviderVars(input);
}

async function configureProviderGroup(ctx: ProviderRunContext): Promise<'continue' | 'exit'> {
  const { group, env, state } = ctx;
  const primaryStatus = classifyProviderStatus(group, state.configuredVars, env);
  const primaryVars = requiredProviderVars(group, env);
  const optionalOnly = primaryVars.length === 0 && optionalProviderVars(group, env).length > 0;
  const action = await choosePrimaryAction(group, primaryStatus, optionalOnly);
  if (action === 'exit') return 'exit';
  if (action === 'skip') {
    warn(`${group.label}: skipped; no values were changed`);
    return 'continue';
  }

  const optional = await chooseOptionalSelection(ctx, optionalOnly, action);
  const editPolicy = await choosePolicyEdit(ctx);
  const collected: Record<string, string> = {};
  const generatedValues = optional.includeOptional ? (group.generate?.(env) ?? {}) : {};

  const outcome = await collectProviderInputs({
    ctx,
    action,
    optional,
    editPolicy,
    collected,
    generatedValues,
  });
  if (outcome === 'exit') return 'exit';
  if (outcome === 'skip') {
    warn(`${group.label}: skipped; no values were written`);
    return 'continue';
  }

  await reconcileProvisioner(ctx, action, collected);
  if (Object.keys(collected).length === 0) {
    ok(`${group.label}: no values changed`);
    return 'continue';
  }
  if (!(await reviewCollectedValues(group, collected))) {
    warn(`${group.label}: changes discarded at review`);
    return 'continue';
  }

  persistCollectedValues({
    env,
    rootDir: ctx.rootDir,
    group,
    collected,
    state,
    cloud: ctx.cloud,
  });
  const finalStatus = classifyProviderStatus(group, state.configuredVars, env);
  if (finalStatus === 'configured') ok(`${group.label}: configured and ready for deployment`);
  else warn(`${group.label}: ${finalStatus}; rerun setup to provide the remaining values`);
  return 'continue';
}

/**
 * Configure selected providers for a single environment (`local`, `staging`, or `production`).
 *
 * @param opts - Target environment, repo slug, default project, root path, and optional provider filter.
 */
export async function setupEnvironment(opts: SetupEnvironmentOptions): Promise<void> {
  note(
    opts.env === 'local'
      ? 'These are local dev values. They are written to your .env.local on this machine only.'
      : `These are ${opts.env} values. They are pushed straight to GCP Secret Manager / GitHub and\n` +
          'are not written to any local file.',
    `Environment: ${opts.env}`,
  );

  // Choose the work first so focused runs do not start with unrelated URL or cloud prompts.
  const chosenIds =
    opts.providerIds ??
    unwrap(
      await multiselect<ProviderId>({
        message: 'What do you want to set up in this environment?',
        required: true,
        options: PROVIDER_GROUPS.map((group) => ({
          value: group.id,
          label: group.label,
          ...(group.optional ? { hint: 'optional' } : {}),
        })),
      }),
    );
  const chosenGroups = PROVIDER_GROUPS.filter((group) => chosenIds.includes(group.id));
  if (chosenGroups.length === 0) {
    warn(`No providers selected for ${opts.env}.`);
    return;
  }

  const target = await resolveEnvironmentTarget(opts, chosenGroups);
  if (!target) return;

  note(
    providerStatusSummary(chosenGroups, opts.env, target.state.configuredVars),
    'Selected integration status (credential values are never displayed)',
  );

  for (const group of chosenGroups) {
    const outcome = await configureProviderGroup({
      env: opts.env,
      rootDir: opts.rootDir,
      group,
      urls: target.urls,
      state: target.state,
      cloud: target.cloud,
    });
    if (outcome === 'exit') return;
  }

  if (target.cloud) {
    pushApiSecretBindings(opts.env, target.cloud, target.state.usableSecretNames);
  }
  note(
    providerStatusSummary(chosenGroups, opts.env, target.state.configuredVars),
    `${opts.env} integration readiness`,
  );
}
