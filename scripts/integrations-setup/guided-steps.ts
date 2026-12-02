/**
 * Interactive step-by-step credential collection and auto-fetch polling for `pnpm integrations`.
 *
 * @remarks
 * Drives schema-validated `@clack/prompts` collection (`promptVar`), spinner-backed auto-fetch
 * polling (`tryAutoFetch`), and navigable step checkpoints (`runGuidedSteps`) used by
 * `provider-setup`.
 */

import { confirm, note, password, select, spinner, text } from '@clack/prompts';

import { findVar, type VarSpec } from '../../packages/env/src/registry';
import {
  copyToClipboard,
  type Environment,
  type ProviderGroup,
  type ProviderStep,
} from '../integration-providers';
import { ok, openExternalUrl, unwrap, warn, wrapLines } from './prompts-and-shell';
import type { CredentialStatus } from './provider-status';

/** Outcome returned by {@link runGuidedSteps} indicating whether to proceed, skip, or abort. */
export type GuidedResult = 'complete' | 'skip' | 'exit';

/** Context controlling prompt phrasing and default-retention behavior for one variable. */
export interface PromptContext {
  readonly env: Environment;
  /** Current value (from `.env.local` for local, or an existing secret for cloud). */
  readonly current?: string | undefined;
}

/** Input options for {@link runGuidedSteps}. */
export interface RunGuidedStepsOptions {
  readonly group: ProviderGroup;
  readonly steps: readonly ProviderStep[];
  readonly env: Environment;
  readonly currentValues: ReadonlyMap<string, string>;
  readonly fieldStatuses: ReadonlyMap<string, CredentialStatus>;
  readonly replaceAll: boolean;
  readonly collected: Record<string, string>;
  readonly generatedValues: Readonly<Record<string, string>>;
  readonly setupUrl?: string | undefined;
  readonly project?: string | undefined;
}

type StepAction = 'continue' | 'replace' | 'back' | 'retry' | 'skip' | 'exit';
type StepOutcome = 'advance' | 'back' | 'retry' | 'skip' | 'exit';
type AutoFetcher = (env: Environment, project?: string) => Promise<string | undefined>;

interface CollectStepOptions {
  readonly group: ProviderGroup;
  readonly env: Environment;
  readonly project: string | undefined;
  readonly varName: string;
  readonly currentValue: string | undefined;
  readonly collected: Record<string, string>;
}

/**
 * Prompt for one registry var. Empty input keeps the current value (if any) or skips.
 *
 * @param spec - Variable metadata and zod schema from `VAR_REGISTRY`.
 * @param ctx - Environment and optional existing value.
 * @returns Accepted value, or `undefined` when skipped/left blank.
 */
async function promptVar(spec: VarSpec, ctx: PromptContext): Promise<string | undefined> {
  const message = `${spec.name} — ${spec.where}${ctx.current ? ' (blank = keep current)' : ''}`;
  const validate = (value: string | undefined): string | undefined => {
    if (!value) return undefined; // empty = skip / keep current
    const result = spec.zod.safeParse(value);
    return result.success ? undefined : result.error.issues.map((i) => i.message).join('; ');
  };

  const answer = spec.sensitive
    ? unwrap(await password({ message, validate }))
    : unwrap(
        await text({
          message,
          defaultValue: ctx.current ?? '',
          placeholder: ctx.current ?? '(blank to skip)',
          validate,
        }),
      );

  const value = answer.trim();
  return value || ctx.current;
}

/**
 * Poll a provider's {@link ProviderGroup.autoFetch} hook for a server-recorded credential.
 *
 * @returns Fetched value, or `undefined` to fall back to the manual prompt.
 */
async function tryAutoFetch(
  fetcher: AutoFetcher,
  env: Environment,
  project: string | undefined,
  varName: string,
): Promise<string | undefined> {
  const spin = spinner();
  spin.start(`Waiting for ${varName}`);
  const attempts = 6;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const found = await fetcher(env, project);
      if (found) {
        spin.stop(`${varName} received.`);
        return found;
      }
    } catch (error) {
      spin.stop(
        `Could not check for ${varName}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return undefined;
    }
    spin.message(`Waiting for ${varName} (attempt ${String(attempt + 1)} of ${String(attempts)})`);
    if (attempt < attempts - 1) await new Promise((r) => setTimeout(r, 5000));
  }
  spin.stop(`${varName} has not arrived yet.`);
  return undefined;
}

function resolveAutoFetcher(
  group: ProviderGroup,
  env: Environment,
  varName: string,
): AutoFetcher | undefined {
  if (group.id === 'stripe' && env === 'production') return undefined;
  return group.autoFetch?.[varName];
}

async function displayStepHeader(
  step: ProviderStep,
  index: number,
  total: number,
  groupLabel: string,
  setupUrl?: string,
): Promise<void> {
  if (step.note.length > 0) {
    note(
      wrapLines(step.note).join('\n'),
      `${groupLabel} — step ${String(index + 1)} of ${String(total)}`,
    );
  }
  const url = step.openUrl ?? (index === 0 ? setupUrl : undefined);
  if (!url) return;
  const shouldOpen = unwrap(
    await confirm({
      message: `Open ${groupLabel} setup page in your browser?`,
      initialValue: true,
    }),
  );
  if (shouldOpen && !openExternalUrl(url)) {
    warn(`Could not open browser. Open manually: ${url}`);
  }
}

async function collectStepVar(opts: CollectStepOptions): Promise<void> {
  const spec = findVar(opts.varName);
  if (!spec) throw new Error(`${opts.group.title} references unknown variable ${opts.varName}.`);
  const fetcher = resolveAutoFetcher(opts.group, opts.env, opts.varName);
  const fetched = fetcher
    ? await tryAutoFetch(fetcher, opts.env, opts.project, opts.varName)
    : undefined;
  const value =
    fetched ??
    (await promptVar(spec, {
      env: opts.env,
      current: spec.sensitive ? undefined : opts.currentValue,
    }));
  if (value !== undefined) {
    opts.collected[opts.varName] = opts.group.transform?.[opts.varName]?.(value) ?? value;
  }
}

async function promptStepCheckpoint(
  varName: string,
  status: CredentialStatus,
  index: number,
  opts: RunGuidedStepsOptions,
): Promise<StepAction> {
  const alreadyReady = status === 'ready';
  const showReplace = alreadyReady && !opts.replaceAll;
  const continueLabel = showReplace
    ? 'Keep existing'
    : varName in opts.generatedValues
      ? 'Generate and copy'
      : 'Enter value';
  return unwrap(
    await select<StepAction>({
      message: alreadyReady
        ? `${varName} is ready. Keep it or replace it?`
        : `${varName} is ${status}. Enter a value now?`,
      initialValue: 'continue',
      options: [
        { value: 'continue', label: continueLabel },
        ...(showReplace ? [{ value: 'replace' as const, label: 'Replace existing' }] : []),
        ...(index > 0 ? [{ value: 'back' as const, label: 'Back' }] : []),
        { value: 'retry', label: 'Show this step again' },
        { value: 'skip', label: 'Skip this provider' },
        { value: 'exit', label: 'Exit integration setup' },
      ],
    }),
  );
}

function applyGeneratedStepValue(
  varName: string,
  generated: string,
  collected: Record<string, string>,
): StepOutcome {
  if (!copyToClipboard(generated)) {
    warn('No supported clipboard utility is available; install one and retry this step.');
    return 'retry';
  }
  collected[varName] = generated;
  ok(`${varName} generated and copied without being displayed`);
  return 'advance';
}

async function resolveCheckpointAction(
  action: StepAction,
  varName: string,
  status: CredentialStatus,
  opts: RunGuidedStepsOptions,
): Promise<StepOutcome> {
  if (action !== 'continue' && action !== 'replace') return action;
  const shouldCollect = status !== 'ready' || opts.replaceAll;
  if (!shouldCollect && action !== 'replace') return 'advance';

  const generated = opts.generatedValues[varName];
  if (generated) return applyGeneratedStepValue(varName, generated, opts.collected);

  const keepCurrent = !opts.replaceAll && action !== 'replace' && status === 'ready';
  await collectStepVar({
    group: opts.group,
    env: opts.env,
    project: opts.project,
    varName,
    currentValue: keepCurrent ? opts.currentValues.get(varName) : undefined,
    collected: opts.collected,
  });
  return 'advance';
}

async function processStep(
  current: ProviderStep,
  index: number,
  opts: RunGuidedStepsOptions,
): Promise<StepOutcome> {
  await displayStepHeader(current, index, opts.steps.length, opts.group.label, opts.setupUrl);
  const status = current.var ? (opts.fieldStatuses.get(current.var) ?? 'missing') : 'missing';
  const shouldCollect = current.var !== undefined && (status !== 'ready' || opts.replaceAll);
  const generated = current.var ? opts.generatedValues[current.var] : undefined;
  if (current.var && shouldCollect && !generated) {
    await collectStepVar({
      group: opts.group,
      env: opts.env,
      project: opts.project,
      varName: current.var,
      currentValue:
        status === 'ready' && !opts.replaceAll ? opts.currentValues.get(current.var) : undefined,
      collected: opts.collected,
    });
    return 'advance';
  }
  // A pure informational step (no `.var`) has nothing to collect and nothing to keep/replace —
  // reading it IS finishing it, so it auto-advances with no gate.
  if (!current.var) return 'advance';

  const action = await promptStepCheckpoint(current.var, status, index, opts);
  return resolveCheckpointAction(action, current.var, status, opts);
}

/**
 * Run provider steps with navigation and an explicit checkpoint after every operator action.
 *
 * @param opts - Step sequence, environment context, current statuses, and output map.
 * @returns `'complete'`, `'skip'`, or `'exit'`.
 */
export async function runGuidedSteps(opts: RunGuidedStepsOptions): Promise<GuidedResult> {
  let index = 0;
  while (index < opts.steps.length) {
    const current = opts.steps[index];
    if (!current) break;
    const outcome = await processStep(current, index, opts);
    if (outcome === 'skip' || outcome === 'exit') return outcome;
    if (outcome === 'back') index = Math.max(0, index - 1);
    else if (outcome === 'advance') index += 1;
  }
  return 'complete';
}
