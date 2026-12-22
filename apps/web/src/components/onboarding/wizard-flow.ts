/**
 * Pure step-sequence and navigation helpers for {@link OnboardingPage}.
 */
import type { OnboardingIntent, OnboardingPlanTier, OnboardingStep } from './types';

const PERSONAL_FREE_STEPS: readonly OnboardingStep[] = [
  'recovery',
  'intent',
  'plan',
  'schedule',
  'first_plan',
];

const PERSONAL_PRO_STEPS: readonly OnboardingStep[] = [
  'recovery',
  'intent',
  'plan',
  'connect',
  'schedule',
  'athena',
  'first_plan',
];

const TEAM_STEPS: readonly OnboardingStep[] = [
  'recovery',
  'intent',
  'name',
  'invite',
  'connect',
  'schedule',
  'athena',
  'first_plan',
];

/** Ordered onboarding steps for the active fork and passkey enrollment flag. */
export function resolveOnboardingSteps(
  intent: OnboardingIntent | null,
  planTier: OnboardingPlanTier,
  needsPasskey: boolean,
): readonly OnboardingStep[] {
  let base: readonly OnboardingStep[];
  if (intent === 'personal' || intent === null) {
    base = planTier === 'pro_trial' ? PERSONAL_PRO_STEPS : PERSONAL_FREE_STEPS;
  } else {
    base = TEAM_STEPS;
  }
  return needsPasskey ? [...base, 'passkey'] : base;
}

/**
 * Onboarding steps for someone who arrived through an invitation.
 *
 * @remarks
 * The workspace, its plan and its team already exist, so only the steps that keep them able to sign
 * back in remain.
 */
export function resolveInvitedSteps(needsPasskey: boolean): readonly OnboardingStep[] {
  return needsPasskey ? ['recovery', 'passkey'] : ['recovery'];
}

/** Whether the user has settled their fork so total step count can be displayed accurately. */
export function isStepTotalKnown(step: OnboardingStep, intent: OnboardingIntent | null): boolean {
  if (intent === null || step === 'recovery' || step === 'intent') return false;
  if (intent === 'personal' && step === 'plan') return false;
  return true;
}

/** First step where the workspace exists and cannot be un-created via Back navigation. */
const PRE_ORG_STEPS = new Set<OnboardingStep>(['recovery', 'intent', 'plan', 'name']);

/** Resolve the preceding step allowed for Back navigation, or `undefined` to hide Back. */
export function previousStepFor(
  steps: readonly OnboardingStep[],
  stepIndex: number,
  orgCreated: boolean,
): OnboardingStep | undefined {
  const prev = steps[stepIndex - 1];
  if (!prev) return undefined;
  if (orgCreated && PRE_ORG_STEPS.has(prev)) return undefined;
  return prev;
}

/** Parameters describing the current onboarding footer state. */
export interface PrimaryCtaParams {
  readonly step: OnboardingStep;
  readonly pending: boolean;
  readonly recoverySaved: boolean;
  readonly inviteCount: number;
  readonly mirroredTotal: number;
  readonly scheduleEditing: boolean;
  readonly starterCount: number;
}

const CTA_LABEL_RESOLVERS: Record<OnboardingStep, (p: PrimaryCtaParams) => string> = {
  recovery: (p) => (p.recoverySaved ? 'Continue' : 'I saved these codes'),
  intent: () => 'Continue',
  plan: () => 'Continue',
  athena: () => 'Continue',
  name: () => 'Create workspace',
  passkey: () => 'Add a passkey',
  invite: (p) =>
    p.inviteCount > 0
      ? `Send ${p.inviteCount} invite${p.inviteCount === 1 ? '' : 's'}`
      : 'Skip for now',
  connect: (p) => (p.mirroredTotal > 0 ? `Continue with ${p.mirroredTotal} items` : 'Skip for now'),
  schedule: (p) => (p.scheduleEditing ? 'Save schedule' : 'Looks good'),
  first_plan: (p) =>
    p.starterCount > 0 || p.mirroredTotal > 0 ? 'Enter your workspace' : 'Enter Today',
};

const PENDING_CTA_LABELS: Partial<Record<OnboardingStep, string>> = {
  // Only an invited person waits here: this is their last step before the workspace opens.
  recovery: 'Joining…',
  plan: 'Setting things up…',
  name: 'Setting things up…',
  invite: 'Sending invites…',
  schedule: 'Saving schedule…',
  athena: 'Finishing up…',
  first_plan: 'Finishing up…',
  passkey: 'Adding your passkey…',
};

/** Label for the primary footer action on the active onboarding step. */
export function primaryButtonLabel(p: PrimaryCtaParams): string {
  if (p.pending) return PENDING_CTA_LABELS[p.step] ?? 'Saving…';
  return CTA_LABEL_RESOLVERS[p.step](p);
}
