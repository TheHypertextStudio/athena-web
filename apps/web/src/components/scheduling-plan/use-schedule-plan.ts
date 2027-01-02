'use client';

/**
 * The typed data layer for the weekly plan and the daily loop.
 *
 * @remarks
 * Every read and write on these surfaces goes through this module — `apiQueryOptions` definitions
 * plus `useApiQuery`/`useApiMutation`, per `docs/engineering/specs/data-layer.md`. Nothing here
 * hand-rolls `useEffect` + `fetch`, and no component calls `api.v1.*` directly.
 *
 * The mutations all invalidate the coarse `['me','plan']` prefix rather than enumerating keys:
 * the week, the day's directive, its check-ins and its review are four views of the same day, and
 * a partial invalidation is exactly how one of them ends up disagreeing with the others.
 */
import {
  apiQueryOptions,
  queryKeys,
  STALE,
  unwrap,
  useApiMutation,
  useApiQuery,
} from '@/lib/query';
import { api } from '@/lib/api';
import type {
  CheckInResponse,
  DayCheckInOut,
  DayReviewOut,
  DayStartOut,
  DirectiveOut,
  ReconcileDisposition,
  ReviewPromptKey,
} from '@docket/planning/scheduling-directive-contract';
import type {
  SchedulingPreferencesOut,
  SchedulingPreferencesUpdate,
  WeekPlanOut,
  WorkShapeProfile,
} from '@docket/planning/scheduling-contract';
import type { UseQueryResult } from '@tanstack/react-query';
import type {
  WeeklyFocusDraft,
  WeeklyFocusOut,
  WeeklyObjectiveCheckIn,
} from '@docket/planning/weekly-focus-contract';

/** The coarse key every plan surface hangs under; one invalidation refreshes them all. */
const PLAN_PREFIX = ['me', 'plan'] as const;

/** Read the saved objectives and check-ins for one person-week. */
export function useWeeklyFocus(weekStartDate: string): UseQueryResult<WeeklyFocusOut> {
  return useApiQuery(
    apiQueryOptions<WeeklyFocusOut>(
      [...PLAN_PREFIX, 'focus', weekStartDate],
      () => api.v1['weekly-focus'].$get({ query: { weekStartDate } }),
      'Could not load your weekly focus.',
      { staleTime: STALE.volatile },
    ),
  );
}

/** Persist an editable weekly focus with a revision guard. */
export function useSaveWeeklyFocus() {
  return useApiMutation<
    WeeklyFocusOut,
    { weekStartDate: string; expectedRevision: number; draft: WeeklyFocusDraft }
  >({
    mutationFn: async (input) => {
      const res = await api.v1['weekly-focus'].draft.$put({ json: input });
      if (!res.ok) throw new Error('save failed');
      return await res.json();
    },
    failureTitle: 'Could not save your weekly focus. Reload the page and try again.',
    invalidateKeys: [PLAN_PREFIX],
  });
}

/** Accept the exact saved objective draft the person reviewed. */
export function useAcceptWeeklyFocus() {
  return useApiMutation<WeeklyFocusOut, { weekStartDate: string; expectedRevision: number }>({
    mutationFn: async (input) => {
      const res = await api.v1['weekly-focus'].acceptances.$post({ json: input });
      if (!res.ok) throw new Error('accept failed');
      return await res.json();
    },
    failureTitle: 'Could not accept your weekly focus. Reload the page and try again.',
    invalidateKeys: [PLAN_PREFIX],
  });
}

/** Record the person's own progress report for an accepted objective. */
export function useCheckInWeeklyObjective() {
  return useApiMutation<
    WeeklyFocusOut,
    {
      weekStartDate: string;
      expectedRevision: number;
      objectiveId: string;
      status: WeeklyObjectiveCheckIn['status'];
    }
  >({
    mutationFn: async (input) => {
      const res = await api.v1['weekly-focus']['check-in'].$put({ json: input });
      if (!res.ok) throw new Error('check-in failed');
      return await res.json();
    },
    failureTitle: 'Could not save your check-in. Reload the page and try again.',
    invalidateKeys: [PLAN_PREFIX],
  });
}

/** Read a generated week (or the current one when `weekStartDate` is omitted). */
export function useWeekPlan(weekStartDate: string): UseQueryResult<WeekPlanOut> {
  return useApiQuery(
    apiQueryOptions<WeekPlanOut>(
      queryKeys.scheduleWeek(weekStartDate),
      () => api.v1['schedule-week'].$get({ query: { weekStartDate } }),
      'Could not load your week.',
      { staleTime: STALE.volatile },
    ),
  );
}

/** Read the scheduling configuration — availability windows and standing commitments. */
export function useSchedulingPreferences(): UseQueryResult<SchedulingPreferencesOut> {
  return useApiQuery(
    apiQueryOptions<SchedulingPreferencesOut>(
      queryKeys.schedulePreferences(),
      () => api.v1['schedule-week'].preferences.$get(),
      'Could not load your scheduling setup.',
      { staleTime: STALE.static },
    ),
  );
}

/** Read the work-shape taxonomy so the UI never restates a constraint. */
export function useWorkShapes(): UseQueryResult<{ shapes: WorkShapeProfile[] }> {
  return useApiQuery(
    apiQueryOptions<{ shapes: WorkShapeProfile[] }>(
      queryKeys.workShapes(),
      () => api.v1['schedule-week'].shapes.$get(),
      'Could not load the kinds of time Docket plans.',
      { staleTime: STALE.static },
    ),
  );
}

/** Update the user's weekly auto-scheduling preferences (`PUT /v1/schedule-week/preferences`). */
export function useUpdateSchedulingPreferences() {
  return useApiMutation<SchedulingPreferencesOut, SchedulingPreferencesUpdate>({
    mutationFn: (json) =>
      unwrap(
        () => api.v1['schedule-week'].preferences.$put({ json }),
        'Could not save your weekly scheduling preferences.',
      ),
    invalidateKeys: [PLAN_PREFIX],
  });
}

/** Generate a week. One call, no per-item prompts. */
export function useGenerateWeek(weekStartDate: string) {
  return useApiMutation<WeekPlanOut, Record<string, never>>({
    mutationFn: async () => {
      const res = await api.v1['schedule-week'].$post({ json: { weekStartDate } });
      if (!res.ok) throw new Error('generate failed');
      return await res.json();
    },
    invalidateKeys: [PLAN_PREFIX],
  });
}

/** Preview the schedule from real availability and commitments without writing calendar blocks. */
export function usePreviewWeek(weekStartDate: string) {
  return useApiMutation<WeekPlanOut, Record<string, never>>({
    mutationFn: async () => {
      const res = await api.v1['schedule-week'].$post({
        json: { weekStartDate, dryRun: true },
      });
      if (!res.ok) throw new Error('preview failed');
      return await res.json();
    },
    failureTitle: 'Could not prepare your schedule.',
  });
}

/** Read the start-of-day handshake. */
export function useDayStart(date: string): UseQueryResult<DayStartOut> {
  return useApiQuery(
    apiQueryOptions<DayStartOut>(
      queryKeys.dayStart(date),
      () => api.v1.directive['day-start'].$get({ query: { date } }),
      "Could not load today's agenda.",
      { staleTime: STALE.volatile },
    ),
  );
}

/** Read the daily directive — posture, reason, and the gates the day is waiting on. */
export function useDirective(date: string): UseQueryResult<DirectiveOut> {
  return useApiQuery(
    apiQueryOptions<DirectiveOut>(
      queryKeys.dayDirective(date),
      () => api.v1.directive.$get({ query: { date } }),
      'Could not read how today is going.',
      { staleTime: STALE.volatile },
    ),
  );
}

/** Read the day's check-ins. */
export function useDayCheckIns(date: string): UseQueryResult<{ items: DayCheckInOut[] }> {
  return useApiQuery(
    apiQueryOptions<{ items: DayCheckInOut[] }>(
      queryKeys.dayCheckIns(date),
      () => api.v1.directive['check-ins'].$get({ query: { date } }),
      "Could not load today's check-ins.",
      { staleTime: STALE.volatile },
    ),
  );
}

/** Read the end-of-day review. */
export function useDayReview(date: string): UseQueryResult<DayReviewOut> {
  return useApiQuery(
    apiQueryOptions<DayReviewOut>(
      queryKeys.dayReview(date),
      () => api.v1.directive.review.$get({ query: { date } }),
      'Could not load your day review.',
      { staleTime: STALE.volatile },
    ),
  );
}

/** Complete the morning agenda review — the release signal, which fires exactly once. */
export function useAcknowledgeAgenda(date: string) {
  return useApiMutation<{ fired: boolean; acknowledgedAt: string | null }, Record<string, never>>({
    mutationFn: async () => {
      const res = await api.v1.directive['day-start'].acknowledge.$post({ query: { date } });
      if (!res.ok) throw new Error('acknowledge failed');
      return await res.json();
    },
    invalidateKeys: [PLAN_PREFIX],
  });
}

/**
 * Answer one of the morning's proposals — keep it on today, or move it out.
 *
 * @remarks
 * A deferral moves the block for real, which is why this invalidates the whole plan prefix: the
 * week, the day's directive and its check-ins all just changed shape.
 */
export function useDecideMorningProposal(date: string) {
  return useApiMutation<DayStartOut, { key: string; decision: 'keep' | 'defer'; deferTo?: string }>(
    {
      mutationFn: async (variables) => {
        const res = await api.v1.directive['day-start'].decide.$post({
          query: { date },
          json: {
            key: variables.key,
            decision: variables.decision,
            ...(variables.deferTo === undefined ? {} : { deferTo: variables.deferTo }),
          },
        });
        if (!res.ok) throw new Error('decide failed');
        return await res.json();
      },
      invalidateKeys: [PLAN_PREFIX],
    },
  );
}

/** Answer one check-in. */
export function useRespondToCheckIn() {
  return useApiMutation<
    { items: DayCheckInOut[] },
    { id: string; response: CheckInResponse; note?: string }
  >({
    mutationFn: async (variables) => {
      const res = await api.v1.directive['check-ins'][':id'].respond.$post({
        param: { id: variables.id },
        json: { response: variables.response, note: variables.note ?? null },
      });
      if (!res.ok) throw new Error('respond failed');
      return await res.json();
    },
    invalidateKeys: [PLAN_PREFIX],
  });
}

/** Re-cut the rest of the day around what actually happened. */
export function useReorganizeDay(date: string) {
  return useApiMutation<unknown, Record<string, never>>({
    mutationFn: async () => {
      const res = await api.v1.directive.reorganize.$post({ query: { date } });
      if (!res.ok) throw new Error('reorganize failed');
      return await res.json();
    },
    invalidateKeys: [PLAN_PREFIX],
  });
}

/** Decide what happens to one unfinished item. */
export function useDisposeReviewItem(date: string) {
  return useApiMutation<
    DayReviewOut,
    {
      key: string;
      disposition: ReconcileDisposition;
      rescheduledTo?: string | null;
      reason?: string | null;
    }
  >({
    mutationFn: async (variables) => {
      const res = await api.v1.directive.review.disposition.$post({
        query: { date },
        json: {
          key: variables.key,
          disposition: variables.disposition,
          rescheduledTo: variables.rescheduledTo ?? null,
          reason: variables.reason ?? null,
        },
      });
      if (!res.ok) throw new Error('disposition failed');
      return await res.json();
    },
    invalidateKeys: [PLAN_PREFIX],
  });
}

/** Answer one of the three fixed reflection questions. */
export function useAnswerReviewPrompt(date: string) {
  return useApiMutation<DayReviewOut, { key: ReviewPromptKey; answer: string }>({
    mutationFn: async (variables) => {
      const res = await api.v1.directive.review.answer.$post({
        query: { date },
        json: { key: variables.key, answer: variables.answer },
      });
      if (!res.ok) throw new Error('answer failed');
      return await res.json();
    },
    invalidateKeys: [PLAN_PREFIX],
  });
}

/** Confirm tomorrow's agenda — the last step, and never implicit. */
export function useConfirmTomorrow(date: string) {
  return useApiMutation<DayReviewOut, { acceptedKeys: string[] }>({
    mutationFn: async (variables) => {
      const res = await api.v1.directive.review['confirm-tomorrow'].$post({
        query: { date },
        json: { acceptedKeys: variables.acceptedKeys },
      });
      if (!res.ok) throw new Error('confirm failed');
      return await res.json();
    },
    invalidateKeys: [PLAN_PREFIX],
  });
}
