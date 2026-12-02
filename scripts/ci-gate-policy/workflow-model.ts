/**
 * Workflow domain model and projection from raw YAML into typed GitHub Actions structures.
 *
 * @remarks
 * Uses {@link ./yaml-parser} to decode `.github/workflows/*.yml` documents and projects
 * them into {@link Workflow}, {@link WorkflowJob}, and {@link WorkflowStep}. Sibling
 * {@link ./gate-rules} and {@link ./policy-checker} consume these types.
 */

import { parseYaml } from './yaml-parser';
import type { YamlValue } from './yaml-scalars';

/** A single step within a workflow job, projected to the fields this gate reasons about. */
export interface WorkflowStep {
  /** The step's `name`, or its `uses`/`run` head when unnamed. */
  readonly label: string;
  /** The `uses:` action reference, when the step is an action invocation. */
  readonly uses: string | null;
  /** The `run:` script body, when the step is a shell step. */
  readonly run: string | null;
  /** The step's `if:` condition expression, verbatim. */
  readonly condition: string | null;
  /** Whether the step declares `continue-on-error: true`. */
  readonly continueOnError: boolean;
  /** The step's `env:` mapping, with non-string values dropped. */
  readonly env: Readonly<Record<string, string>>;
  /**
   * The step's `with:` inputs, as parsed scalars.
   *
   * @remarks
   * Values keep their YAML type — `fetch-depth: 0` reads back as the number `0`, not `'0'` —
   * because the properties worth asserting on an action step are numeric or boolean far more
   * often than they are textual.
   */
  readonly with: Readonly<Record<string, YamlValue>>;
}

/** A workflow job, projected to the fields this gate reasons about. */
export interface WorkflowJob {
  /** The job's key in `jobs:` — the identifier `needs:` refers to. */
  readonly id: string;
  /** The job's display `name`, when declared. */
  readonly name: string | null;
  /** Job identifiers listed in `needs:`, normalized to an array. */
  readonly needs: readonly string[];
  /** The job's steps, in declaration order. Empty for reusable-workflow calls. */
  readonly steps: readonly WorkflowStep[];
  /** Whether the job declares `continue-on-error: true` at job level. */
  readonly continueOnError: boolean;
  /** The `uses:` reference when the job calls a reusable workflow. */
  readonly uses: string | null;
}

/** A parsed workflow file. */
export interface Workflow {
  /** Repository-relative path of the workflow file. */
  readonly path: string;
  /** The workflow's `name`, when declared. */
  readonly name: string | null;
  /** Whether the workflow header declares its checks intentionally advisory. */
  readonly advisory: boolean;
  /** The workflow's jobs, in declaration order. */
  readonly jobs: readonly WorkflowJob[];
}

/**
 * A source directive that declares a check workflow intentionally non-gating.
 *
 * @remarks
 * This must appear in the leading comment header, before the workflow's YAML
 * content. Keeping it outside the workflow name preserves GitHub's existing
 * check context while still making the exception visible and enforceable.
 */
export const ADVISORY_WORKFLOW_MARKER = '# ci-gate-policy: advisory';

/** Whether a workflow source has the advisory directive in its leading comment header. */
function hasAdvisoryWorkflowMarker(source: string): boolean {
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === ADVISORY_WORKFLOW_MARKER) return true;
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    return false;
  }
  return false;
}

/** First line of a shell script body, used as a step's fallback label. */
function firstLine(run: string): string {
  const newline = run.indexOf('\n');
  return (newline === -1 ? run : run.slice(0, newline)).trim();
}

function asRecord(value: YamlValue): Record<string, YamlValue> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
}

function asString(value: YamlValue | undefined): string | null {
  return typeof value === 'string' ? value : null;
}

function asStringList(value: YamlValue | undefined): string[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  return typeof value === 'string' ? [value] : [];
}

function parseStepEnv(rawEnv: YamlValue | undefined): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(asRecord(rawEnv ?? null) ?? {})) {
    if (typeof value === 'string') env[key] = value;
  }
  return env;
}

function parseWorkflowStep(rawStep: YamlValue): WorkflowStep | null {
  const step = asRecord(rawStep);
  if (!step) return null;
  const uses = asString(step['uses']);
  const run = asString(step['run']);
  const name = asString(step['name']);
  return {
    label: name ?? uses ?? (run === null ? '(unnamed step)' : firstLine(run)),
    uses,
    run,
    condition: asString(step['if']),
    continueOnError: step['continue-on-error'] === true,
    env: parseStepEnv(step['env']),
    with: asRecord(step['with'] ?? null) ?? {},
  };
}

function parseWorkflowJob(id: string, rawJob: YamlValue): WorkflowJob | null {
  const job = asRecord(rawJob);
  if (!job) return null;
  const rawSteps = Array.isArray(job['steps']) ? job['steps'] : [];
  const steps = rawSteps
    .map((rawStep) => parseWorkflowStep(rawStep))
    .filter((step): step is WorkflowStep => step !== null);
  return {
    id,
    name: asString(job['name']),
    needs: asStringList(job['needs']),
    steps,
    continueOnError: job['continue-on-error'] === true,
    uses: asString(job['uses']),
  };
}

/**
 * Projects a parsed workflow document into the {@link Workflow} shape.
 *
 * @param path - Repository-relative path, used in findings
 * @param source - The workflow file contents
 * @returns The projected workflow
 * @throws {Error} When the document has no `jobs:` mapping
 */
export function parseWorkflow(path: string, source: string): Workflow {
  const doc = asRecord(parseYaml(source));
  if (!doc) throw new Error(`${path}: workflow is not a mapping`);
  const jobsNode = asRecord(doc['jobs'] ?? null);
  if (!jobsNode) throw new Error(`${path}: workflow has no jobs mapping`);

  const jobs = Object.entries(jobsNode)
    .map(([id, rawJob]) => parseWorkflowJob(id, rawJob))
    .filter((job): job is WorkflowJob => job !== null);

  return { path, name: asString(doc['name']), advisory: hasAdvisoryWorkflowMarker(source), jobs };
}
