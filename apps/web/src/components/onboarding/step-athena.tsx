'use client';

/**
 * `onboarding/step-athena` — introduce Athena's capabilities, then choose an autonomy level.
 */
import type { AthenaApprovalMode } from '@docket/planning/hub-preferences-contract';
import { Calendar, Sparkles, Shield } from '@docket/ui/icons';
import type { DocketIcon } from '@docket/ui/icons/icon-type';
import { Text } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { SelectableCard } from './selectable-card';

interface AthenaCapability {
  readonly icon: DocketIcon;
  readonly text: string;
}

const ATHENA_CAPABILITIES: readonly AthenaCapability[] = [
  {
    icon: Calendar,
    text: 'Drafts a realistic daily plan around your meetings and work hours',
  },
  {
    icon: Sparkles,
    text: 'Turns rough notes and imported issues into concrete tasks',
  },
  {
    icon: Shield,
    text: 'Always stays within the permission level you pick below',
  },
];

interface AthenaModeOption {
  readonly mode: AthenaApprovalMode;
  readonly title: string;
  readonly description: string;
}

const ATHENA_MODES: readonly AthenaModeOption[] = [
  {
    mode: 'suggest_only',
    title: 'Suggest only',
    description: 'Athena proposes plans and waits for you to apply them.',
  },
  {
    mode: 'ask_before_acting',
    title: 'Ask before acting (Recommended)',
    description: 'Athena prepares updates and checks with you before applying them.',
  },
  {
    mode: 'routine_autonomy',
    title: 'Act on routine work',
    description: 'Athena automatically schedules routine tasks and updates your plan.',
  },
];

/** Props for {@link StepAthena}. */
export interface StepAthenaProps {
  /** Selected Athena approval policy. */
  readonly value: AthenaApprovalMode;
  /** Invoked when the user chooses an approval policy. */
  readonly onChange: (next: AthenaApprovalMode) => void;
}

/**
 * Meet Athena step: explains what Athena is and does before asking the user to pick its
 * approval mode.
 */
export function StepAthena({ value, onChange }: StepAthenaProps): JSX.Element {
  return (
    <div className="space-y-6">
      <ul className="space-y-2.5" aria-label="What Athena does">
        {ATHENA_CAPABILITIES.map((cap) => (
          <li key={cap.text} className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="bg-primary-container text-on-primary-container mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-lg"
            >
              <cap.icon className="size-3.5" />
            </span>
            <Text as="span" token="body-medium" className="text-on-surface">
              {cap.text}
            </Text>
          </li>
        ))}
      </ul>

      <div
        className="space-y-3"
        role="radiogroup"
        aria-label="How much should Athena do on its own?"
      >
        <Text as="p" token="title-small">
          How much should Athena do on its own?
        </Text>
        <div className="grid gap-3">
          {ATHENA_MODES.map((option) => (
            <SelectableCard
              key={option.mode}
              selected={value === option.mode}
              onSelect={() => {
                onChange(option.mode);
              }}
              title={option.title}
              description={option.description}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
