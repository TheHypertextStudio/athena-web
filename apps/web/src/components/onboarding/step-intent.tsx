'use client';

/**
 * `onboarding/step-intent` — choose a personal workspace or shared organization.
 */
import type { DocketIcon } from '@docket/ui/icons/icon-type';
import { User } from '@docket/ui/icons/user';
import { Users } from '@docket/ui/icons/users';
import type { JSX } from 'react';

import { SelectableCard } from './selectable-card';
import type { OnboardingIntent } from './types';

interface IntentOption {
  readonly intent: OnboardingIntent;
  readonly title: string;
  readonly description: string;
  readonly icon: DocketIcon;
}

/** The two onboarding workspace forks: personal vs. shared organization. */
export const INTENT_OPTIONS: readonly IntentOption[] = [
  {
    intent: 'personal',
    title: 'Just me',
    description: 'Plan, schedule, and track your own work.',
    icon: User,
  },
  {
    intent: 'startup',
    title: 'My team or organization',
    description: 'Share projects and coordinate schedules with other people.',
    icon: Users,
  },
];

/** Props for {@link StepIntent}. */
export interface StepIntentProps {
  /** The currently-selected intent, or `null` before a choice is made. */
  value: OnboardingIntent | null;
  /** Invoked with the chosen intent when a card is selected. */
  onChange: (intent: OnboardingIntent) => void;
}

/**
 * Step for picking personal vs. team workspace; card click selects, footer Continue commits.
 */
export function StepIntent({ value, onChange }: StepIntentProps): JSX.Element {
  return (
    <div className="grid gap-3">
      {INTENT_OPTIONS.map((option) => (
        <SelectableCard
          key={option.intent}
          selected={value === option.intent}
          onSelect={() => {
            onChange(option.intent);
          }}
          title={option.title}
          description={option.description}
          icon={option.icon}
        />
      ))}
    </div>
  );
}
