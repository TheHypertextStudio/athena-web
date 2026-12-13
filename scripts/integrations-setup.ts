/**
 * `pnpm integrations` — thin CLI entrypoint and barrel for third-party integration setup.
 *
 * @remarks
 * Re-exports the modularized integration-setup surface under `scripts/integrations-setup/`
 * (`prompts-and-shell`, `provider-status`, `auth-accounts`, `cloud`, `guided-steps`,
 * `provider-provisioning`, `provider-setup`, and `runner`) and executes the CLI wizard when run directly (`tsx
 * scripts/integrations-setup.ts`). Runnable standalone or invoked via {@link runIntegrationSetup}
 * from `scripts/bootstrap.ts`.
 */

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

import { log, note } from '@clack/prompts';

import { redactIntegrationError } from './integrations-setup/cloud';
import {
  integrationHelp,
  parseIntegrationArgs,
  runIntegrationSetup,
} from './integrations-setup/runner';

export {
  detectRepo,
  exec,
  openExternalUrl,
  splitInstructionSteps,
  tryRun,
  unwrap,
  wrapLines,
} from './integrations-setup/prompts-and-shell';
export {
  buildApiSecretBindings,
  classifyCredentialValue,
  classifyProviderStatus,
  optionalProviderVars,
  policyProviderVars,
  requiredProviderVars,
  setupProviderVars,
  shouldRunProviderProvisioner,
  type CredentialStatus,
  type ProviderConfigurationStatus,
  type ProviderSetupAction,
} from './integrations-setup/provider-status';
export {
  chooseGcloudProject,
  confirmAuthAccounts,
  listGhAccounts,
  listGcloudAccounts,
  type Account,
} from './integrations-setup/auth-accounts';
export {
  ensureRuntimeSecretAccess,
  normalizeCloudSecret,
  pushCloudSecret,
  redactIntegrationError,
  runtimeSecretAccessorBindingArgs,
  upsertEnvVars,
} from './integrations-setup/cloud';
export {
  destroySecretVersionArgs,
  destroySupersededSecretVersions,
  listEnabledSecretVersionsArgs,
  parseSecretVersionId,
  selectSupersededEnabledVersions,
} from './integrations-setup/secret-versions';
export {
  parseIntegrationArgs,
  runIntegrationSetup,
  type IntegrationCliOptions,
  type SetupOptions,
} from './integrations-setup/runner';

// Self-invoke only when run directly (not when imported by bootstrap or tests).
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const cli = parseIntegrationArgs(process.argv.slice(2));
  if (cli.help) {
    note(integrationHelp(), 'Docket integrations');
  } else {
    runIntegrationSetup(cli).catch((err: unknown) => {
      log.error(`Integration setup failed: ${redactIntegrationError(err)}`);
      process.exit(1);
    });
  }
}
