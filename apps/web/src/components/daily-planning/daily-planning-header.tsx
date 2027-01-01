'use client';

/** Date, stage and save state above the focused flow. */
import { InlineBanner } from '@docket/ui/components';
import { Button } from '@docket/ui/primitives';
import { ChevronLeft } from '@docket/ui/icons';
import { addDays } from '@docket/planning/zoned-time';
import { formatDay } from '@/components/date-picker';
import { PageHeader, PageHeading, PageTitle } from '@/components/views/page-layout';
import type { JSX, ReactNode } from 'react';

import type { ReadyPlanningController, Stage } from './daily-planning-controller';

const HEADINGS = {
  add: 'Add work',
  review: 'Review plan',
} as const;

interface PlanningStepsProps {
  readonly stage: Stage;
  readonly reviewLabel: string;
  readonly planLabel: string;
  readonly hasYesterday: boolean;
  readonly disabled: boolean;
  readonly onSelect: (step: Stage) => void;
}

/** The numbered stages of the flow; disabled until there is a draft to move between them. */
export function PlanningSteps({
  stage,
  reviewLabel,
  planLabel,
  hasYesterday,
  disabled,
  onSelect,
}: PlanningStepsProps): JSX.Element | null {
  if (stage === 'confirmed' || stage === 'add') return null;
  const compactLabels = {
    yesterday: reviewLabel === 'Review today' ? 'Today' : 'Yesterday',
    plan: 'Plan',
    review: 'Review',
  };
  return (
    <nav aria-label="Planning steps">
      <ol className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {(
          [
            ...(hasYesterday ? ([['yesterday', reviewLabel]] as const) : []),
            ['plan', planLabel],
            ['review', 'Review plan'],
          ] as const
        ).map(([step, label], index) => (
          <li key={step}>
            <Button
              disabled={disabled}
              size="sm"
              variant="link"
              className={`min-h-10 min-w-10 px-1 sm:min-h-8 ${stage === step ? 'text-on-surface' : 'text-on-surface-variant'}`}
              aria-label={label}
              aria-current={stage === step ? 'step' : undefined}
              onClick={() => {
                onSelect(step);
              }}
            >
              <span
                aria-hidden="true"
                className="text-on-surface-variant text-label-medium tabular-nums"
              >
                {index + 1}.
              </span>
              <span
                className={
                  stage === step
                    ? 'decoration-primary underline decoration-2 underline-offset-8'
                    : ''
                }
              >
                <span className="hidden sm:inline">{label}</span>
                <span className="sm:hidden">{compactLabels[step]}</span>
              </span>
            </Button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Whether the day before left anything to review, once both days have been read. */
export function hasDayToReview(
  plan: Pick<ReadyPlanningController, 'dayReview' | 'dayQ' | 'previousQ'>,
): boolean {
  return (
    plan.dayReview ||
    (plan.dayQ.data?.carryover.length ?? 0) +
      (plan.previousQ.data?.tasks.length ?? 0) +
      (plan.previousQ.data?.actual.length ?? 0) >
      0
  );
}

/** The heading for the current stage, and the name of the planning step for this date. */
export function planningHeading(
  plan: Pick<
    ReadyPlanningController,
    'date' | 'timezone' | 'stage' | 'wasAdjustment' | 'reviewLabel'
  >,
) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: plan.timezone });
  const planLabel =
    plan.date === today
      ? 'Plan today'
      : plan.date === addDays(today, 1)
        ? 'Plan tomorrow'
        : 'Plan day';
  const heading =
    plan.stage === 'confirmed'
      ? plan.wasAdjustment
        ? 'Plan updated'
        : 'Your plan is set'
      : plan.stage === 'plan'
        ? planLabel
        : plan.stage === 'yesterday'
          ? plan.reviewLabel
          : HEADINGS[plan.stage];
  return { planLabel, heading };
}

interface PlanningTitleRowProps {
  readonly date: string;
  readonly heading: string;
  readonly exit: ReactNode;
}

/** The date, the stage heading and the way back to Today. */
export function PlanningTitleRow({ date, heading, exit }: PlanningTitleRowProps): JSX.Element {
  return (
    <PageHeader className="items-center">
      <PageHeading>
        <p className="text-on-surface-variant text-label-large">
          {formatDay(date, { weekday: 'long', month: 'long', day: 'numeric' })}
        </p>
        <PageTitle className="text-title-large sm:text-headline-small">{heading}</PageTitle>
      </PageHeading>
      {exit}
    </PageHeader>
  );
}

function RecoveryControls({
  plan,
}: {
  readonly plan: ReadyPlanningController;
}): JSX.Element | null {
  if (!plan.savedDraftReview && !plan.error) return null;
  return (
    <fieldset
      disabled={plan.confirming || plan.deferPending}
      aria-busy={plan.confirming}
      className="min-w-0 space-y-3 border-0 p-0"
    >
      {plan.savedDraftReview ? (
        <InlineBanner
          tone="info"
          title={`Saved plan: ${plan.savedDraftReview.draft.tasks.length} tasks and ${plan.savedDraftReview.draft.sessions.length} blocks. Applying it replaces the edits shown here.`}
          action={{
            label: 'Use saved plan',
            onSelect: () => {
              if (!plan.confirming && !plan.isMovingTask()) void plan.applySavedDraft();
            },
          }}
        />
      ) : null}
      {plan.error ? (
        <InlineBanner
          tone="critical"
          title={plan.error}
          action={{
            label: plan.conflict ? 'Review saved plan' : 'Retry',
            onSelect: () => {
              if (plan.confirming || plan.isMovingTask()) return;
              if (plan.conflict) void plan.reviewSavedDraft();
              else void plan.persist(plan.draft, plan.stage, plan.revision).catch(() => undefined);
            },
          }}
        />
      ) : null}
    </fieldset>
  );
}

/** Render the current planning stage and a safe exit back to Today. */
export function DailyPlanningHeader({
  plan,
  panelControls,
}: {
  readonly plan: ReadyPlanningController;
  readonly panelControls?: ReactNode;
}): JSX.Element {
  const { planLabel, heading } = planningHeading(plan);
  return (
    <div className="space-y-1 sm:space-y-3">
      <PlanningTitleRow
        date={plan.date}
        heading={heading}
        exit={
          <Button
            variant="ghost"
            disabled={plan.confirming || plan.deferPending}
            onClick={() => {
              if (plan.isMovingTask()) return;
              void (async () => {
                if (plan.stage !== 'confirmed') {
                  try {
                    await plan.persist(plan.draft, plan.stage, plan.revision);
                  } catch {
                    return;
                  }
                }
                if (plan.isCurrentDate()) window.location.assign('/today');
              })();
            }}
          >
            <ChevronLeft aria-hidden="true" />
            Today
          </Button>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PlanningSteps
          stage={plan.stage}
          reviewLabel={plan.reviewLabel}
          planLabel={planLabel}
          hasYesterday={hasDayToReview(plan)}
          disabled={plan.confirming || plan.deferPending}
          onSelect={(step) => {
            void plan.go(step);
          }}
        />
        {panelControls}
      </div>
      <RecoveryControls plan={plan} />
    </div>
  );
}
