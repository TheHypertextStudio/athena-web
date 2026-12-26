'use client';

/**
 * `onboarding/step-intent` — choose a personal workspace or shared organization.
 */
import type { DocketIcon } from '@docket/ui/icons/icon-type';
import { Heart } from '@docket/ui/icons';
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

/** The three onboarding workspace forks: personal, startup/business, or nonprofit/community. */
export const INTENT_OPTIONS: readonly IntentOption[] = [
  {
    intent: 'personal',
    title: 'Just me',
    description: 'Plan, schedule, and track your own work.',
    icon: User,
  },
  {
    intent: 'startup',
    title: 'Startup or business',
    description: 'Share projects and coordinate schedules with your team.',
    icon: Users,
  },
  {
    intent: 'nonprofit',
    title: 'Nonprofit or community',
    description: 'Coordinate campaigns, programs, and chapters with your team.',
    icon: Heart,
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
