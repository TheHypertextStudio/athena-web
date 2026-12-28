/** Helper types for `initiatives-detail.test.ts`. */

/** Breakdown of direct child counts on an initiative detail payload. */
export interface DetailChildMix {
  programs: number;
  projects: number;
}

/** Health distribution counts on an initiative detail payload. */
export interface DetailDistribution {
  onTrack: number;
  atRisk: number;
  offTrack: number;
  unknown: number;
}
