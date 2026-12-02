/**
 * Independent-verification checks (GEN-09) for parsed launch slices.
 */
import { VERIFIER_EVIDENCE_ROOTS } from '../../packages/test-utils/tests/launch-policies/launch-record-schema';

import type { LaunchSlice } from './types';

/**
 * Grade each slice's declared verification against GEN-09.
 *
 * @remarks
 * Checks the two things a parser cannot see: that every cited artifact is on disk, and that at
 * least one sits under a verifier-owned evidence root ({@link VERIFIER_EVIDENCE_ROOTS}).
 * Existence is injected so the rule can be tested against fixtures without touching disk.
 *
 * @param slices - The parsed slice files.
 * @param artifactExists - Whether a repo-root-relative path is present on disk.
 * @returns One human-readable line per problem; empty when every slice's verification holds.
 */
export function sliceVerificationProblems(
  slices: readonly LaunchSlice[],
  artifactExists: (artifact: string) => boolean,
): string[] {
  const problems: string[] = [];
  for (const slice of slices) {
    for (const artifact of slice.verifierArtifacts) {
      if (!artifactExists(artifact)) {
        problems.push(`${slice.slice} cites a verifier artifact that is not on disk: ${artifact}`);
      }
    }
    const verifierProduced = slice.verifierArtifacts.filter(
      (artifact) =>
        VERIFIER_EVIDENCE_ROOTS.some((root) => artifact.startsWith(root)) &&
        artifactExists(artifact),
    );
    if (verifierProduced.length === 0) {
      problems.push(
        `${slice.slice} cites no verifier-produced artifact; GEN-09 needs output the verifier ` +
          `generated under one of ${VERIFIER_EVIDENCE_ROOTS.join(', ')}`,
      );
    }
  }
  return problems;
}

/**
 * The slices whose verification holds, and whose `pass` claims may therefore close a requirement.
 *
 * @param slices - The parsed slice files.
 * @param artifactExists - Whether a repo-root-relative path is present on disk.
 * @returns The ids of slices with an independent verifier and a real verifier-produced artifact.
 */
export function verifiedSlices(
  slices: readonly LaunchSlice[],
  artifactExists: (artifact: string) => boolean,
): ReadonlySet<string> {
  const verified = new Set<string>();
  for (const slice of slices) {
    if (sliceVerificationProblems([slice], artifactExists).length === 0) {
      verified.add(slice.slice);
    }
  }
  return verified;
}
