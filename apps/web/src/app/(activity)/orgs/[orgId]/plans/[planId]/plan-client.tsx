'use client';

/**
 * `plans/[planId]/plan-client` — the planning canvas route.
 *
 * @remarks
 * The board owns a focused activity without application navigation. Contextual Athena help opens
 * only when requested, leaving the canvas available when the conversation closes.
 * Everything the route holds lives in `plan-route.ts`; this file says what renders in each state.
 */
import {
  AppBar,
  ConfirmDestructiveDialog,
  EmptyState,
  ImmersiveShell,
  useOwnPageScroll,
} from '@docket/ui/components';
import { ChevronLeft, Workflow } from '@docket/ui/icons';
import {
  Button,
  Skeleton,
  Surface,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@docket/ui/primitives';
import type { PlanDraftOut } from '@docket/work/plan-draft-contract';
import { type JSX, type ReactNode, useState } from 'react';

import { failureMessage } from '@/lib/failure-presentation';
import Link from '@/components/docket-link';
import PlanCanvasPanel from '@/components/plan-canvas/plan-canvas-panel';
import { usePlanAthena } from '@/components/plan-canvas/plan-conversation';
import { useAppLocation, useTypedRoute } from '@/lib/app-location';
import { useAppRouter } from '@/lib/interactions/navigation';
import { useArchivePlan } from '@/lib/plan-draft/defs';

import { usePlanRouteData } from './plan-route';
import { PlanActivityProvider, PlanAthenaAction } from '@/components/plan-canvas/plan-activity';
import { PageSource } from '@/components/athena/page-context';

const START_QUERY = 'athena';
const START_VALUE = 'start';

/** The way back: the plan's initiative when it has one, else the initiatives list. */
function backTarget(
  orgId: string,
  plan: PlanDraftOut | undefined,
): { href: string; label: string } {
  if (plan?.rootInitiativeId) {
    return {
      href: `/orgs/${orgId}/initiatives/${plan.rootInitiativeId}`,
      label: 'Back to initiative',
    };
  }
  return { href: `/orgs/${orgId}/initiatives`, label: 'Back to initiatives' };
}

/** The back affordance the bar carries in every state. */
function BackNavigation({
  href,
  label,
}: {
  readonly href: string;
  readonly label: string;
}): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="sm" iconOnly asChild aria-label={label}>
          <Link href={href}>
            <ChevronLeft aria-hidden="true" />
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** The page while the plan loads or could not be opened: the floating bar over a placeholder. */
function PlanRouteState({
  navigation,
  children,
}: {
  readonly navigation: ReactNode;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <Surface tone="page" shape="none" className="relative flex h-full min-h-0 w-full flex-col">
      <div className="pointer-events-none absolute inset-x-2 top-2 z-(--z-canvas-chrome)">
        <AppBar presentation="floating" aria-label="Plan" title="Plan" navigation={navigation} />
      </div>
      {children}
    </Surface>
  );
}

function PlanArchiveConfirm({
  planId,
  open,
  onOpenChange,
  onArchived,
}: {
  readonly planId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onArchived: () => void;
}): JSX.Element {
  const archive = useArchivePlan(planId);
  return (
    <ConfirmDestructiveDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) archive.reset();
        onOpenChange(next);
      }}
      title="Archive plan?"
      description="This removes the draft plan from your active planning list. Items already confirmed in your workspace remain untouched."
      confirmLabel="Archive plan"
      pending={archive.isPending}
      error={archive.error ? failureMessage(archive.error, 'Could not archive this plan.') : null}
      onConfirm={() => {
        archive.mutate(null, {
          onSuccess: () => {
            onOpenChange(false);
            onArchived();
          },
        });
      }}
    />
  );
}

/** The planning canvas for one plan. */
export default function PlanClient(): JSX.Element {
  const {
    params: { orgId, planId },
  } = useTypedRoute('/orgs/[orgId]/plans/[planId]');
  return (
    <PlanActivityProvider key={planId} orgId={orgId}>
      <ImmersiveShell>
        <PlanWorkspace orgId={orgId} planId={planId} />
      </ImmersiveShell>
    </PlanActivityProvider>
  );
}

function PlanWorkspace({ orgId, planId }: { orgId: string; planId: string }): JSX.Element {
  const router = useAppRouter();
  useOwnPageScroll();
  const { searchParams } = useAppLocation();
  const startRequested = searchParams.get(START_QUERY) === START_VALUE;
  const data = usePlanRouteData(orgId, planId);
  const [archiveOpen, setArchiveOpen] = useState(false);
  usePlanAthena(orgId, planId, data.plan, startRequested);
  const back = backTarget(orgId, data.plan);
  const navigation = <BackNavigation href={back.href} label={back.label} />;
  if (data.pending) {
    // placeholder: the saved plan canvas graph and draft metadata — unknown until the plan query resolves
    return (
      <PlanRouteState navigation={navigation}>
        <div className="relative flex-1">
          <Skeleton className="absolute inset-2 rounded-lg" />
        </div>
      </PlanRouteState>
    );
  }
  if (!data.plan) {
    return (
      <PlanRouteState navigation={navigation}>
        <div className="flex flex-1 items-center justify-center p-4">
          <EmptyState
            icon={Workflow}
            title="Couldn’t open this plan"
            body={failureMessage(data.error, 'Could not load this plan.')}
          />
        </div>
      </PlanRouteState>
    );
  }
  const onArchive =
    data.canEdit && data.plan.status !== 'archived'
      ? () => {
          setArchiveOpen(true);
        }
      : undefined;
  return (
    <Surface tone="page" shape="none" className="flex h-full min-h-0 w-full flex-col">
      {data.plan.rootInitiativeId ? (
        <PageSource type="initiative" id={data.plan.rootInitiativeId} label={data.plan.title} />
      ) : null}
      <PlanCanvasPanel
        plan={data.plan}
        orgId={orgId}
        canEdit={data.canEdit}
        ops={data.ops}
        committing={data.committing}
        onCommit={data.onCommit}
        onUndoCommit={data.onUndoCommit}
        roster={data.roster}
        remoteDiff={data.remoteDiff}
        onOpen={(href) => {
          router.push(href);
        }}
        memberOptions={data.memberOptions}
        resolveActor={data.resolveActor}
        initiativeOptions={data.initiativeOptions}
        className="min-h-0 flex-1"
        chrome={{
          title: data.plan.title,
          navigation,
          assistance: <PlanAthenaAction />,
          onArchive,
        }}
      />
      <PlanArchiveConfirm
        planId={planId}
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        onArchived={() => router.push(back.href)}
      />
    </Surface>
  );
}
