import { act, cleanup, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DailyPlanSnapshot } from '@docket/planning/daily-plan-flow';

const state = vi.hoisted(() => ({
  defer: vi.fn(),
  restore: undefined as DeferralModule.TaskDeferralOptions['onRestored'],
}));
vi.mock('../../src/components/daily-planning/use-task-deferral', async (original) => ({
  ...(await original<typeof DeferralModule>()),
  useTaskDeferral: (options: DeferralModule.TaskDeferralOptions): DeferralModule.TaskDeferral => {
    state.restore = options.onRestored;
    return {
      defer: async (task) => {
        try {
          await state.defer(task);
          options.onMoved(task);
        } catch {
          options.onFailed?.();
        }
      },
      deferring: false,
      reasonFor: null,
      cancelReason: vi.fn(),
    };
  },
}));
vi.mock('../../src/components/daily-planning/daily-planning-queries', () => ({
  useRenameDailyTask: () => ({ mutateAsync: vi.fn() }),
}));
import type * as DeferralModule from '../../src/components/daily-planning/use-task-deferral';
import { useDailyPlanningTasks } from '../../src/components/daily-planning/daily-planning-task-state';
import { useDailyPlanningMove } from '../../src/components/daily-planning/daily-planning-move';

const initial: DailyPlanSnapshot = {
  date: '2026-10-07',
  finishAt: '2026-10-07T17:00:00.000Z',
  mainTaskId: 'a',
  sessions: [],
  tasks: ['a', 'b'].map((taskId, sort) => ({
    taskId,
    organizationId: 'org',
    plannedMinutes: 30,
    sort,
  })),
};
function useHarness(date = initial.date, confirming = false) {
  const [draft, editDraft] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const tasks = useDailyPlanningTasks({
    date,
    timezone: 'UTC',
    draft,
    editDraft,
    setError,
    fixed: [],
    startAt: `${date}T09:00:00.000Z`,
    actual: [],
  });
  const move = useDailyPlanningMove({
    date,
    confirming,
    draft,
    titleFor: (taskId) => `Task ${taskId}`,
    removeTask: tasks.removeTask,
    restoreTask: tasks.restoreTask,
    setError,
  });
  return { draft, editDraft, error, ...move };
}
afterEach(cleanup);
beforeEach(() => {
  state.defer.mockReset();
});

describe('deferring selected work', () => {
  it('retains newer edits and additions when a deferred move finishes', async () => {
    let resolve!: () => void;
    state.defer.mockImplementation(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
    );
    const hook = renderHook(() => useHarness());
    let moving!: Promise<void>;
    act(() => {
      moving = hook.result.current.deferTask('a', 'org');
    });
    expect(hook.result.current.isMovingTask()).toBe(true);
    act(() => {
      hook.result.current.editDraft({
        ...initial,
        tasks: [
          ...initial.tasks.filter((task) => task.taskId === 'a'),
          { taskId: 'b', organizationId: 'org', plannedMinutes: 75, sort: 1 },
          { taskId: 'c', organizationId: 'org', plannedMinutes: 45, sort: 2 },
        ],
      });
    });
    await act(async () => {
      resolve();
      await moving;
    });
    expect(
      hook.result.current.draft.tasks.map(({ taskId, plannedMinutes }) => [taskId, plannedMinutes]),
    ).toEqual([
      ['b', 75],
      ['c', 45],
    ]);
    expect(hook.result.current.draft.mainTaskId).toBeNull();
    expect(hook.result.current.draft.settings?.excludedTaskIds).toContain('a');
    expect(hook.result.current.deferPending).toBe(false);
  });
  it('keeps the task and newer edits when the API fails', async () => {
    let reject!: (error: Error) => void;
    state.defer.mockImplementation(
      () =>
        new Promise<void>((_, fail) => {
          reject = fail;
        }),
    );
    const hook = renderHook(() => useHarness());
    let moving!: Promise<void>;
    act(() => {
      moving = hook.result.current.deferTask('a', 'org');
    });
    act(() => {
      hook.result.current.editDraft({ ...initial, finishAt: '2026-10-07T18:00:00.000Z' });
    });
    await act(async () => {
      reject(new Error('failure'));
      await moving;
    });
    expect(hook.result.current.draft.tasks).toEqual(initial.tasks);
    expect(hook.result.current.draft.finishAt).toBe('2026-10-07T18:00:00.000Z');
    expect(hook.result.current.error).toBe('Could not defer this task. Your plan is unchanged.');
  });
  it('does not remove work from a different date after navigation', async () => {
    let resolve!: () => void;
    state.defer.mockImplementation(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
    );
    const hook = renderHook(({ date }) => useHarness(date), {
      initialProps: { date: initial.date },
    });
    let moving!: Promise<void>;
    act(() => {
      moving = hook.result.current.deferTask('a', 'org');
    });
    act(() => {
      hook.rerender({ date: '2026-10-08' });
      hook.result.current.editDraft({ ...initial, date: '2026-10-08' });
    });
    await act(async () => {
      resolve();
      await moving;
    });
    expect(hook.result.current.draft.tasks).toEqual(initial.tasks);
    expect(hook.result.current.draft.date).toBe('2026-10-08');
  });
  it('blocks duplicate moves synchronously and blocks moves during confirmation', async () => {
    let resolve!: () => void;
    state.defer.mockImplementation(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
    );
    const hook = renderHook(() => useHarness());
    let moving!: Promise<void>;
    act(() => {
      moving = hook.result.current.deferTask('a', 'org');
      void hook.result.current.deferTask('b', 'org');
    });
    expect(state.defer).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve();
      await moving;
    });
    const confirming = renderHook(() => useHarness(initial.date, true));
    await act(async () => {
      await confirming.result.current.deferTask('a', 'org');
    });
    expect(state.defer).toHaveBeenCalledTimes(1);
  });
  it('puts the task back where it was when the person undoes it', async () => {
    state.defer.mockResolvedValue(undefined);
    const hook = renderHook(() => useHarness());
    await act(async () => {
      await hook.result.current.deferTask('a', 'org');
    });
    expect(state.defer).toHaveBeenCalledWith({
      taskId: 'a',
      organizationId: 'org',
      title: 'Task a',
    });
    expect(hook.result.current.draft.tasks.map((task) => task.taskId)).toEqual(['b']);
    act(() => {
      state.restore?.({ taskId: 'a', organizationId: 'org', title: 'Task a' });
    });
    expect(hook.result.current.draft.tasks).toEqual(initial.tasks);
    expect(hook.result.current.draft.settings?.excludedTaskIds).toEqual([]);
  });
});
