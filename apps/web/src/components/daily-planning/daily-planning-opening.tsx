'use client';

/**
 * The planner before its first draft exists. It has the ready planner's layout, so the date, the way back and the day's
 * meetings show as soon as they are known and suggestions land without anything moving. Nothing here can change or save
 * the day.
 */
import { ActivityPanels, ImmersiveShell } from '@docket/ui/components';
import { useMediaQuery } from '@docket/ui/hooks';
import { ChevronLeft } from '@docket/ui/icons';
import { Button, Card, CardContent, Skeleton, SkeletonText } from '@docket/ui/primitives';
import type { JSX } from 'react';

import Link from '@/components/docket-link';

import { DailyAgenda } from './daily-planning-agenda';
import type { useDailyPlanningController } from './daily-planning-controller';
import {
  hasDayToReview,
  planningHeading,
  PlanningSteps,
  PlanningTitleRow,
} from './daily-planning-header';
import {
  PANEL_HEADING_CLASS,
  PlanningPanelControls,
  visiblePlanningPanels,
  type PlanningPanels,
} from './daily-planning-panels';

type Controller = ReturnType<typeof useDailyPlanningController>;

const NOTHING = (): void => undefined;
const NO_NAMES: ReadonlyMap<string, string> = new Map();

/** Show the planner at once and fill it in as the day and its suggestions arrive. */
export function PlanningOpening({
  plan,
  panels,
  onPanelsChange,
}: PlanningOpeningProps): JSX.Element {
  const wide = useMediaQuery('(min-width: 64rem)');
  const visible = visiblePlanningPanels(panels, false, wide);
  const { planLabel, heading } = planningHeading(plan);
  const planning = plan.stage === 'plan';
  return (
    <ImmersiveShell
      footer={
        planning ? (
          <Card>
            <CardContent className="flex justify-end py-3">
              <Button disabled>Review plan</Button>
            </CardContent>
          </Card>
        ) : undefined
      }
      header={
        <div className="space-y-1 sm:space-y-3">
          <PlanningTitleRow
            date={plan.date}
            heading={heading}
            exit={
              <Button variant="ghost" asChild>
                <Link navigation="activity" href="/today">
                  <ChevronLeft aria-hidden="true" />
                  Today
                </Link>
              </Button>
            }
          />
          <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 sm:min-h-8">
            <PlanningSteps
              stage={plan.stage}
              reviewLabel={plan.reviewLabel}
              planLabel={planLabel}
              hasYesterday={hasDayToReview(plan)}
              disabled
              onSelect={NOTHING}
            />
            {/* The wide screen's panel menu would close under the pointer when the draft arrives. */}
            {planning && !wide ? (
              <PlanningPanelControls panels={panels} onChange={onPanelsChange} />
            ) : null}
          </div>
        </div>
      }
    >
      <div className="pb-3 sm:px-6 sm:pb-6">
        {planning ? (
          <ActivityPanels
            showPrimary={visible.work}
            showSecondary={visible.agenda}
            primary={<WorkPlaceholder title="Work" />}
            secondary={<AgendaPreview plan={plan} />}
          />
        ) : (
          <div className="max-w-3xl px-4 sm:px-0">
            <WorkPlaceholder />
          </div>
        )}
      </div>
    </ImmersiveShell>
  );
}

interface WorkPlaceholderProps {
  readonly title?: string;
}

function WorkPlaceholder({ title }: WorkPlaceholderProps): JSX.Element {
  // placeholder: the tasks the day's first draft selects, or yesterday's, unknown until they load
  return (
    <section
      className="min-w-0 space-y-3"
      role="status"
      aria-label="Loading daily plan"
      aria-busy="true"
    >
      {title ? <h2 className={PANEL_HEADING_CLASS}>{title}</h2> : null}
      <div className="space-y-2">
        <SkeletonText className="w-24" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    </section>
  );
}

interface AgendaPreviewProps {
  readonly plan: Controller;
}

function AgendaPreview({ plan }: AgendaPreviewProps): JSX.Element {
  return (
    <section className="min-w-0 space-y-3" aria-label="Planned agenda">
      <div className="flex min-h-8 items-center">
        <h2 className={PANEL_HEADING_CLASS}>Agenda</h2>
      </div>
      {plan.dayQ.data ? (
        <DailyAgenda
          date={plan.date}
          timezone={plan.timezone}
          startAt={plan.startAt}
          workStartAt={plan.startAt}
          // No blocks and no working window until there is a draft: only the meetings show.
          draft={{ sessions: [], finishAt: plan.startAt }}
          events={plan.fixed}
          names={NO_NAMES}
          // The day is not known to be empty until its first draft arrives.
          emptyMessage=""
          onEdit={NOTHING}
          onDropTask={NOTHING}
          onAddToBlock={NOTHING}
          onChangeSession={NOTHING}
        />
      ) : (
        // placeholder: the day's meetings, unknown until the day is read
        <Skeleton className="h-[560px] w-full rounded-xl" />
      )}
    </section>
  );
}

interface PlanningOpeningProps {
  readonly plan: Controller;
  readonly panels: PlanningPanels;
  readonly onPanelsChange: (panels: PlanningPanels) => void;
}
