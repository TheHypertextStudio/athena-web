'use client';

/**
 * `onboarding/wizard-shell` — the shared full-bleed chrome wrapping sign-up and onboarding steps.
 */
import { ChevronLeft } from '@docket/ui/icons/chevron-left';
import { cn } from '@docket/ui/lib/utils';
import { Button, Surface, Text } from '@docket/ui/primitives';
import type { JSX, ReactNode } from 'react';

/** Props for {@link WizardShell}. */
export interface WizardShellProps {
  /** A stable key for the current step; changing it re-runs the body's enter animation. */
  stepKey: string;
  /** The 1-based index of the current step within {@link totalSteps}. */
  stepNumber: number;
  /** The total number of steps in the current fork (drives the progress indicator). */
  totalSteps: number;
  /** Whether the total step count is settled enough to commit to the user. */
  totalKnown?: boolean | undefined;
  /** A short label above the title (e.g. "Get started"). */
  eyebrow: string;
  /** Who or what the step is about, shown in place of the eyebrow. */
  mark?: ReactNode | undefined;
  /** The step's headline. */
  title: string;
  /** A clear explanation of the step. */
  subtitle: string;
  /** The step's open-canvas body content. */
  children: ReactNode;
  /** Optional custom left-side footer content (overrides the default Back button when given). */
  leftFooter?: ReactNode | undefined;
  /** The right-aligned footer action row (primary / secondary buttons). */
  footer: ReactNode;
  /** Invoked when the back affordance is used; omit on steps that cannot go back. */
  onBack?: (() => void) | undefined;
}

function WizardProgressBar({
  totalKnown,
  totalSteps,
  stepNumber,
  progressLabel,
}: {
  readonly totalKnown: boolean;
  readonly totalSteps: number;
  readonly stepNumber: number;
  readonly progressLabel: string;
}): JSX.Element {
  if (totalKnown) {
    return (
      <div
        className="flex gap-1.5"
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={totalSteps}
        aria-valuenow={stepNumber}
        aria-label={`Onboarding progress: step ${stepNumber} of ${totalSteps}`}
      >
        {Array.from({ length: totalSteps }, (_, i) => (
          <span
            key={i}
            aria-hidden
            className={cn(
              'h-1.5 flex-1 rounded-full transition-colors duration-300',
              i < stepNumber ? 'bg-primary' : 'bg-surface-container-high',
            )}
          />
        ))}
      </div>
    );
  }
  return (
    <div
      className="flex gap-1.5"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(90, stepNumber * 12)}
      aria-label={`Onboarding progress: ${progressLabel.toLowerCase()}`}
    >
      {Array.from({ length: Math.max(1, stepNumber) }, (_, i) => (
        <span key={i} aria-hidden className="bg-primary h-1.5 w-10 rounded-full" />
      ))}
      <span aria-hidden className="bg-surface-container-high h-1.5 flex-1 rounded-full" />
    </div>
  );
}

/** The part of {@link WizardShellProps} that says what the step is. */
type WizardHeadingProps = Pick<WizardShellProps, 'eyebrow' | 'mark' | 'title' | 'subtitle'>;

/** The step's title block. */
function WizardHeading({ eyebrow, mark, title, subtitle }: WizardHeadingProps): JSX.Element {
  return (
    <div className="mb-8 flex flex-col gap-2">
      {mark ? (
        <div className="mb-3">{mark}</div>
      ) : (
        <Text token="label-large" tone="muted">
          {eyebrow}
        </Text>
      )}
      <Text as="h1" token="headline-large" className="text-balance">
        {title}
      </Text>
      <Text as="p" token="body-large" tone="muted" className="max-w-xl text-balance">
        {subtitle}
      </Text>
    </div>
  );
}

/**
 * The full-bleed, animated frame shared across sign-up and onboarding steps.
 */
export function WizardShell({
  stepKey,
  stepNumber,
  totalSteps,
  totalKnown = true,
  eyebrow,
  mark,
  title,
  subtitle,
  children,
  leftFooter,
  footer,
  onBack,
}: WizardShellProps): JSX.Element {
  const progressLabel = totalKnown
    ? `Step ${stepNumber} of ${totalSteps}`
    : stepNumber >= 1
      ? `Step ${stepNumber}`
      : 'Getting started';

  const renderedLeftFooter =
    leftFooter ??
    (onBack ? (
      <Button type="button" variant="ghost" onClick={onBack} className="gap-1.5">
        <ChevronLeft className="size-4" />
        Back
      </Button>
    ) : (
      <span aria-hidden />
    ));

  return (
    <Surface tone="page" shape="none" as="main" className="flex min-h-screen flex-col">
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-6 pt-10 pb-12 sm:pt-14">
        <header className="mb-10 flex flex-col gap-5">
          <div className="flex items-center justify-between">
            <span
              className="text-on-surface wonk text-title-large"
              style={{ fontFamily: 'var(--font-fraunces), Georgia, serif' }}
            >
              Docket
            </span>
            <Text token="label-large" tone="muted" numeric>
              {progressLabel}
            </Text>
          </div>
          <WizardProgressBar
            totalKnown={totalKnown}
            totalSteps={totalSteps}
            stepNumber={stepNumber}
            progressLabel={progressLabel}
          />
        </header>

        <div
          key={stepKey}
          className="animate-in fade-in slide-in-from-bottom-2 flex flex-1 flex-col duration-(--dur-slow) ease-(--ease-out) motion-reduce:animate-none"
        >
          <WizardHeading eyebrow={eyebrow} mark={mark} title={title} subtitle={subtitle} />

          <div className="flex-1">{children}</div>
        </div>
      </div>

      <Surface tone="card" shape="none" as="footer" className="sticky bottom-0 w-full">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">{renderedLeftFooter}</div>
          <div className="flex flex-wrap items-center justify-end gap-3">{footer}</div>
        </div>
      </Surface>
    </Surface>
  );
}
