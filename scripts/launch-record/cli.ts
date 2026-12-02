/**
 * CLI runner for `pnpm launch:record` and `pnpm launch:record -- --sign-off`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import {
  LAUNCH_CHECKLIST_PATH,
  LAUNCH_RECORD_PATH,
  renderChecklistMarkdown,
  signOffViolations,
  type LaunchRecord,
} from '../../packages/test-utils/tests/launch-policies/launch-record-schema';

import { loadRequirements, loadSlices } from './loaders';
import { REPO_ROOT } from './paths';
import { reconcile, signOffReport, structuralProblems } from './reconcile';
import { deriveLaunchRecord } from './record';
import type { LaunchSlice, ReconcileResult, SignOffReport } from './types';
import { sliceVerificationProblems } from './verification';

/**
 * Run generated output through the repo's Prettier configuration before it is written.
 *
 * @remarks
 * Prettier is imported lazily so importing pure functions from this module in tests costs nothing.
 */
async function formatFor(contents: string, filepath: string): Promise<string> {
  const { format, resolveConfig } = await import('prettier');
  const config = await resolveConfig(filepath);
  return format(contents, { ...config, filepath });
}

/** Read the record currently on disk, if there is one. */
function readPreviousRecord(): LaunchRecord | null {
  if (!existsSync(LAUNCH_RECORD_PATH)) return null;
  return JSON.parse(readFileSync(LAUNCH_RECORD_PATH, 'utf8')) as LaunchRecord;
}

/** Whether a repo-root-relative path is present on disk. */
function artifactOnDisk(artifact: string): boolean {
  return existsSync(resolve(REPO_ROOT, artifact));
}

/** Write formatted `launch-record.json` and `launch-checklist.md` artifacts to disk. */
async function writeLaunchArtifacts(record: LaunchRecord): Promise<void> {
  mkdirSync(dirname(LAUNCH_RECORD_PATH), { recursive: true });
  writeFileSync(
    LAUNCH_RECORD_PATH,
    await formatFor(`${JSON.stringify(record, null, 2)}\n`, LAUNCH_RECORD_PATH),
    'utf8',
  );
  writeFileSync(
    LAUNCH_CHECKLIST_PATH,
    await formatFor(renderChecklistMarkdown(record), LAUNCH_CHECKLIST_PATH),
    'utf8',
  );
  console.log(`✓ wrote ${relative(REPO_ROOT, LAUNCH_RECORD_PATH)}`);
  console.log(`✓ wrote ${relative(REPO_ROOT, LAUNCH_CHECKLIST_PATH)}`);
}

/** Print the single-line summary headline from the derived record. */
function printRecordSummary(record: LaunchRecord, sliceCount: number): void {
  // `closed` counts requirements a verifier confirmed; `awaiting-verification` surfaces the gap
  // between claimed `pass` and verifier-confirmed completion.
  const closed = record.entries.filter((entry) => entry.state === 'closed').length;
  const awaiting = record.entries.filter(
    (entry) => entry.claim === 'pass' && entry.state !== 'closed',
  ).length;
  console.log(
    `requirements=${String(record.entries.length)} closed=${String(closed)} ` +
      `open=${String(record.entries.length - closed)} ` +
      `awaiting-verification=${String(awaiting)} slices=${String(sliceCount)} ` +
      `sign-off=${record.signOff ? 'granted' : 'withheld'} ` +
      `(${String(signOffViolations(record).length)} gate violations)`,
  );
}

/** Log any structural or verification problems and return whether the structural gate passed. */
function reportGateFailures(result: ReconcileResult, slices: readonly LaunchSlice[]): boolean {
  const structure = structuralProblems(result);
  for (const duplicate of structure.doublyClaimed) {
    console.error(`✗ ${duplicate.id} is claimed by ${duplicate.slices.join(' and ')}`);
  }
  for (const unknown of structure.unknownClaims) {
    console.error(`✗ ${unknown.slice} claims ${unknown.id}, which the baseline does not define`);
  }
  const verification = sliceVerificationProblems(slices, artifactOnDisk);
  for (const problem of verification) console.error(`✗ ${problem}`);
  return structure.ok && verification.length === 0;
}

/** Print the GEN-01 sign-off gate result and return the CLI exit code. */
function reportSignOffResult(report: SignOffReport): number {
  if (report.clean) {
    console.log('✓ sign-off gate clean: every requirement is closed `pass` by exactly one slice.');
    return 0;
  }
  console.error(`✗ sign-off blocked by ${String(report.openCount)} open requirement(s):`);
  for (const [reason, count] of Object.entries(report.byReason)) {
    if (count > 0) console.error(`  ${reason}: ${String(count)}`);
  }
  for (const item of report.open) {
    console.error(`  ${item.id} [${item.severity}] ${item.reason}`);
  }
  return 1;
}

/**
 * Run the launch-record CLI.
 *
 * @remarks
 * Default mode regenerates the checklist and enforces the structural gate. `--sign-off`
 * additionally enforces GEN-01's zero-open-requirements gate and prints every offending id.
 *
 * @param argv - Command-line arguments after the script name.
 * @returns the process exit code (0 on success).
 */
export async function runCli(argv: readonly string[]): Promise<number> {
  const signOff = argv.includes('--sign-off');
  const requirements = loadRequirements();
  const slices = loadSlices();
  const result = reconcile(requirements, slices);
  const report = signOffReport(result);
  const record = deriveLaunchRecord(
    requirements,
    result,
    slices,
    readPreviousRecord(),
    artifactOnDisk,
  );

  if (!signOff) await writeLaunchArtifacts(record);
  printRecordSummary(record, slices.length);

  if (!reportGateFailures(result, slices)) return 1;
  if (!signOff) return 0;

  return reportSignOffResult(report);
}
