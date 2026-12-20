/** Definition of a two-line homepage headline variant. */
export interface HeroVariant {
  readonly id: string;
  readonly lines: readonly [string, string];
  readonly title: string;
  readonly weight?: number;
}

/** Configuration for a sticky cookie-backed headline A/B test. */
export interface HeadlineExperiment {
  readonly id: string;
  readonly cookieName: string;
  readonly queryParam: string;
  readonly targetId: string;
  readonly defaultVariantId: string;
  readonly variants: readonly HeroVariant[];
}

/** Origin of the active variant selection for a request or page view. */
export type AssignmentSource = 'query' | 'bot' | 'cookie' | 'assigned';

/** Resolved variant assignment along with logging and cookie instructions. */
export interface AssignmentResult {
  readonly variant: HeroVariant;
  readonly source: AssignmentSource;
  readonly isNew: boolean;
  readonly shouldLog: boolean;
  readonly setCookie: boolean;
}

/** Conversion event kinds emitted from the marketing client beacon. */
export type ExperimentEventKind = 'cta_click' | 'nav_intent';

/** Payload posted to `/api/exp` when a visitor clicks a CTA or visits an intent page. */
export interface ExperimentBeaconPayload {
  readonly experiment: string;
  readonly variant: string;
  readonly event: ExperimentEventKind;
  readonly target: string;
  readonly path: string;
}
