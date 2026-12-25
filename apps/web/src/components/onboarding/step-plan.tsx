'use client';

/**
 * `onboarding/step-plan` — choose Free personal Docket or a 14-day cardless Docket Pro trial.
 */
import { formatUsdCents, PLAN_CATALOG } from '@docket/billing/catalog';
import { Check } from '@docket/ui/icons/check';
import { Text } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { SelectableCard } from './selectable-card';
import type { OnboardingPlanTier } from './types';

interface PlanOption {
  readonly tier: OnboardingPlanTier;
  readonly name: string;
  readonly headline: string;
  readonly sub: string;
  readonly features: readonly string[];
}

const FREE_PLAN = PLAN_CATALOG.docket_free;
const PRO_PLAN = PLAN_CATALOG.docket_pro;

const PLAN_OPTIONS: readonly PlanOption[] = [
  {
    tier: 'free',
    name: FREE_PLAN.name,
    headline: FREE_PLAN.priceDisplay,
    sub: 'Free forever · upgrade anytime',
    features: [
      'Daily planning & Today focus view',
      'Work schedule & time tracking',
      'Unlimited personal tasks',
    ],
  },
  {
    tier: 'pro_trial',
    name: PRO_PLAN.name,
    headline: `${String(PRO_PLAN.trialDays)}-day free trial`,
    sub: `${formatUsdCents(PRO_PLAN.monthlyPriceCents)}/mo after · no card required`,
    features: [
      'Everything in Free',
      'Live sync with Google Calendar, Tasks, Linear & Notion',
      'Athena — your built-in AI planning assistant & voice (waitlist-gated for early access)',
    ],
  },
];

/** Props for {@link StepPlan}. */
export interface StepPlanProps {
  /** Currently chosen personal plan tier. */
  readonly value: OnboardingPlanTier;
  /** Invoked when the user selects Free or the 14-day Docket Pro trial. */
  readonly onChange: (next: OnboardingPlanTier) => void;
}

/**
 * Personal plan selection screen aligned with published pricing.
 */
export function StepPlan({ value, onChange }: StepPlanProps): JSX.Element {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {PLAN_OPTIONS.map((plan) => {
        const selected = value === plan.tier;
        return (
          <SelectableCard
            key={plan.tier}
            selected={selected}
            onSelect={() => {
              onChange(plan.tier);
            }}
            title={plan.name}
            description={plan.sub}
            className="h-full justify-between"
          >
            <div className="space-y-3 pt-1">
              <Text
                as="p"
                token="title-large"
                className={selected ? 'text-primary' : 'text-on-surface'}
              >
                {plan.headline}
              </Text>
              <ul className="space-y-1.5">
                {plan.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <Check aria-hidden="true" className="text-primary mt-0.5 size-4 shrink-0" />
                    <Text as="span" token="body-medium" tone="muted">
                      {feature}
                    </Text>
                  </li>
                ))}
              </ul>
            </div>
          </SelectableCard>
        );
      })}
    </div>
  );
}
