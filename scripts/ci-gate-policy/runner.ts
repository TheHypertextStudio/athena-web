/**
 * Workflow file loading, CI report formatting, and CLI runner for the gate policy.
 *
 * @remarks
 * Composes {@link ./workflow-model}, {@link ./gate-rules}, and {@link ./policy-checker}
 * for the `scripts/ci-gate-policy.ts` entrypoint and test suites.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isAdvisoryWorkflow, isCheckJob } from './gate-rules';
import { checkGatePolicy, DEFAULT_DEPLOY_JOB_ID, type PolicyFinding } from './policy-checker';
import { parseWorkflow, type Workflow } from './workflow-model';

/** Absolute path of the repository root, derived from this module's location. */
export const REPO_ROOT: string = fileURLToPath(new URL('../..', import.meta.url));

/**
 * Loads and parses every workflow file under `.github/workflows`.
 *
 * @param root - Repository root to read from. Defaults to {@link REPO_ROOT}.
 * @returns Parsed workflows, sorted by path for deterministic output
 */
export function loadWorkflows(root: string = REPO_ROOT): Workflow[] {
  const dir = join(root, '.github', 'workflows');
  return readdirSync(dir)
    .filter((entry) => entry.endsWith('.yml') || entry.endsWith('.yaml'))
    .sort()
    .map((entry) => {
      const absolute = join(dir, entry);
      return parseWorkflow(relative(root, absolute), readFileSync(absolute, 'utf8'));
    });
}

function formatWorkflowSummaryLines(workflow: Workflow): string[] {
  const checkJobs = workflow.jobs.filter((job) => isCheckJob(job)).map((job) => job.id);
  const lines = [
    `  ${workflow.path}: ${workflow.jobs.length} job(s), check job(s): ${
      checkJobs.length > 0 ? checkJobs.join(', ') : '(none)'
    }`,
  ];
  const deployJob = workflow.jobs.find((job) => job.id === DEFAULT_DEPLOY_JOB_ID);
  if (deployJob) {
    lines.push(`    ${DEFAULT_DEPLOY_JOB_ID}.needs = [${deployJob.needs.join(', ')}]`);
  }
  return lines;
}

function formatFindingsLines(findings: readonly PolicyFinding[]): string[] {
  if (findings.length === 0) {
    return [
      'PASS — every check in a deploy workflow gates production; advisory checks are explicitly ' +
        'identified; and no gating step is soft-failed.',
    ];
  }
  const lines = [`FAIL — ${findings.length} violation(s):`];
  for (const finding of findings) {
    const where = finding.step ? `${finding.job} › ${finding.step}` : finding.job;
    lines.push(`  [${finding.rule}] ${finding.workflow} :: ${where}`);
    lines.push(`      ${finding.message}`);
  }
  return lines;
}

/**
 * Renders findings as a report suitable for a CI log.
 *
 * @param workflows - The workflows that were evaluated
 * @param findings - The violations found
 * @returns The report text (no trailing newline)
 */
export function formatReport(
  workflows: readonly Workflow[],
  findings: readonly PolicyFinding[],
): string {
  const lines: string[] = [
    'CI gate policy (ungated-check-job deploy gating, soft-failed-gate no soft-failed checks)',
    '',
  ];
  for (const workflow of workflows) {
    lines.push(...formatWorkflowSummaryLines(workflow));
  }
  const advisoryWorkflows = workflows
    .filter(
      (workflow) => isAdvisoryWorkflow(workflow) && workflow.jobs.some((job) => isCheckJob(job)),
    )
    .map((workflow) => workflow.path);
  if (advisoryWorkflows.length > 0) {
    lines.push(`  advisory check workflow(s): ${advisoryWorkflows.join(', ')}`);
  }
  lines.push('');
  lines.push(...formatFindingsLines(findings));
  return lines.join('\n');
}

/**
 * CLI entry point: evaluates the repository's workflows and reports the result.
 *
 * @param root - Repository root to evaluate. Defaults to {@link REPO_ROOT}.
 * @returns The process exit code — `0` when the gate holds, `1` otherwise
 */
export function runCli(root: string = REPO_ROOT): number {
  const workflows = loadWorkflows(root);
  const findings = checkGatePolicy(workflows);
  process.stdout.write(`${formatReport(workflows, findings)}\n`);
  return findings.length === 0 ? 0 : 1;
}
