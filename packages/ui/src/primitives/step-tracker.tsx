/**
 * `@docket/ui` — StepTracker primitive: the numbered stages of a flow that takes several steps.
 *
 * @remarks
 * A dialog or page that walks the person through stages shows where they stand with this tracker
 * instead of drawing its own. Each stage is a numbered marker and a short label naming the stage
 * ("Prompt", "Reply", "Review"), never a command; the description beside the tracker says what to
 * do. Stages behind the current one show a check, the current one a filled number, and the rest
 * an outlined number. The current stage carries `aria-current="step"`, and finished stages say so
 * to assistive technology, which cannot see the check.
 *
 * The tracker carries its own vertical padding, so it sits in a {@link DialogHeader} between the
 * title and the description with the room a stage row needs and no spacing override. It stays one
 * row: when it is narrower than 24rem, as in a dialog on a phone, only the current stage shows its
 * label, and the others keep theirs for assistive technology.
 *
 * @example
 * ```tsx
 * <DialogHeader>
 *   <DialogTitle>Import from a chatbot</DialogTitle>
 *   <StepTracker aria-label="Import steps" steps={['Prompt', 'Reply', 'Review']} current={1} />
 *   <DialogDescription>Copy the chatbot’s reply and paste it here.</DialogDescription>
 * </DialogHeader>
 * ```
 */
import type * as React from 'react';

import { Check } from '../icons';
import { cn } from '../lib/utils';
import { Text } from './text';

/** Props for {@link StepTracker}. */
export interface StepTrackerProps {
  /** The stage labels, in order. Name each stage; say what to do in the description instead. */
  readonly steps: readonly string[];
  /** The index in {@link StepTrackerProps.steps} of the stage the person is on. */
  readonly current: number;
  /** What the stages are of, for assistive technology ("Import steps"). */
  readonly 'aria-label': string;
  /** Extra classes merged onto the list. */
  readonly className?: string;
}

/** Where one stage stands relative to the current one. */
type StageState = 'done' | 'current' | 'upcoming';

const MARKER_TONE: Record<StageState, string> = {
  done: 'bg-primary text-on-primary',
  current: 'bg-primary text-on-primary',
  upcoming: 'bg-surface-container-highest text-on-surface-variant',
};

/**
 * The numbered stages of a flow, with the current one marked.
 *
 * @param props - The {@link StepTrackerProps}.
 * @returns the rendered stage list.
 */
export function StepTracker({
  steps,
  current,
  'aria-label': ariaLabel,
  className,
}: StepTrackerProps): React.JSX.Element {
  return (
    <ol
      aria-label={ariaLabel}
      className={cn('@container/steps flex items-center gap-2 py-1.5', className)}
    >
      {steps.map((label, index) => {
        const state: StageState =
          index < current ? 'done' : index === current ? 'current' : 'upcoming';
        return (
          <li
            key={label}
            className="flex items-center gap-2"
            aria-current={state === 'current' ? 'step' : undefined}
          >
            {index > 0 ? <span aria-hidden="true" className="bg-outline-variant h-px w-6" /> : null}
            <span
              aria-hidden="true"
              className={cn(
                'inline-flex size-6 shrink-0 items-center justify-center rounded-full [&>svg]:size-4',
                MARKER_TONE[state],
              )}
            >
              {state === 'done' ? (
                <Check />
              ) : (
                <Text token="label-medium" tone="inherit">
                  {index + 1}
                </Text>
              )}
            </span>
            <Text
              token="label-large"
              tone={state === 'current' ? 'default' : 'muted'}
              className={state === 'current' ? undefined : '@max-sm/steps:sr-only'}
            >
              {label}
              {state === 'done' ? <span className="sr-only">, done</span> : null}
            </Text>
          </li>
        );
      })}
    </ol>
  );
}
