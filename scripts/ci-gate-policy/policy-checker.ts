/**
 * Policy rule engine evaluating workflows for ungated check jobs and soft-failed gates.
 *
 * @remarks
 * Combines {@link ./workflow-model} and {@link ./gate-rules} into {@link checkGatePolicy}.
 * Consumed by {@link ./runner} and re-exported from `scripts/ci-gate-policy.ts`.
 */

import {
  isAdvisoryWorkflow,
  isCheckJob,
  isGatingCommand,
  isGatingStep,
  isReportingStep,
} from './gate-rules';
import {
  ADVISORY_WORKFLOW_MARKER,
  type Workflow,
  type WorkflowJob,
  type WorkflowStep,
} from './workflow-model';

/** A single policy violation. */
export interface PolicyFinding {
  /** Which of the two rules this module enforces was broken. */
  readonly rule: 'ungated-check-job' | 'soft-failed-gate';
  /** Repository-relative workflow path. */
  readonly workflow: string;
  /** The offending job's identifier. */
  readonly job: string;
  /** The offending step's label, when the finding is step-scoped. */
  readonly step: string | null;
  /** Human-readable explanation, including the remedy. */
  readonly message: string;
}

/** Options for {@link checkGatePolicy}. */
export interface GatePolicyOptions {
  /**
   * Identifier of the job that certifies a commit for production deployment.
   *
   * @remarks
   * Check jobs in a workflow that owns this job must be listed in its `needs`.
   * A separate check-running workflow must instead identify itself as advisory;
   * otherwise `ungated-check-job` reports that it has no production-gating path.
   */
  readonly deployJobId?: string;
}

/** The release-gate job id and anchor for the ungated-check-job guard. */
export const DEFAULT_DEPLOY_JOB_ID = 'release-ready';

function checkDeployGatingForWorkflow(workflow: Workflow, deployJobId: string): PolicyFinding[] {
  const findings: PolicyFinding[] = [];
  const deployJob = workflow.jobs.find((job) => job.id === deployJobId);
  const checkJobs = workflow.jobs.filter((job) => isCheckJob(job));

  if (deployJob) {
    const needs = new Set(deployJob.needs);
    for (const job of checkJobs) {
      if (job.id === deployJobId || needs.has(job.id)) continue;
      findings.push({
        rule: 'ungated-check-job',
        workflow: workflow.path,
        job: job.id,
        step: null,
        message:
          `Job "${job.id}" runs gating checks but is not listed in ` +
          `${deployJobId}.needs — a failure there would not stop the production release. ` +
          `Add "${job.id}" to ${deployJobId}.needs.`,
      });
    }
    return findings;
  }

  if (isAdvisoryWorkflow(workflow)) return findings;

  for (const job of checkJobs) {
    findings.push({
      rule: 'ungated-check-job',
      workflow: workflow.path,
      job: job.id,
      step: null,
      message:
        `Job "${job.id}" runs gating checks in a workflow with no ${deployJobId} job. ` +
        'Move it into the release-gate workflow so it gates production, or add ' +
        `${ADVISORY_WORKFLOW_MARKER} to this workflow's comment header to mark the signal explicitly advisory.`,
    });
  }
  return findings;
}

function checkStepSoftFails(
  workflowPath: string,
  jobId: string,
  step: WorkflowStep,
): PolicyFinding[] {
  const findings: PolicyFinding[] = [];
  if (step.continueOnError) {
    findings.push({
      rule: 'soft-failed-gate',
      workflow: workflowPath,
      job: jobId,
      step: step.label,
      message:
        `Step "${step.label}" in check job "${jobId}" sets continue-on-error: true — ` +
        'no step inside a gating job may swallow its own failure. Remove it.',
    });
  }
  if (
    step.run !== null &&
    isGatingCommand(step.run) &&
    /\|\|\s*(true|exit\s+0|:)\s*$/m.test(step.run)
  ) {
    findings.push({
      rule: 'soft-failed-gate',
      workflow: workflowPath,
      job: jobId,
      step: step.label,
      message:
        `Step "${step.label}" in job "${jobId}" appends "|| true" to a gating command — ` +
        'the check can never fail the build. Remove the fallback.',
    });
  }
  if (
    step.condition !== null &&
    /\balways\s*\(\s*\)/.test(step.condition) &&
    isGatingStep(step) &&
    !isReportingStep(step)
  ) {
    findings.push({
      rule: 'soft-failed-gate',
      workflow: workflowPath,
      job: jobId,
      step: step.label,
      message:
        `Step "${step.label}" in job "${jobId}" runs a gating command under if: always() — ` +
        'a gating check must not be forced to run (and report) after an earlier failure. ' +
        'if: always() is reserved for reporting steps (coverage/artifact upload).',
    });
  }
  return findings;
}

function checkJobSoftFails(workflowPath: string, job: WorkflowJob): PolicyFinding[] {
  if (!isCheckJob(job)) return [];
  const findings: PolicyFinding[] = [];
  if (job.continueOnError) {
    findings.push({
      rule: 'soft-failed-gate',
      workflow: workflowPath,
      job: job.id,
      step: null,
      message:
        `Job "${job.id}" runs gating checks with job-level continue-on-error: true — ` +
        'a failing check would still report success to dependent jobs. Remove it.',
    });
  }
  for (const step of job.steps) {
    findings.push(...checkStepSoftFails(workflowPath, job.id, step));
  }
  return findings;
}

/**
 * Evaluates every workflow against the two gate rules this module enforces.
 *
 * @remarks
 * `ungated-check-job`: within the workflow that declares the deploy job, every job that runs a
 * gating check must appear in that job's `needs`. A separate workflow that runs a
 * check must visibly call itself advisory, because GitHub Actions cannot make its
 * result a dependency of a deployment in another workflow. This makes both kinds
 * of signal explicit instead of reporting an advisory check as a deploy gate.
 *
 * `soft-failed-gate`: a gating step may not be soft-failed. Three distinct soft-fails are
 * detected — `continue-on-error: true` anywhere inside a check job (including at
 * job level, which is the most dangerous form because dependents still run), a
 * `|| true` / `|| exit 0` appended to a gating command, and `if: always()` on a
 * step that itself runs a gating command. Reporting steps are exempt from the
 * `if: always()` rule; see `REPORTING_ACTION_PATTERNS`.
 *
 * @param workflows - Parsed workflows to evaluate
 * @param options - Overrides for the deploy job identifier
 * @returns Every violation found, in workflow/job/step order. Empty means the gate holds.
 */
export function checkGatePolicy(
  workflows: readonly Workflow[],
  options: GatePolicyOptions = {},
): PolicyFinding[] {
  const deployJobId = options.deployJobId ?? DEFAULT_DEPLOY_JOB_ID;
  const findings: PolicyFinding[] = [];

  for (const workflow of workflows) {
    findings.push(...checkDeployGatingForWorkflow(workflow, deployJobId));
    for (const job of workflow.jobs) {
      findings.push(...checkJobSoftFails(workflow.path, job));
    }
  }

  return findings;
}
