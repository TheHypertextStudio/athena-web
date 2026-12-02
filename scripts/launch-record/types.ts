/**
 * Domain types, constants, and parse error definitions for the launch-record ledger.
 */

/** How a requirement is verified, per the baseline. */
export type VerifyBy =
  | 'doc-exists'
  | 'automated-test'
  | 'code-inspection'
  | 'screenshot'
  | 'manual-interaction'
  | 'api-call';

/** Requirement severity, per the baseline. */
export type Severity = 'launch-blocker' | 'high' | 'medium' | 'low';

/** The five disposition values shared by the baseline and every slice claim. */
export type LaunchOutcome = 'pass' | 'partial' | 'fail' | 'not-built' | 'unverifiable';

/** The five values a slice may record in its `outcomes` map. */
export const LAUNCH_OUTCOMES: readonly LaunchOutcome[] = [
  'pass',
  'partial',
  'fail',
  'not-built',
  'unverifiable',
];

/** A parsed frontmatter value: scalar, list, or one level of nested map. */
export type FrontmatterValue = string | readonly string[] | Readonly<Record<string, string>>;

/** One audited requirement from `docs/engineering/launch-compliance.json`. */
export interface LaunchRequirement {
  /** Stable requirement id, e.g. `GEN-01`. */
  readonly id: string;
  /** Product area the requirement belongs to. */
  readonly area: string;
  /** The requirement in plain language. */
  readonly requirement: string;
  /** The launch-plan sentence the requirement was derived from. */
  readonly sourceQuote: string;
  /** How the requirement is to be verified. */
  readonly verifyBy: VerifyBy;
  /** The literal bar the requirement must clear. */
  readonly acceptance: string;
  /** Severity assigned by the audit. */
  readonly severity: Severity;
  /** The audited baseline status at the time the baseline was captured. */
  readonly status: LaunchOutcome;
  /** The audit's evidence for {@link status}. */
  readonly evidence: string;
  /** Optional auditor commentary. */
  readonly notes?: string;
}

/** One worker's slice file: the canonical record of what that worker shipped. */
export interface LaunchSlice {
  /** Slice id; matches the file's basename. */
  readonly slice: string;
  /** Branch the slice was delivered on. */
  readonly branch: string;
  /** Requirement ids the slice claims. */
  readonly requirementIds: readonly string[];
  /** Claimed disposition per requirement id. */
  readonly outcomes: Readonly<Record<string, LaunchOutcome>>;
  /** Files the slice changed. */
  readonly filesChanged: readonly string[];
  /** The command(s) run to verify the slice, with their real output. */
  readonly verification: string;
  /**
   * The subagent that independently checked this slice. Must not be the implementer.
   *
   * @remarks
   * GEN-09 asks that "each work slice's record names the verification subagent that checked it".
   * Putting it in the slice contract makes the requirement checkable by a parser instead of by a
   * reader's goodwill.
   */
  readonly verifier: string;
  /**
   * Paths the verifier produced, relative to the repository root.
   *
   * @remarks
   * At least one must sit under a verifier-owned evidence root and exist on disk; an
   * implementer's own green test run is not an independent artifact.
   */
  readonly verifierArtifacts: readonly string[];
  /** Repo-relative path the slice was parsed from. */
  readonly sourcePath: string;
}

/** One requirement after baseline and slice claims are reconciled. */
export interface ReconciledRequirement {
  /** Requirement id. */
  readonly id: string;
  /** Product area, copied from the baseline. */
  readonly area: string;
  /** Severity, copied from the baseline. */
  readonly severity: Severity;
  /** The audited baseline status. */
  readonly baselineStatus: LaunchOutcome;
  /** Slice ids claiming this requirement, in file order. Empty when unclaimed. */
  readonly claimedBy: readonly string[];
  /**
   * The claimed disposition.
   *
   * @remarks
   * `null` when unclaimed. Should two slices ever claim one id — now a reported structural
   * error, not an allowed split — the **weakest** claim wins, so a duplicate cannot make the
   * record read better than its worst claimant while it is being cleaned up.
   */
  readonly claimedOutcome: LaunchOutcome | null;
  /**
   * The slice that produced {@link claimedOutcome}; `null` when unclaimed.
   *
   * @remarks
   * The record derives `owner`, `verifiedBy`, and `verificationArtifacts` from this slice rather
   * than from the first claimant, so the entry names whoever is actually holding the requirement
   * open.
   */
  readonly weakestSlice: string | null;
}

/** A requirement claimed by more than one slice. */
export interface DoubleClaim {
  /** The doubly-claimed requirement id. */
  readonly id: string;
  /** The slice ids claiming it. */
  readonly slices: readonly string[];
}

/** A slice claim that does not correspond to any baseline requirement. */
export interface UnknownClaim {
  /** The unrecognized requirement id. */
  readonly id: string;
  /** The slice that claimed it. */
  readonly slice: string;
}

/** The full reconciliation of baseline against slice claims. */
export interface ReconcileResult {
  /** One row per baseline requirement, in baseline order. */
  readonly rows: readonly ReconciledRequirement[];
  /** Baseline ids no slice claims. */
  readonly unclaimed: readonly string[];
  /** Ids claimed by more than one slice. Never empty-by-exemption: there is no allowlist. */
  readonly doublyClaimed: readonly DoubleClaim[];
  /** Ids claimed by a slice that the baseline does not define. */
  readonly unknownClaims: readonly UnknownClaim[];
  /** Slice ids that participated in the reconciliation, in load order. */
  readonly slices: readonly string[];
}

/** Why a requirement blocks sign-off. */
export type SignOffReason = 'unclaimed' | LaunchOutcome;

/** One requirement standing between the launch and sign-off. */
export interface SignOffItem {
  /** The requirement id. */
  readonly id: string;
  /** Severity, so the report can be read worst-first. */
  readonly severity: Severity;
  /** Why it is open. */
  readonly reason: SignOffReason;
}

/** The GEN-01 sign-off tally. */
export interface SignOffReport {
  /** Total baseline requirements considered. */
  readonly total: number;
  /** Requirements closed `pass` by exactly one slice. */
  readonly closed: number;
  /** Every open requirement, severity-ordered then id-ordered. */
  readonly open: readonly SignOffItem[];
  /** Count of {@link open}. GEN-01 requires this to be zero at sign-off. */
  readonly openCount: number;
  /** Open counts grouped by reason. */
  readonly byReason: Readonly<Record<SignOffReason, number>>;
  /** True only when {@link openCount} is zero. */
  readonly clean: boolean;
}

/** Structural problems that fail the default CLI mode. */
export interface StructuralProblems {
  /** Ids claimed by two slices without an allowlist entry. */
  readonly doublyClaimed: readonly DoubleClaim[];
  /** Ids claimed by a slice but absent from the baseline. */
  readonly unknownClaims: readonly UnknownClaim[];
  /** True when neither list has entries. */
  readonly ok: boolean;
}

/** A slice file that could not be parsed into a {@link LaunchSlice}. */
export class SliceParseError extends Error {
  /** Repo-relative path of the offending slice file. */
  readonly sourcePath: string;

  /**
   * @param sourcePath - Repo-relative path of the offending file.
   * @param message - What is wrong with the frontmatter.
   */
  constructor(sourcePath: string, message: string) {
    super(`${sourcePath}: ${message}`);
    this.name = 'SliceParseError';
    this.sourcePath = sourcePath;
  }
}
