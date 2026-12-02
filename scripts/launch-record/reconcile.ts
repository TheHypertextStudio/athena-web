/**
 * Reconciliation of baseline requirements against slice claims, sign-off tallying, and structural gates.
 */
import type {
  DoubleClaim,
  LaunchOutcome,
  LaunchRequirement,
  LaunchSlice,
  ReconciledRequirement,
  ReconcileResult,
  Severity,
  SignOffItem,
  SignOffReason,
  SignOffReport,
  StructuralProblems,
  UnknownClaim,
} from './types';

interface ClaimAccumulator {
  readonly slices: string[];
  readonly outcomes: LaunchOutcome[];
}

/** Rank of an outcome from weakest to strongest, used to resolve a split claim. */
const OUTCOME_STRENGTH: Readonly<Record<LaunchOutcome, number>> = {
  'not-built': 0,
  fail: 1,
  unverifiable: 2,
  partial: 3,
  pass: 4,
};

/** Severity order used when sorting the sign-off report worst-first. */
const SEVERITY_ORDER: Readonly<Record<Severity, number>> = {
  'launch-blocker': 0,
  high: 1,
  medium: 2,
  low: 3,
};

/** Group every slice claim by requirement id while preserving load order. */
function collectClaims(slices: readonly LaunchSlice[]): Map<string, ClaimAccumulator> {
  const claims = new Map<string, ClaimAccumulator>();
  for (const slice of slices) {
    for (const id of slice.requirementIds) {
      const outcome = slice.outcomes[id];
      if (outcome === undefined) continue; // unreachable: parseSlice guarantees the entry
      const existing = claims.get(id);
      if (existing) {
        existing.slices.push(slice.slice);
        existing.outcomes.push(outcome);
      } else {
        claims.set(id, { slices: [slice.slice], outcomes: [outcome] });
      }
    }
  }
  return claims;
}

/** Return the index of the weakest outcome so a temporary duplicate cannot flatter the record. */
function findWeakestClaimIndex(outcomes: readonly LaunchOutcome[]): number {
  let weakestIndex = 0;
  for (let index = 1; index < outcomes.length; index += 1) {
    const candidate = outcomes[index];
    const current = outcomes[weakestIndex];
    if (
      candidate !== undefined &&
      current !== undefined &&
      OUTCOME_STRENGTH[candidate] < OUTCOME_STRENGTH[current]
    ) {
      weakestIndex = index;
    }
  }
  return weakestIndex;
}

/** Build one reconciled row for a baseline requirement. */
function buildReconciledRow(
  requirement: LaunchRequirement,
  claim: ClaimAccumulator | undefined,
): ReconciledRequirement {
  if (!claim) {
    return {
      id: requirement.id,
      area: requirement.area,
      severity: requirement.severity,
      baselineStatus: requirement.status,
      claimedBy: [],
      claimedOutcome: null,
      weakestSlice: null,
    };
  }
  const weakestIndex = findWeakestClaimIndex(claim.outcomes);
  return {
    id: requirement.id,
    area: requirement.area,
    severity: requirement.severity,
    baselineStatus: requirement.status,
    claimedBy: [...claim.slices],
    claimedOutcome: claim.outcomes[weakestIndex] ?? null,
    weakestSlice: claim.slices[weakestIndex] ?? null,
  };
}

/** Find slice claims whose ids are absent from the baseline. */
function findUnknownClaims(
  slices: readonly LaunchSlice[],
  baselineIds: ReadonlySet<string>,
): UnknownClaim[] {
  const unknownClaims: UnknownClaim[] = [];
  for (const slice of slices) {
    for (const id of slice.requirementIds) {
      if (!baselineIds.has(id)) unknownClaims.push({ id, slice: slice.slice });
    }
  }
  return unknownClaims;
}

/**
 * Reconcile slice claims against the baseline.
 *
 * @remarks
 * Every baseline id gets a row whether or not a slice claims it — an unclaimed requirement is
 * the failure mode this reconciler exists to make visible. Duplicate claims are always errors
 * with no allowlist, and the weakest-claim reduction stays in place so a duplicate cannot read
 * better than its worst claimant while it is being cleaned up.
 *
 * @param requirements - The baseline.
 * @param slices - The slice files.
 * @returns the per-requirement reconciliation plus the unclaimed / doubly-claimed / unknown sets.
 */
export function reconcile(
  requirements: readonly LaunchRequirement[],
  slices: readonly LaunchSlice[],
): ReconcileResult {
  const claims = collectClaims(slices);
  const baselineIds = new Set(requirements.map((requirement) => requirement.id));
  const rows: ReconciledRequirement[] = [];
  const unclaimed: string[] = [];
  const doublyClaimed: DoubleClaim[] = [];

  for (const requirement of requirements) {
    const claim = claims.get(requirement.id);
    if (!claim) unclaimed.push(requirement.id);
    else if (claim.slices.length > 1) {
      doublyClaimed.push({ id: requirement.id, slices: [...claim.slices] });
    }
    rows.push(buildReconciledRow(requirement, claim));
  }

  return {
    rows,
    unclaimed,
    doublyClaimed,
    unknownClaims: findUnknownClaims(slices, baselineIds),
    slices: slices.map((slice) => slice.slice),
  };
}

/**
 * Tally the requirements standing between the current state and GEN-01 sign-off.
 *
 * @remarks
 * A requirement is **open** when no slice claims it, or when the claim is anything other than
 * `pass`. Narrowing this predicate would manufacture a green sign-off, which is the exact
 * failure GEN-01 exists to prevent.
 *
 * @param result - The reconciliation to tally.
 * @returns the open items, counts by reason, and whether sign-off is clean.
 */
export function signOffReport(result: ReconcileResult): SignOffReport {
  const open: SignOffItem[] = [];
  const byReason: Record<SignOffReason, number> = {
    unclaimed: 0,
    pass: 0,
    partial: 0,
    fail: 0,
    'not-built': 0,
    unverifiable: 0,
  };

  for (const row of result.rows) {
    if (row.claimedOutcome === 'pass') continue;
    const reason: SignOffReason = row.claimedOutcome ?? 'unclaimed';
    byReason[reason] += 1;
    open.push({ id: row.id, severity: row.severity, reason });
  }

  open.sort((a, b) => {
    const bySeverity = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    return bySeverity !== 0 ? bySeverity : a.id.localeCompare(b.id);
  });

  return {
    total: result.rows.length,
    closed: result.rows.length - open.length,
    open,
    openCount: open.length,
    byReason,
    clean: open.length === 0,
  };
}

/**
 * Collect the structural problems that must never be present on the launch branch.
 *
 * @remarks
 * Deliberately excludes "unclaimed" — a requirement no slice has reached yet is the normal
 * mid-launch state and is the sign-off gate's business, not the structural gate's.
 *
 * @param result - The reconciliation to inspect.
 * @returns the double claims, unknown claims, and whether the structure is clean.
 */
export function structuralProblems(result: ReconcileResult): StructuralProblems {
  return {
    doublyClaimed: result.doublyClaimed,
    unknownClaims: result.unknownClaims,
    ok: result.doublyClaimed.length === 0 && result.unknownClaims.length === 0,
  };
}
