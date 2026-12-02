/**
 * Environment URL resolution, credential bundle import, Stripe provisioning, and change review.
 *
 * @remarks
 * Supports `provider-setup` by resolving `apiBase`/`webBases` per environment, importing
 * downloaded JSON credential bundles, reconciling managed Stripe resources, and displaying a
 * redacted pre-write summary for operator confirmation.
 */

import { confirm, note, select, text } from '@clack/prompts';

import { provisionDocketStripe } from '../../domains/billing/src/provision';
import { findVar } from '../../packages/env/src/registry';
import {
  DEFAULT_LOCAL_API_URL,
  type Environment,
  type ProviderGroup,
  type SetupUrls,
} from '../integration-providers';
import type { CloudConfigurationState, CloudTarget } from './cloud';
import { readGitHubVariable } from './cloud';
import { nonEmpty, ok, unwrap } from './prompts-and-shell';
import {
  requiredProviderVars,
  shouldRunProviderProvisioner,
  type ProviderSetupAction,
} from './provider-status';

/** Shared per-provider execution context passed across provisioning and setup helpers. */
export interface ProviderRunContext {
  readonly env: Environment;
  readonly rootDir: string;
  readonly group: ProviderGroup;
  readonly urls: SetupUrls;
  readonly state: CloudConfigurationState;
  readonly cloud?: CloudTarget | undefined;
}

function splitOrigins(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Resolve the `apiBase` and `webBases` origins a provider's setup URLs hang off.
 *
 * @param env - Target environment.
 * @param repo - GitHub `owner/repo` slug (used for hosted GitHub variables).
 * @param envLocal - Parsed `.env.local` entries for local derivation.
 * @param projectId - Selected GCP project id when configuring a hosted environment.
 * @returns Resolved {@link SetupUrls}.
 */
export async function resolveSetupUrls(
  env: Environment,
  repo: string,
  envLocal: Record<string, string>,
  projectId?: string,
): Promise<SetupUrls> {
  if (env === 'local') {
    const apiBase = nonEmpty(envLocal, 'API_URL') ?? DEFAULT_LOCAL_API_URL;
    const webBases = splitOrigins(envLocal['BETTER_AUTH_TRUSTED_ORIGINS']);
    return { apiBase, webBases: webBases.length > 0 ? webBases : ['https://docket.localhost'] };
  }
  const apiFromGh = repo ? readGitHubVariable(repo, env, 'API_URL') : '';
  const apiBase =
    apiFromGh ||
    unwrap(
      await text({
        message: `API base URL for ${env} (public webhook target; usually GitHub variable API_URL)`,
        placeholder:
          env === 'production'
            ? 'https://docket-api.hypertext.studio'
            : 'https://<staging-api-host>',
        validate: (v) => (v && v.length > 0 ? undefined : 'required'),
      }),
    );
  const webFromGh = repo ? readGitHubVariable(repo, env, 'WEB_URL') : '';
  const webBase =
    webFromGh ||
    unwrap(
      await text({
        message: `Product URL for ${env} (OAuth callbacks; usually GitHub variable WEB_URL)`,
        placeholder:
          env === 'production' ? 'https://docket.hypertext.studio' : 'https://<staging-web-host>',
        validate: (v) => (v && v.length > 0 ? undefined : 'required'),
      }),
    );
  return { apiBase, webBases: [webBase], projectId };
}

function validateAndAssignBundle(
  group: ProviderGroup,
  requiredVars: readonly string[],
  parsed: Readonly<Record<string, string>>,
  collected: Record<string, string>,
): void {
  for (const [varName, value] of Object.entries(parsed)) {
    if (!requiredVars.includes(varName)) {
      throw new Error(`${group.title} imported unknown variable ${varName}.`);
    }
    const spec = findVar(varName);
    const result = spec?.zod.safeParse(value);
    if (!spec || !result?.success) {
      throw new Error(`${group.title} imported an invalid value for ${varName}.`);
    }
    collected[varName] = value;
  }
}

/**
 * Offer downloaded credential-file import when a provider defines `credentialBundle` and
 * needs primary credentials.
 *
 * @param ctx - Provider execution context.
 * @param replacePrimary - Whether existing ready credentials are being replaced.
 * @param collected - Mutable output map populated with imported variables.
 */
export async function importCredentialBundleIfChosen(
  ctx: ProviderRunContext,
  replacePrimary: boolean,
  collected: Record<string, string>,
): Promise<void> {
  const bundle = ctx.group.credentialBundle;
  if (!bundle) return;
  const requiredVars = requiredProviderVars(ctx.group, ctx.env);
  const needsInput = requiredVars.some(
    (name) => ctx.state.fieldStatuses.get(name) !== 'ready' || replacePrimary,
  );
  const canImport =
    replacePrimary || requiredVars.every((name) => ctx.state.fieldStatuses.get(name) !== 'ready');
  if (!needsInput || !canImport) return;

  const method = unwrap(
    await select<'manual' | 'bundle'>({
      message: `How do you want to enter ${ctx.group.label} credentials?`,
      initialValue: 'manual',
      options: [
        { value: 'manual', label: 'Enter values one at a time', hint: 'recommended' },
        { value: 'bundle', label: 'Import downloaded credential file' },
      ],
    }),
  );
  if (method !== 'bundle') return;

  let parsed: Record<string, string> | undefined;
  const raw = unwrap(
    await text({
      message: bundle.message,
      placeholder: bundle.placeholder,
      validate: (value) => {
        if (!value?.trim()) return 'required';
        try {
          parsed = bundle.parse(value, ctx.urls);
          return undefined;
        } catch (error) {
          return error instanceof Error ? error.message : 'Credential file is invalid.';
        }
      },
    }),
  ).trim();
  parsed ??= bundle.parse(raw, ctx.urls);
  validateAndAssignBundle(ctx.group, requiredVars, parsed, collected);
  ok(`imported ${Object.keys(parsed).join(', ')} from credential file`);
}

function resolveStripeWebhookInput(
  env: Environment,
  existingWebhookSecret: string | undefined,
): { webhookTransport?: 'stripe-cli'; existingWebhookSecret?: string } {
  // Built in a narrowed block rather than a ternary: the sandbox branch requires a webhook secret,
  // and only an explicit guard proves that to the type checker at the point it is spread.
  if (env === 'local') {
    if (!existingWebhookSecret) {
      throw new Error(
        'Stripe sandbox provisioning requires STRIPE_WEBHOOK_SECRET from an explicitly selected Hypertext Studio Stripe CLI profile.',
      );
    }
    return { webhookTransport: 'stripe-cli', existingWebhookSecret };
  }
  return existingWebhookSecret ? { existingWebhookSecret } : {};
}

async function runProviderProvisioner(
  ctx: ProviderRunContext,
  collected: Readonly<Record<string, string>>,
): Promise<Record<string, string>> {
  if (!ctx.group.provisioner) return {};
  const current = (name: string): string | undefined =>
    collected[name] ?? ctx.state.secretValues.get(name) ?? ctx.state.variableValues.get(name);
  const secretKey = current('STRIPE_SECRET_KEY');
  const expectedAccountId = current('STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID');
  const publishableKey = current('STRIPE_PUBLISHABLE_KEY');
  if (!secretKey || !expectedAccountId || !publishableKey) {
    throw new Error(
      'Stripe provisioning requires an independently configured Hypertext Studio account pin plus both API keys.',
    );
  }
  const mode = ctx.env === 'production' ? 'live' : 'test';
  const publishablePrefix = mode === 'live' ? 'pk_live_' : 'pk_test_';
  if (!publishableKey.startsWith(publishablePrefix)) {
    throw new Error(`${mode} Stripe provisioning requires a ${publishablePrefix} publishable key.`);
  }
  const webhook = resolveStripeWebhookInput(ctx.env, current('STRIPE_WEBHOOK_SECRET'));
  const result = await provisionDocketStripe({
    mode,
    secretKey,
    expectedAccountId,
    apiOrigin: ctx.urls.apiBase,
    webOrigin: ctx.urls.webBases[0] ?? ctx.urls.apiBase,
    ...webhook,
  });
  for (const action of result.actions) ok(`Stripe: ${action}`);
  return { ...result.values };
}

/**
 * Run a provider's managed provisioner (when active) and validate its managed outputs.
 *
 * @param ctx - Provider execution context.
 * @param action - Chosen operator action for this provider.
 * @param collected - Mutable output map populated with validated managed values.
 */
export async function reconcileProvisioner(
  ctx: ProviderRunContext,
  action: ProviderSetupAction,
  collected: Record<string, string>,
): Promise<void> {
  if (!shouldRunProviderProvisioner(ctx.group, action)) return;
  const provisioned = await runProviderProvisioner(ctx, collected);
  const managed = new Set(ctx.group.managedVars ?? []);
  for (const [varName, value] of Object.entries(provisioned)) {
    if (!managed.has(varName)) {
      throw new Error(`${ctx.group.title} provisioner returned unmanaged variable ${varName}.`);
    }
    const spec = findVar(varName);
    const parsed = spec?.zod.safeParse(value);
    if (!spec || !parsed?.success) {
      throw new Error(`${ctx.group.title} provisioner returned an invalid value for ${varName}.`);
    }
    collected[varName] = value;
  }
  for (const varName of managed) {
    if (!(varName in collected) && ctx.state.fieldStatuses.get(varName) !== 'ready') {
      throw new Error(`${ctx.group.title} provisioner did not produce required ${varName}.`);
    }
  }
}

/**
 * Show a redacted summary of `collected` values and ask the operator to confirm persistence.
 *
 * @param group - Provider group being persisted.
 * @param collected - Map of variable names to values queued for write.
 * @returns `true` if confirmed, `false` to discard.
 */
export async function reviewCollectedValues(
  group: ProviderGroup,
  collected: Readonly<Record<string, string>>,
): Promise<boolean> {
  const changes = Object.entries(collected).map(([name, value]) => {
    const spec = findVar(name);
    return spec?.sensitive ? `${name} (secret)` : `${name} = ${value}`;
  });
  note(changes.join('\n'), `${group.label} — review before writing`);
  return unwrap(
    await confirm({
      message: `Write these ${String(changes.length)} ${group.label} value(s) now?`,
      initialValue: true,
    }),
  );
}
