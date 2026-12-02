/**
 * Gating classification rules for workflow commands, steps, jobs, and advisory workflows.
 *
 * @remarks
 * Consumes {@link ./workflow-model} types and supplies predicates to
 * {@link ./policy-checker} and {@link ./runner}.
 */

import type { Workflow, WorkflowJob, WorkflowStep } from './workflow-model';

/**
 * Turbo task names whose execution constitutes a gating check.
 *
 * @remarks
 * `turbo run <task>` with any of these is treated as a check that the production
 * deploy must depend on. Extend this list when a new gating turbo task is
 * introduced; forgetting to is safe in one direction only (the job stops being
 * required), so the list is asserted against the real workflow by
 * `repo-tests/ci/ci-gate-policy.test.ts`.
 */
export const GATING_TURBO_TASKS: readonly string[] = [
  'test',
  'test:coverage',
  'lint',
  'typecheck',
  'build',
];

/**
 * Command fragments that identify a gating check outside of `turbo run`.
 *
 * @remarks
 * Matched as whole tokens against the step's `run` body, so `pnpm --filter
 * @docket/web test:e2e` and `pnpm format:check` are recognized while prose
 * mentioning the word "test" is not.
 */
export const GATING_COMMAND_TOKENS: readonly string[] = [
  'playwright',
  'test:e2e',
  'vitest',
  'format:check',
  // The repository-level suites under `repo-tests/`, which `turbo run test` cannot see because they
  // belong to no workspace package. This guard is one of them.
  'test:tooling',
  // The no-committed-credentials gate. It runs as a `run:` step rather than as gitleaks/gitleaks-action
  // (see the `secret-scan` job's comment in ci.yml), so the action pattern below would miss it.
  'secret-scan',
  // This checker itself. Today it runs inside `quality`, which is already a check job; listing
  // it means that if it is ever moved into a job of its own, that job is still required in
  // `release-ready.needs` rather than becoming an unguarded guard.
  'ci:gate-policy',
];

/**
 * Action references that are themselves gating checks rather than shell commands.
 *
 * @remarks
 * A job whose only work is `uses: gitleaks/gitleaks-action` runs no `run` step,
 * so the shell heuristics would not see it. Listing such actions here keeps the
 * ungated-check-job guard honest for check jobs implemented purely as actions.
 */
export const GATING_ACTION_PATTERNS: readonly RegExp[] = [/^gitleaks\/gitleaks-action(@|$)/i];

/**
 * Action references whose failure reports a result but does not gate the build.
 *
 * @remarks
 * This is the deliberate soft-failed-gate carve-out. Coverage uploads and artifact uploads
 * legitimately carry `if: always()` — they exist precisely to run after a failed
 * check so the failure is diagnosable. Banning `if: always()` outright would push
 * teams to delete the diagnostics instead of the soft-fail, which is strictly
 * worse. The rule therefore only fires when the step's own `run` body executes a
 * gating command.
 */
export const REPORTING_ACTION_PATTERNS: readonly RegExp[] = [
  /^codecov\/codecov-action(@|$)/i,
  /^actions\/upload-artifact(@|$)/i,
  /^actions\/download-artifact(@|$)/i,
  /^dorny\/test-reporter(@|$)/i,
  /^mikepenz\/action-junit-report(@|$)/i,
];

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Reports whether a shell script body executes a gating check.
 *
 * @remarks
 * Two independent signals: an explicit `turbo run` invocation naming a task in
 * {@link GATING_TURBO_TASKS} (arguments are read up to the first shell operator so
 * `turbo run lint typecheck --cache-dir=.turbo` matches both tasks), or any token
 * from {@link GATING_COMMAND_TOKENS} appearing as a whole word.
 *
 * @param run - The step's `run` body
 * @returns `true` when the script runs a check whose failure must fail the build
 */
export function isGatingCommand(run: string): boolean {
  for (const match of run.matchAll(/\bturbo\s+run\s+([^\n|&;]*)/g)) {
    const args = (match[1] ?? '').split(/\s+/).filter(Boolean);
    for (const arg of args) {
      if (arg.startsWith('-')) break;
      if (GATING_TURBO_TASKS.includes(arg)) return true;
    }
  }
  return GATING_COMMAND_TOKENS.some((token) =>
    new RegExp(`(^|[\\s"'\`/])${escapeRegExp(token)}($|[\\s"'\`])`).test(run),
  );
}

/**
 * Reports whether a step is a gating check (as opposed to setup, diagnostics, or reporting).
 *
 * @param step - Projected workflow step
 * @returns `true` when the step runs a gating action or command
 */
export function isGatingStep(step: WorkflowStep): boolean {
  const uses = step.uses;
  if (uses !== null && GATING_ACTION_PATTERNS.some((pattern) => pattern.test(uses))) return true;
  return step.run !== null && isGatingCommand(step.run);
}

/**
 * Reports whether a step exists to report or diagnose results rather than to gate them.
 *
 * @param step - Projected workflow step
 * @returns `true` when the step does not execute a gating action or command
 */
export function isReportingStep(step: WorkflowStep): boolean {
  if (isGatingStep(step)) return false;
  if (step.uses) return true;
  return step.run === null || !isGatingCommand(step.run);
}

/**
 * Reports whether a job executes at least one gating check.
 *
 * @param job - Projected workflow job
 * @returns `true` when at least one step in `job` is a gating step
 */
export function isCheckJob(job: WorkflowJob): boolean {
  return job.steps.some((step) => isGatingStep(step));
}

/**
 * Determines whether a workflow visibly declares its checks advisory rather than deploy gates.
 *
 * @param workflow - Parsed workflow to classify
 * @returns `true` when its leading comment header contains the advisory directive
 */
export function isAdvisoryWorkflow(workflow: Workflow): boolean {
  return workflow.advisory;
}
