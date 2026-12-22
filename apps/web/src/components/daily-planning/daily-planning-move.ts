'use client';

import type { DailyPlanSnapshot } from '@docket/planning/daily-plan-flow';
import { dismissNotice } from '@docket/ui/components';
import { useEffect, useRef, useState } from 'react';

import {
  type DeferralReason,
  type DeferrableTask,
  deferralNoticeId,
  type TaskDeferral,
  useTaskDeferral,
} from './use-task-deferral';

type PlannedTask = DailyPlanSnapshot['tasks'][number];

/** The draft a deferral changes. */
export interface PlanningMoveInput {
  readonly date: string;
  readonly confirming: boolean;
  readonly draft: DailyPlanSnapshot | null;
  readonly titleFor: (taskId: string) => string;
  readonly removeTask: (taskId: string, sourceDate?: string) => void;
  readonly restoreTask: (task: PlannedTask, sourceDate: string) => void;
  readonly setError: (error: string | null) => void;
}

/** Clear a day's Undo notices when the person leaves it, since its draft is no longer open. */
function useClearedOnLeave(date: string) {
  const offered = useRef(new Set<string>());
  useEffect(() => {
    const notices = offered.current;
    return () => {
      for (const taskId of notices) dismissNotice(deferralNoticeId(taskId));
      notices.clear();
    };
  }, [date]);
  return offered;
}

/** Defer work only after the server succeeds, preserving edits made during the request. */
export function useDailyPlanningMove(input: PlanningMoveInput) {
  const { date } = input;
  const latest = useRef(input);
  useEffect(() => {
    latest.current = input;
  }, [input]);
  const removed = useRef(new Map<string, PlannedTask>());
  const offered = useClearedOnLeave(date);
  const moving = useRef(false);
  const [deferPending, setDeferPending] = useState(false);
  const deferral = useTaskDeferral({
    date,
    onMoved: ({ taskId }) => {
      const planned = latest.current.draft?.tasks.find((entry) => entry.taskId === taskId);
      if (planned) removed.current.set(taskId, planned);
      offered.current.add(taskId);
      latest.current.removeTask(taskId, date);
    },
    onRestored: ({ taskId }) => {
      const planned = removed.current.get(taskId);
      if (planned) latest.current.restoreTask(planned, date);
    },
    onFailed: () => {
      if (latest.current.date === date)
        latest.current.setError('Could not defer this task. Your plan is unchanged.');
    },
  });
  const run = async (task: DeferrableTask, reason?: DeferralReason): Promise<void> => {
    if (moving.current || latest.current.confirming) return;
    moving.current = true;
    setDeferPending(true);
    try {
      await deferral.defer(task, reason);
    } finally {
      moving.current = false;
      setDeferPending(false);
    }
  };
  const guarded: TaskDeferral = { ...deferral, defer: run };
  return {
    deferPending,
    deferral: guarded,
    deferTask: (taskId: string, organizationId: string): Promise<void> =>
      run({ taskId, organizationId, title: latest.current.titleFor(taskId) }),
    isMovingTask: (): boolean => moving.current,
  };
}
