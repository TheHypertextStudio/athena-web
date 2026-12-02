/**
 * `pnpm launch:record` — the launch ledger. One tool, one answer.
 *
 * @remarks
 * Reconciles worker slice claims under `docs/engineering/launch/slices/` against the audited
 * baseline in `docs/engineering/launch-compliance.json`, writes `launch-record.json` and
 * `launch-checklist.md`, and enforces the structural and GEN-01 (`--sign-off`) gates.
 *
 * @see `docs/engineering/launch/README.md` for the slice-file contract and regeneration steps.
 */
import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { runCli } from './launch-record/cli';

export { runCli } from './launch-record/cli';
export { loadRequirements, loadSlices } from './launch-record/loaders';
export { BASELINE_PATH, REPO_ROOT, SLICES_DIR } from './launch-record/paths';
export { reconcile, signOffReport, structuralProblems } from './launch-record/reconcile';
export { deriveLaunchRecord, stateForClaim } from './launch-record/record';
export { parseFrontmatterBlock, parseSlice } from './launch-record/slice-parser';
export {
  LAUNCH_OUTCOMES,
  SliceParseError,
  type DoubleClaim,
  type LaunchOutcome,
  type LaunchRequirement,
  type LaunchSlice,
  type ReconciledRequirement,
  type ReconcileResult,
  type Severity,
  type SignOffItem,
  type SignOffReason,
  type SignOffReport,
  type StructuralProblems,
  type UnknownClaim,
  type VerifyBy,
} from './launch-record/types';
export { sliceVerificationProblems, verifiedSlices } from './launch-record/verification';

/* v8 ignore start -- CLI process boundary; the exported functions above carry the coverage. */
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = await runCli(process.argv.slice(2));
}
/* v8 ignore stop */
