/**
 * CI gate policy checker — thin CLI entrypoint and public barrel.
 *
 * @remarks
 * Proves that a failing test can never yield a green pipeline or an executed
 * production deploy by checking `.github/workflows/*.yml` for ungated check jobs
 * and soft-failed gating steps. Implementation lives under `scripts/ci-gate-policy/`:
 *
 * - `yaml-scalars.ts` — narrow YAML line, comment, flow, and scalar helpers
 * - `yaml-parser.ts` — block scalar, mapping, and sequence YAML parser
 * - `workflow-model.ts` — typed GitHub Actions workflow projection
 * - `gate-rules.ts` — gating command, step, job, and advisory predicates
 * - `policy-checker.ts` — `ungated-check-job` and `soft-failed-gate` rule engine
 * - `runner.ts` — workflow loader, CI report formatter, and CLI runner
 */

import { fileURLToPath } from 'node:url';

import { runCli } from './ci-gate-policy/runner';

export type { YamlValue } from './ci-gate-policy/yaml-scalars';
export { parseYaml } from './ci-gate-policy/yaml-parser';
export {
  ADVISORY_WORKFLOW_MARKER,
  parseWorkflow,
  type Workflow,
  type WorkflowJob,
  type WorkflowStep,
} from './ci-gate-policy/workflow-model';
export {
  GATING_ACTION_PATTERNS,
  GATING_COMMAND_TOKENS,
  GATING_TURBO_TASKS,
  isAdvisoryWorkflow,
  isCheckJob,
  isGatingCommand,
  isGatingStep,
  isReportingStep,
  REPORTING_ACTION_PATTERNS,
} from './ci-gate-policy/gate-rules';
export {
  checkGatePolicy,
  DEFAULT_DEPLOY_JOB_ID,
  type GatePolicyOptions,
  type PolicyFinding,
} from './ci-gate-policy/policy-checker';
export { formatReport, loadWorkflows, REPO_ROOT, runCli } from './ci-gate-policy/runner';

const invokedDirectly =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  process.exitCode = runCli();
}
