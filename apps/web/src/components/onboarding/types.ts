/**
 * `onboarding/types` — shared vocabulary for the first-run onboarding wizard.
 */
import type { OrgCreate } from '../../lib/contracts/organization';

/** The fork a new user picks on the intent screen. */
export type OnboardingIntent = Exclude<OrgCreate['intent'], undefined>;

/** Plan tier selected on the personal workspace fork. */
export type OnboardingPlanTier = 'free' | 'pro_trial';

/** Every ordered screen the onboarding orchestrator can render. */
export type OnboardingStep =
  | 'recovery'
  | 'intent'
  | 'plan'
  | 'name'
  | 'invite'
  | 'connect'
  | 'schedule'
  | 'athena'
  | 'first_plan'
  | 'passkey';
