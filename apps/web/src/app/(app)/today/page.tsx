'use client';

import { Stack } from '@docket/ui/primitives';
import { type JSX, useMemo } from 'react';

import { PartialLoadBanner } from '@/components/feedback';
import { DayRecapEntry } from '@/components/today/day-recap-entry';
import { DailyPlanningEntry } from '@/components/daily-planning/daily-planning-entry';
import { DeferReasonDialog } from '@/components/daily-planning/defer-reason-dialog';
import SuggestedTasks from '@/components/today/suggested-tasks';
import { withoutReviews, useNeedsYouItems } from '@/components/today/agent-reviews';
import NeedsAttention from '@/components/today/needs-attention';
import { MorningReview } from '@/components/today/morning-review';
import { PullFromOrgAction } from '@/components/today/pull-from-org-dialog';
import { TodayPrompt } from '@/components/today/today-prompt';
import DayPlan from '@/components/today/day-plan';
import { WorkingNow } from '@/components/today/working-now';
import ProjectStatus from '@/components/today/project-status';
import { useAthenaPanel } from '@/components/athena/athena-panel-provider';
import { useSession } from '@/lib/auth-client';

import { useTodayData } from './use-today-data';
import { useTodayActions } from './use-today-actions';

/** Today's payload, once loaded. */
type TodayPayload = NonNullable<ReturnType<typeof useTodayData>['data']>;

function showSuggestions(data: TodayPayload): boolean {
  return (
    data.planState === 'cleared' ||
    (data.planState === 'unplanned' && data.suggestions.length > 0) ||
    (data.planState === 'active' && data.focus.now === null && data.focus.after === null)
  );
}

/** The needs-attention lists Today shows, each without the tasks the plan already carries. */
interface TodayAttention {
  readonly approvals: TodayPayload['needsAttention']['approvals'];
  readonly blocked: TodayPayload['needsAttention']['blocked'];
  readonly dueToday: TodayPayload['needsAttention']['dueToday'];
}

/**
 * Derive the needs-attention lists once per payload rather than once per render: Today re-renders
 * on every query settle, timer tick and inline mutation, and fresh array identities here would
 * defeat memoisation downstream.
 */
function useTodayAttention(data: TodayPayload | null | undefined): TodayAttention {
  return useMemo(() => {
    const planned = new Set((data?.plan ?? []).map((item) => item.id));
    const needs = data?.needsAttention;
    return {
      // Approvals are NOT deduped against the plan. A plan row shows a task's blocked state and
      // its due date, so repeating those would be noise — but it says nothing about an agent
      // holding for a signature, so filtering these hid the approval with nowhere else to see it.
      approvals: needs?.approvals ?? [],
      blocked: (needs?.blocked ?? []).filter((task) => !planned.has(task.id)),
      dueToday: (needs?.dueToday ?? []).filter((task) => !planned.has(task.id)),
    };
  }, [data]);
}

/** Execution stays above the attention backlog once the caller has an active plan. */
function TodayWork({
  data,
  loading,
  orgName,
  date,
  displayTimezone,
  attention,
  actions,
  firstName,
  orgId,
  onTaskAdded,
  onPlan,
}: Pick<
  ReturnType<typeof useTodayData>,
  'data' | 'loading' | 'orgName' | 'date' | 'displayTimezone'
> & {
  readonly attention: TodayAttention;
  readonly actions: ReturnType<typeof useTodayActions>;
  readonly firstName: string | undefined;
  readonly orgId: string | null;
  readonly onTaskAdded: () => void;
  readonly onPlan: () => void;
}): JSX.Element {
  const waiting = useNeedsYouItems();
  const approvals = useMemo(
    () => withoutReviews(attention.approvals, waiting),
    [attention.approvals, waiting],
  );
  const plan = (
    <DayPlan
      plan={data?.plan ?? []}
      now={data?.focus.now ?? null}
      orgName={orgName}
      loading={loading}
      unplanned={data?.planState === 'unplanned'}
      onPlan={onPlan}
      firstName={firstName}
      orgId={orgId}
      onTaskAdded={onTaskAdded}
      completing={actions.completing}
      onComplete={actions.complete}
      onDefer={actions.defer}
      onPromote={actions.promote}
      onTimebox={(item, startsAt, endsAt) => {
        void actions.timebox(item, startsAt, endsAt);
      }}
      date={date}
      displayTimezone={displayTimezone}
    />
  );
  // Accepted execution must remain reachable above a long backlog. Approvals still appear below
  // it, including approvals for planned tasks, because a plan row cannot request a signature.
  const needsAttention = data ? (
    <NeedsAttention
      approvals={approvals}
      blocked={attention.blocked}
      dueToday={attention.dueToday}
      orgName={orgName}
      waiting={waiting}
      date={date}
      displayTimezone={displayTimezone}
    />
  ) : null;
  return data?.planState === 'active' ? (
    <>
      {plan}
      {needsAttention}
    </>
  ) : (
    <>
      {needsAttention}
      {plan}
    </>
  );
}

function useViewerFirstName(): string | undefined {
  const { data: session } = useSession();
  const first = session?.user.name.trim().split(/\s+/)[0];
  return first ?? undefined;
}

/**
 * TodayPage — the daily operating surface, with a distinct planning entry.
 *
 * @remarks
 * **At rest** it offers Plan day or Resume planning, then shows the Athena field, work that needs a
 * decision, and the Projects and Initiatives that work belongs to. An active plan opens directly
 * on Now, with Athena available in the rail and the attention backlog below execution. Inline actions
 * cover quick execution; entity links defer detailed workflows to their canonical pages.
 *
 * **Engaged**, it keeps the plan visible and reveals Athena in the shared utility rail. The rail
 * receives the workspace and draft while Today remains the execution surface. The planner lives at
 * `/plan?view=day` and returns here after confirmation.
 *
 * It is still only **one** conversation. The session rendered here is the same persistent thread
 * the ⌘J rail and `/athena` open; Today is another door onto it, not a place that grows its own.
 *
 * **What this ordering fixes.** The page previously opened on a text box, a sentence counting
 * `approvals + blocked + dueToday + inbox` into one number, and a banner advertising Athena — then
 * four status cards. It rendered *no tasks* unless a plan was already active, and even then only
 * two of them, while `plan[]`, `needsAttention.approvals`, and `.blocked` were all fetched and
 * dropped. Work now precedes portfolio, and the summed count is gone entirely: every task it
 * counted is now a row somebody can act on.
 *
 * **Not a three-pane cockpit.** `docs/core/mvp-plan.md` §8.1 specifies Plan · Calendar ·
 * Needs-Attention side by side. The calendar pane is gone because the shell's agenda rail renders
 * the same day on every route, and the remaining two read better stacked in one column than split
 * into panes that each get a third of the width.
 */
function RestingTodayActions({
  data,
  activeOrgId,
  orgName,
  date,
  displayTimezone,
  railVisible,
  onRefetch,
}: {
  readonly data: TodayPayload | null;
  readonly activeOrgId: string | null;
  readonly orgName: (orgId: string) => string;
  readonly date: string;
  readonly displayTimezone: string;
  readonly railVisible: boolean;
  readonly onRefetch: () => void;
}): JSX.Element | null {
  if (data?.planState === 'active') return null;
  const plan = data?.plan ?? [];
  return (
    <div className="flex flex-col gap-3">
      <TodayPrompt
        orgId={activeOrgId}
        orgLabel={activeOrgId ? orgName(activeOrgId) : 'your workspace'}
        onCaptured={onRefetch}
        captureOnly={railVisible}
      />
      <PullFromOrgAction
        date={date}
        displayTimezone={displayTimezone}
        plannedTaskIds={plan.map((item) => item.id)}
        nextSort={Math.max(-1, ...plan.map((item) => item.sort)) + 1}
        onAdded={onRefetch}
      />
    </div>
  );
}

/** The Today page: what needs attention, the day's plan, and a place to add to it. */
export default function TodayPage(): JSX.Element {
  const { data, loading, error, refetch, orgName, heading, activeOrgId, date, displayTimezone } =
    useTodayData();
  const firstName = useViewerFirstName();
  const actions = useTodayActions(date);
  const { openAthena, railVisible } = useAthenaPanel();
  const attention = useTodayAttention(data);

  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col gap-10 px-5 pt-10 pb-20 @2xl:px-8 @2xl:pt-14">
      <Stack gap={1} className="shrink-0">
        <h1 aria-label="Today" className="text-on-surface text-title-large">
          Today
        </h1>
        <p className="text-on-surface-variant text-body-medium">{heading}</p>
      </Stack>

      <DailyPlanningEntry date={date} />

      <RestingTodayActions
        data={data}
        activeOrgId={activeOrgId}
        orgName={orgName}
        date={date}
        displayTimezone={displayTimezone}
        railVisible={railVisible}
        onRefetch={refetch}
      />

      <MorningReview onChanged={refetch} />

      {error ? (
        <PartialLoadBanner title="Today did not load" onRetry={refetch}>
          {error}
        </PartialLoadBanner>
      ) : null}

      <TodayWork
        data={data}
        loading={loading}
        orgName={orgName}
        date={date}
        displayTimezone={displayTimezone}
        attention={attention}
        actions={actions}
        firstName={firstName}
        orgId={activeOrgId}
        onTaskAdded={refetch}
        onPlan={() => {
          if (!activeOrgId) return;
          openAthena(
            { workspaceId: activeOrgId, workspaceName: orgName(activeOrgId) },
            'Plan today',
          );
        }}
      />

      <DeferReasonDialog deferral={actions.deferral} />

      <WorkingNow orgName={orgName} />

      <ProjectStatus cards={data?.statusCards ?? []} orgName={orgName} />

      {data && showSuggestions(data) ? (
        <SuggestedTasks
          suggestions={data.suggestions}
          orgName={orgName}
          blockedPlan={data.planState === 'active'}
          unplanned={data.planState === 'unplanned'}
          onAdd={actions.add}
          onStart={actions.start}
          busy={actions.suggestionBusy}
        />
      ) : null}

      {/* Last, and only from mid-afternoon: this is the one backward-looking thing on a
            forward-looking page, so it must not open the day on the past. */}
      {/* No date: which day it is now is the server's to say, from the Hub timezone. The browser's
            clock disagrees whenever somebody travels, and asking for its today from a zone behind
            it asks for a day that has not happened. */}
      <DayRecapEntry />
    </div>
  );
}
