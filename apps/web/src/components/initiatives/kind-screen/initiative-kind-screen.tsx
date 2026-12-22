'use client';

/**
 * The top of an Initiative's Overview when its template gives that kind of work a screen.
 *
 * @remarks
 * The template version says what the target date is called and which amount matters. The dates and
 * amounts belong to the Initiative, so changing the template changes the words and never the data.
 */
import type { InitiativeDetail } from '@docket/work/initiative-contract';
import type { WorkGoal, WorkMeasure, WorkScreen } from '@docket/work/work-screen-contract';
import { RowProgress } from '@docket/ui/components';
import { Button } from '@docket/ui/primitives';
import type { JSX, ReactNode } from 'react';

import { formatPlanningDate } from '@/components/initiatives/format-date';
import { isoDateOf } from '@/lib/format-date';
import { todayISODate } from '@/lib/today';

import { GoalEditor } from './goal-editor';
import { daysUntil, describeDaysUntil, formatAmount, goalPace } from './goal-pace';

/** Props for {@link InitiativeKindFacts}. */
export interface InitiativeKindFactsProps {
  readonly screen: WorkScreen;
  readonly initiative: Pick<
    InitiativeDetail,
    'targetDate' | 'targetDateResolution' | 'targetDateFiscalYearStartMonth' | 'goal'
  >;
  readonly canEdit: boolean;
  /** Open the Initiative's own target-date picker. */
  readonly onEditDate: () => void;
  readonly onSaveGoal: (goal: WorkGoal) => void;
}

/** Props for {@link Fact}. */
interface FactProps {
  readonly label: string;
  readonly value: ReactNode;
  readonly detail?: ReactNode;
}

function Fact({ label, value, detail }: FactProps): JSX.Element {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
      <h2 className="text-on-surface-variant text-title-small">{label}</h2>
      {value}
      {detail}
    </div>
  );
}

/** Props for {@link GoalFact}. */
interface GoalFactProps {
  readonly measure: WorkMeasure;
  readonly goal: WorkGoal | null;
  readonly days: number | null;
  readonly canEdit: boolean;
  readonly onSave: (goal: WorkGoal) => void;
}

/** Say what is left, and the weekly amount that reaches the goal when there is time to spread it. */
function describePace(measure: WorkMeasure, goal: WorkGoal, days: number | null): string {
  const pace = goalPace(goal, days);
  const amount = (value: number): string => formatAmount(value, measure.format, goal.currency);
  if (pace.remaining === 0) return 'Goal reached';
  if (pace.perWeek === null) return `${amount(pace.remaining)} to go`;
  return `${amount(pace.remaining)} to go, or ${amount(pace.perWeek)} a week`;
}

function GoalFact({ measure, goal, days, canEdit, onSave }: GoalFactProps): JSX.Element {
  if (goal === null)
    return (
      <Fact
        label={measure.label}
        value={
          canEdit ? (
            <GoalEditor measure={measure} goal={null} onSave={onSave}>
              <Button type="button" variant="secondary">
                Set goal
              </Button>
            </GoalEditor>
          ) : (
            <p className="text-on-surface text-body-large">No goal set</p>
          )
        }
      />
    );
  const text = `${formatAmount(goal.current, measure.format, goal.currency)} of ${formatAmount(goal.target, measure.format, goal.currency)}`;
  return (
    <Fact
      label={measure.label}
      value={<p className="text-on-surface text-title-large tabular-nums">{text}</p>}
      detail={
        <>
          <RowProgress
            value={goalPace(goal, days).percent}
            label={`${measure.label} toward the goal`}
            className="bg-surface-container-highest my-1 w-full max-w-sm"
          />
          <p className="text-on-surface-variant text-body-medium tabular-nums">
            {describePace(measure, goal, days)}
          </p>
          {canEdit ? (
            <GoalEditor measure={measure} goal={goal} onSave={onSave}>
              <Button type="button" variant="secondary" className="no-print mt-1">
                Update amount
              </Button>
            </GoalEditor>
          ) : null}
        </>
      }
    />
  );
}

/** Show the date that matters and, for kinds that have one, the amount against its goal. */
export function InitiativeKindFacts({
  screen,
  initiative,
  canEdit,
  onEditDate,
  onSaveGoal,
}: InitiativeKindFactsProps): JSX.Element {
  const date = isoDateOf(initiative.targetDate);
  const days = date === null ? null : daysUntil(date, todayISODate());
  const written = formatPlanningDate(
    date,
    initiative.targetDateResolution,
    initiative.targetDateFiscalYearStartMonth,
  );
  return (
    <div className="flex flex-col gap-6 sm:flex-row sm:gap-8">
      <Fact
        label={screen.dateLabel}
        value={
          written === null ? (
            canEdit ? (
              <Button type="button" variant="secondary" onClick={onEditDate}>
                Set {screen.dateLabel.toLowerCase()}
              </Button>
            ) : (
              <p className="text-on-surface text-body-large">Not set</p>
            )
          ) : (
            <p className="text-on-surface text-title-large">{written}</p>
          )
        }
        detail={
          days === null ? null : (
            <p className="text-on-surface-variant text-body-medium tabular-nums">
              {describeDaysUntil(days)}
            </p>
          )
        }
      />
      {screen.measure === null ? null : (
        <GoalFact
          measure={screen.measure}
          goal={initiative.goal ?? null}
          days={days}
          canEdit={canEdit}
          onSave={onSaveGoal}
        />
      )}
    </div>
  );
}
