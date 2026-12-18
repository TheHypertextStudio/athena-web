/**
 * Verify the deployed billing kill switch, Stripe account, and reconciliation dispatch.
 *
 * Production runs as the `docket-api-production` Cloudflare Worker, configured by
 * `apps/api/wrangler.jsonc`, and scheduled reconciliation is dispatched by the
 * `docket-athena-runner` Worker cron (see `apps/runner/src/cron-sweeps.ts`). The production audit
 * workflow reads both Workers' settings from the Cloudflare API and passes them here; this module
 * compares them with the repository's own Worker configuration.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/** The cron expression the runner Worker must carry to dispatch `/internal/cron/*` routes. */
const RUNNER_DISPATCH_CRON = '* * * * *';

/** Reconciliation modes in which a scheduled pass reads Stripe and the billing mirror. */
const OBSERVED_MODES: ReadonlySet<string> = new Set(['shadow', 'active']);

/** One normalized observation of the deployed billing runtime. */
export interface BillingRuntimeObservation {
  readonly generatedAt: string;
  readonly revision: string;
  readonly serviceUrl: string;
  readonly checkoutEnabled: boolean;
  readonly reconciliationMode: string;
  readonly expectedReconciliationMode: string;
  readonly stripeAccountId: string;
  readonly expectedStripeAccountId: string;
  readonly dispatcher: BillingDispatcherObservation;
}

/** What the audit can read back about the runner Worker that dispatches reconciliation. */
export interface BillingDispatcherObservation {
  readonly worker: string;
  readonly crons: readonly string[];
  /** Whether `DOCKET_CRON_MODE` is bound; its value is a secret and cannot be read back. */
  readonly cronModeBound: boolean;
  /** Whether `CRON_SECRET` is bound, without which every dispatch is rejected. */
  readonly cronSecretBound: boolean;
}

/** The sanitized rollout evidence stored by the production audit workflow. */
export interface BillingRuntimeRolloutReport {
  readonly generatedAt: string;
  readonly passed: boolean;
  /** Whether the deployed mode reads provider state, so the provider audit must also run. */
  readonly observing: boolean;
  readonly mismatches: readonly string[];
  readonly revision: string;
  readonly serviceUrl: string;
  readonly checkoutEnabled: boolean;
  readonly reconciliationMode: string;
  readonly stripeAccountId: string;
  readonly dispatcher: BillingDispatcherObservation;
}

/** One binding as the Cloudflare Workers script settings API returns it. */
interface WorkerBinding {
  readonly name?: unknown;
  readonly type?: unknown;
  readonly text?: unknown;
}

/**
 * Compare one normalized runtime observation with Docket's billing rollout contract.
 *
 * @param observation - Deployed Worker configuration and reconciliation dispatcher state.
 * @returns Sanitized evidence plus every failed invariant.
 */
export function evaluateBillingRuntimeRollout(
  observation: BillingRuntimeObservation,
): BillingRuntimeRolloutReport {
  const mismatches: string[] = [];
  const observing = OBSERVED_MODES.has(observation.reconciliationMode);
  if (observation.checkoutEnabled) mismatches.push('checkout_enabled');
  if (observation.reconciliationMode !== observation.expectedReconciliationMode) {
    mismatches.push('reconciliation_mode');
  }
  if (observation.stripeAccountId !== observation.expectedStripeAccountId) {
    mismatches.push('stripe_account');
  }
  // With reconciliation off nothing is dispatched, so the dispatcher only matters once it reads.
  if (observing) {
    if (!observation.dispatcher.crons.includes(RUNNER_DISPATCH_CRON)) {
      mismatches.push('dispatcher_cron');
    }
    if (!observation.dispatcher.cronModeBound || !observation.dispatcher.cronSecretBound) {
      mismatches.push('dispatcher_unconfigured');
    }
  }

  return {
    generatedAt: observation.generatedAt,
    passed: mismatches.length === 0,
    observing,
    mismatches,
    revision: observation.revision,
    serviceUrl: observation.serviceUrl,
    checkoutEnabled: observation.checkoutEnabled,
    reconciliationMode: observation.reconciliationMode,
    stripeAccountId: observation.stripeAccountId,
    dispatcher: observation.dispatcher,
  };
}

/**
 * Parse a JSONC document such as `wrangler.jsonc`: JSON plus comments and trailing commas.
 *
 * @param source - The document text.
 * @returns The parsed value.
 * @throws SyntaxError when the document is not valid JSONC.
 */
export function parseJsonc(source: string): unknown {
  let output = '';
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '"') {
      const end = endOfString(source, index);
      output += source.slice(index, end);
      index = end;
    } else if (char === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') index += 1;
    } else if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      if (end === -1) throw new SyntaxError('Unterminated block comment.');
      index = end + 2;
    } else {
      output += char;
      index += 1;
    }
  }
  return JSON.parse(output.replace(/,(\s*[}\]])/g, '$1'));
}

function endOfString(source: string, start: number): number {
  let index = start + 1;
  while (index < source.length) {
    if (source[index] === '\\') index += 2;
    else if (source[index] === '"') return index + 1;
    else index += 1;
  }
  throw new SyntaxError('Unterminated string.');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read the bindings from a Cloudflare `GET .../workers/scripts/{name}/settings` response.
 *
 * @param response - The parsed API response.
 * @returns Every binding the Worker carries.
 * @throws Error when the response is not a successful settings read.
 */
export function workerBindings(response: unknown): readonly WorkerBinding[] {
  if (!isRecord(response) || response['success'] !== true || !isRecord(response['result'])) {
    throw new Error('Cloudflare did not return the Worker settings.');
  }
  const bindings = response['result']['bindings'];
  if (!Array.isArray(bindings))
    throw new Error('Cloudflare returned Worker settings without bindings.');
  return bindings.filter(isRecord);
}

/**
 * Read the cron expressions from a Cloudflare `GET .../workers/scripts/{name}/schedules` response.
 *
 * @param response - The parsed API response.
 * @returns The Worker's cron triggers.
 * @throws Error when the response is not a successful schedules read.
 */
export function workerCrons(response: unknown): readonly string[] {
  if (!isRecord(response) || response['success'] !== true || !isRecord(response['result'])) {
    throw new Error('Cloudflare did not return the Worker schedules.');
  }
  const schedules = response['result']['schedules'];
  if (!Array.isArray(schedules)) return [];
  return schedules.flatMap((schedule) =>
    isRecord(schedule) && typeof schedule['cron'] === 'string' ? [schedule['cron']] : [],
  );
}

function plainText(bindings: readonly WorkerBinding[], name: string): string {
  const binding = bindings.find((candidate) => candidate.name === name);
  return binding?.type === 'plain_text' && typeof binding.text === 'string' ? binding.text : '';
}

function bound(bindings: readonly WorkerBinding[], name: string): boolean {
  return bindings.some((candidate) => candidate.name === name);
}

function configuredVar(config: unknown, name: string): string {
  const vars = isRecord(config) && isRecord(config['vars']) ? config['vars'] : {};
  const value = vars[name];
  return typeof value === 'string' ? value : '';
}

/** Files and values the CLI reads one observation from. */
export interface ObservationInputs {
  readonly generatedAt: string;
  readonly revision: string;
  readonly serviceUrl: string;
  /** Parsed `apps/api/wrangler.jsonc`: the configuration production is meant to run. */
  readonly apiConfig: unknown;
  readonly apiSettings: unknown;
  readonly runnerWorker: string;
  readonly runnerSettings: unknown;
  readonly runnerSchedules: unknown;
}

/**
 * Build one observation from the Cloudflare API responses and the repository's Worker config.
 *
 * @param inputs - Parsed API responses, configuration and run metadata.
 * @returns The observation to evaluate.
 * @throws Error when a Cloudflare response is not a successful read.
 */
export function observationFromCloudflare(inputs: ObservationInputs): BillingRuntimeObservation {
  const api = workerBindings(inputs.apiSettings);
  const runner = workerBindings(inputs.runnerSettings);
  return {
    generatedAt: inputs.generatedAt,
    revision: inputs.revision,
    serviceUrl: inputs.serviceUrl,
    checkoutEnabled: plainText(api, 'BILLING_ENABLED') === 'true',
    reconciliationMode: plainText(api, 'BILLING_RECONCILIATION_MODE'),
    expectedReconciliationMode: configuredVar(inputs.apiConfig, 'BILLING_RECONCILIATION_MODE'),
    stripeAccountId: plainText(api, 'STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID'),
    expectedStripeAccountId: configuredVar(inputs.apiConfig, 'STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID'),
    dispatcher: {
      worker: inputs.runnerWorker,
      crons: workerCrons(inputs.runnerSchedules),
      cronModeBound: bound(runner, 'DOCKET_CRON_MODE'),
      cronSecretBound: bound(runner, 'CRON_SECRET'),
    },
  };
}

function argument(argv: readonly string[], name: string): string {
  const index = argv.indexOf(name);
  const value = index === -1 ? undefined : argv[index + 1];
  if (!value) throw new Error(`${name} requires a value.`);
  return value;
}

async function readJson(path: string, jsonc = false): Promise<unknown> {
  const text = await readFile(resolve(path), 'utf8');
  return jsonc ? parseJsonc(text) : JSON.parse(text);
}

async function runCli(argv: readonly string[]): Promise<number> {
  const observation = observationFromCloudflare({
    generatedAt: argument(argv, '--generated-at'),
    revision: argument(argv, '--revision'),
    serviceUrl: argument(argv, '--service-url'),
    apiConfig: await readJson(argument(argv, '--api-config'), true),
    apiSettings: await readJson(argument(argv, '--api-settings')),
    runnerWorker: argument(argv, '--runner-worker'),
    runnerSettings: await readJson(argument(argv, '--runner-settings')),
    runnerSchedules: await readJson(argument(argv, '--runner-schedules')),
  });
  const report = evaluateBillingRuntimeRollout(observation);
  const output = resolve(argument(argv, '--out'));
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  return report.passed ? 0 : 1;
}

/* v8 ignore start -- The exported functions own behavior; the workflow covers CLI argument wiring. */
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = await runCli(process.argv.slice(2));
}
/* v8 ignore stop */
