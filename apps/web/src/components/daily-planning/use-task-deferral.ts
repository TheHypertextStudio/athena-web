'use client';

/**
 * `daily-planning/use-task-deferral` — defer a planned task to the next workday with room.
 *
 * @remarks
 * Docket picks the day, so the notice names it and offers Undo. When the same task has been
 * deferred twice before, the server asks for a reason instead of moving it: the task stays where
 * it is and {@link TaskDeferral.reasonFor} holds it until the person answers or cancels.
 */
import { DEFAULT_DEFERRAL_THRESHOLDS } from '@docket/planning/deferral';
import { notify } from '@docket/ui/components';
import { addDays } from '@docket/planning/zoned-time';
import { useState } from 'react';

import { presentFailure } from '@/components/feedback/failure-toast';
import { api } from '@/lib/api';
import { formatCalendarDate } from '@/lib/format-date';
import { UserFacingError } from '@/lib/problem';
import { queryKeys, unwrap, useApiMutation } from '@/lib/query';

/** The task being deferred. */
export interface DeferrableTask {
  readonly taskId: string;
  readonly organizationId: string;
  readonly title: string;
}

/** Why a task is moving again; `other` needs a comment. */
export type DeferralReason =
  | { readonly kind: 'blocked' | 'not_important' | 'needs_info'; readonly note?: string }
  | { readonly kind: 'other'; readonly note: string };

/** What the page does with its own copy of the day. */
export interface TaskDeferralOptions {
  /** The day tasks are deferred from. */
  readonly date: string;
  readonly onMoved: (task: DeferrableTask) => void;
  readonly onRestored?: (task: DeferrableTask) => void;
  /** Present a failure in the page. A notice shows it when this is left out. */
  readonly onFailed?: () => void;
}

/** The deferral controls for one day. */
export interface TaskDeferral {
  /** Move a task, resolving once it has moved, needs a reason, or failed. */
  readonly defer: (task: DeferrableTask, reason?: DeferralReason) => Promise<void>;
  readonly deferring: boolean;
  /** The task waiting for a reason. */
  readonly reasonFor: DeferrableTask | null;
  readonly cancelReason: () => void;
}

/** The notice for one task, so a second deferral replaces the first and a page can clear it. */
export function deferralNoticeId(taskId: string): string {
  return `task-deferred:${taskId}`;
}

/**
 * Name the day a task moved to: a weekday within the coming week, else the date.
 *
 * @param targetDate - The local `YYYY-MM-DD` it moved to.
 * @param from - The local `YYYY-MM-DD` it left.
 */
export function deferredDayName(targetDate: string, from: string): string {
  const near = targetDate < addDays(from, 7);
  const day = formatCalendarDate(
    targetDate,
    near ? { weekday: 'long' } : { weekday: 'long', month: 'long', day: 'numeric' },
  );
  return day ?? targetDate;
}

/** One request: the task, and why once the person has said. */
interface DeferInput {
  readonly task: DeferrableTask;
  readonly reason?: DeferralReason;
}

/** The cached reads a deferral changes. */
function keysFor(date: string) {
  return [queryKeys.dailyPlanningDay(date), queryKeys.today(date), queryKeys.dailyPlan(date)];
}

/** Bring a deferred task back to its day. */
function useUndoDeferral(options: TaskDeferralOptions) {
  return useApiMutation({
    mutationFn: ({ taskId }: DeferrableTask) =>
      unwrap(
        () =>
          api.v1['daily-plan'].day[':date'].deferrals[':taskId'].$delete({
            param: { date: options.date, taskId },
          }),
        'Could not bring that task back.',
      ),
    onSuccess: (_data, task) => options.onRestored?.(task),
    invalidateKeys: keysFor(options.date),
    failureTitle: 'Could not bring that task back.',
  });
}

/** Bind deferral to one day of the person's plan. */
export function useTaskDeferral(options: TaskDeferralOptions): TaskDeferral {
  const { date } = options;
  const [reasonFor, setReasonFor] = useState<DeferrableTask | null>(null);
  const undo = useUndoDeferral(options);
  const move = useApiMutation({
    mutationFn: ({ task, reason }: DeferInput) =>
      unwrap(
        () =>
          api.v1['daily-plan'].day[':date'].defer.$post({
            param: { date },
            json: {
              taskId: task.taskId,
              organizationId: task.organizationId,
              ...(reason ? { reason } : {}),
            },
          }),
        'Could not defer that task.',
      ),
    invalidateKeys: keysFor(date),
    failure: 'silent',
  });

  const defer = async (task: DeferrableTask, reason?: DeferralReason): Promise<void> => {
    try {
      const { targetDate, friction } = await move.mutateAsync({
        task,
        ...(reason ? { reason } : {}),
      });
      setReasonFor(null);
      options.onMoved(task);
      const sharePercent = Math.round(DEFAULT_DEFERRAL_THRESHOLDS.heavyDayShare * 100);
      notify({
        title: `Moved to ${deferredDayName(targetDate, date)}`,
        detail:
          friction.level === 'warn'
            ? `You've deferred more than ${String(sharePercent)}% of your plan on ${String(friction.heavyDays)} of the last ${String(DEFAULT_DEFERRAL_THRESHOLDS.windowDays)} days.`
            : undefined,
        // A reason is already posted on the task by now, so there is nothing clean to undo.
        action: reason
          ? undefined
          : {
              label: 'Undo',
              onSelect: () => {
                undo.mutate(task);
              },
            },
        dedupeKey: deferralNoticeId(task.taskId),
      });
    } catch (error) {
      if (error instanceof UserFacingError && error.code === 'defer_reason_required') {
        setReasonFor(task);
      } else if (options.onFailed) {
        options.onFailed();
      } else {
        presentFailure(error, 'Could not defer that task.', {
          retry: () => void defer(task, reason),
        });
      }
    }
  };

  return {
    defer,
    deferring: move.isPending,
    reasonFor,
    cancelReason: () => {
      setReasonFor(null);
    },
  };
}
