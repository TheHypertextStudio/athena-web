'use client';

/** Focused morning planning flow, separate from the default Today page. */
import { ImmersiveShell } from '@docket/ui/components';
import { ChevronLeft } from '@docket/ui/icons';
import { useEffect, useState, type JSX } from 'react';
import { Button } from '@docket/ui/primitives';
import { FailureNotice } from '@/components/feedback';
import Link from '@/components/docket-link';
import { useOptionalResolvedAccountId } from '@/components/resolved-account';
import { dailyPlanningEntryKey, recordDailyPlanningEntry } from './automatic-daily-planning-model';

import { AddWorkStage } from './daily-planning-add';
import { ConfirmedStage } from './daily-planning-confirmed';
import {
  useDailyPlanningController,
  type ReadyPlanningController,
} from './daily-planning-controller';
import { DeferReasonDialog } from './defer-reason-dialog';
import { DailyPlanningHeader, PlanningTitleRow } from './daily-planning-header';
import { PlanningOpening } from './daily-planning-opening';
import { PlanningPanelControls, type PlanningPanels } from './daily-planning-panels';
import { PlanStage, PlanningActions } from './daily-planning-plan';
import { YesterdayStage } from './daily-planning-yesterday';

function StageView({
  plan,
  panels,
}: {
  readonly plan: ReadyPlanningController;
  readonly panels: PlanningPanels;
}): JSX.Element {
  switch (plan.stage) {
    case 'yesterday':
      return <YesterdayStage plan={plan} />;
    case 'add':
      return <AddWorkStage plan={plan} />;
    case 'confirmed':
      return <ConfirmedStage plan={plan} />;
    default:
      return <PlanStage plan={plan} panels={panels} />;
  }
}

function planningLoadFailed(controller: ReturnType<typeof useDailyPlanningController>): boolean {
  return (
    controller.preferencesError ||
    controller.dayQ.isError ||
    controller.previousQ.isError ||
    (!controller.draft && Boolean(controller.error))
  );
}

/** Enter a resumable day draft from Today, or adjust an accepted plan. */
export function DailyPlanningSurface(): JSX.Element {
  const controller = useDailyPlanningController();
  const [panels, setPanels] = useState<PlanningPanels>({ work: true, agenda: true });
  const userId = useOptionalResolvedAccountId();
  useEffect(() => {
    if (userId)
      recordDailyPlanningEntry(dailyPlanningEntryKey(userId, controller.timezone, controller.date));
  }, [userId, controller.timezone, controller.date]);
  useEffect(() => {
    document.getElementById('main-content')?.scrollTo({ top: 0 });
  }, [controller.stage]);
  if (planningLoadFailed(controller)) {
    return (
      <ImmersiveShell
        header={
          <PlanningTitleRow
            date={controller.date}
            heading={null}
            exit={
              <Button variant="ghost" asChild>
                <Link navigation="activity" href="/today">
                  <ChevronLeft aria-hidden="true" />
                  Today
                </Link>
              </Button>
            }
          />
        }
      >
        <div className="p-4 sm:p-6">
          <FailureNotice
            title="Your plan did not load."
            action={{
              label: 'Try again',
              onSelect: () => {
                controller.retryPreferences();
                void controller.dayQ.refetch();
                void controller.previousQ.refetch();
                void controller.retryInitialProposal();
              },
            }}
          />
        </div>
      </ImmersiveShell>
    );
  }
  if (controller.dayQ.isPending || controller.previousQ.isPending || !controller.draft) {
    return <PlanningOpening plan={controller} panels={panels} onPanelsChange={setPanels} />;
  }
  const plan: ReadyPlanningController = { ...controller, draft: controller.draft };
  return (
    <ImmersiveShell
      footer={
        plan.stage === 'plan' || plan.stage === 'review' ? (
          <PlanningActions plan={plan} />
        ) : undefined
      }
      header={
        <DailyPlanningHeader
          plan={plan}
          panelControls={
            plan.stage === 'plan' || plan.stage === 'review' ? (
              <PlanningPanelControls
                panels={panels}
                onChange={setPanels}
                reviewing={plan.stage === 'review'}
              />
            ) : undefined
          }
        />
      }
    >
      <div className="pb-3 sm:px-6 sm:pb-6">
        <StageView plan={plan} panels={panels} />
        <DeferReasonDialog deferral={plan.deferral} />
      </div>
    </ImmersiveShell>
  );
}
