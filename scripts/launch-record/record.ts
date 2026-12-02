/**
 * Derives the machine-readable `launch-record.json` payload from reconciled slice claims.
 */
import {
  buildLaunchRecord,
  type ComplianceRequirement,
  type LaunchEntryState,
  type LaunchRecord,
  type LaunchRecordEntry,
} from '../../packages/test-utils/tests/launch-policies/launch-record-schema';

import type {
  LaunchOutcome,
  LaunchRequirement,
  LaunchSlice,
  ReconciledRequirement,
  ReconcileResult,
} from './types';
import { verifiedSlices } from './verification';

/**
 * The record state a claim earns, given whether its slice was independently verified.
 *
 * @remarks
 * This is the single writer of `state`. A `pass` that no independent verifier has checked stops
 * at `in-progress` so a requirement cannot reach `closed` without a verifier-produced artifact.
 *
 * @param outcome - The weakest slice claim, or `null` when no slice claims the requirement.
 * @param sliceVerified - Whether the claiming slice's verification holds.
 * @returns The state the record must record.
 */
export function stateForClaim(
  outcome: LaunchOutcome | null,
  sliceVerified: boolean,
): LaunchEntryState {
  if (outcome === null) return 'not-started';
  if (outcome === 'unverifiable') return 'blocked';
  if (outcome === 'pass' && sliceVerified) return 'closed';
  return 'in-progress';
}

/** Compute the derived fields for a single launch-record entry. */
function deriveRecordEntry(
  entry: LaunchRecordEntry,
  row: ReconciledRequirement | undefined,
  bySlice: ReadonlyMap<string, LaunchSlice>,
  verified: ReadonlySet<string>,
): LaunchRecordEntry {
  const owningSlice = row?.weakestSlice ?? null;
  if (owningSlice === null) {
    return {
      ...entry,
      owner: 'unassigned',
      claim: '',
      state: 'not-started',
      verifiedBy: '',
      verificationArtifacts: [],
      blockedReason: null,
    };
  }
  const slice = bySlice.get(owningSlice);
  const outcome = row?.claimedOutcome ?? null;
  const state = stateForClaim(outcome, verified.has(owningSlice));
  return {
    ...entry,
    owner: owningSlice,
    claim: outcome ?? '',
    state,
    verifiedBy: slice?.verifier ?? '',
    verificationArtifacts: [...(slice?.verifierArtifacts ?? [])],
    blockedReason: state === 'blocked' ? entry.blockedReason : null,
  };
}

/**
 * Project the baseline and the slice files into the launch record.
 *
 * @remarks
 * `owner`, `claim`, `state`, `verifiedBy`, and `verificationArtifacts` are computed here on every
 * run and overwrite whatever the previous record held. Human-authored fields (`evidence`,
 * `worklogAnchor`, `blockedReason`, `signOff`, `externalSystems`, `questions`) carry across.
 *
 * @param requirements - The audited baseline, in file order.
 * @param result - The reconciliation of that baseline against the slice files.
 * @param slices - The parsed slice files, for verifier attribution.
 * @param previous - The record currently on disk, or `null` on first generation.
 * @param artifactExists - Whether a repo-root-relative path is present on disk.
 * @returns A record whose entries correspond one-to-one with `requirements`.
 */
export function deriveLaunchRecord(
  requirements: readonly LaunchRequirement[],
  result: ReconcileResult,
  slices: readonly LaunchSlice[],
  previous: LaunchRecord | null,
  artifactExists: (artifact: string) => boolean,
): LaunchRecord {
  // `notes` is optional in the reconciler's view and required in the record schema's;
  // normalizing here keeps both type declarations honest instead of casting past them.
  const base = buildLaunchRecord(
    requirements.map((requirement): ComplianceRequirement => ({
      ...requirement,
      notes: requirement.notes ?? '',
    })),
    previous,
  );
  const rows = new Map(result.rows.map((row) => [row.id, row]));
  const bySlice = new Map(slices.map((slice) => [slice.slice, slice]));
  const verified = verifiedSlices(slices, artifactExists);

  const entries: LaunchRecordEntry[] = base.entries.map((entry) =>
    deriveRecordEntry(entry, rows.get(entry.id), bySlice, verified),
  );

  return { ...base, entries };
}
