import { DailyPlanItemId } from '@docket/planning/ids';
import {
  type HubTodayOut,
  type HubTodayPlanItem,
  type HubTodaySuggestion,
} from '../../src/lib/contracts/hub';
import { OrganizationId } from '@docket/identity-access/ids';
import { TaskId } from '@docket/work/ids';
import '@testing-library/jest-dom/vitest';

import { Toaster, dismissAllNotices } from '@docket/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryKeys } from '../../src/lib/query';
import { DeferReasonDialog } from '../../src/components/daily-planning/defer-reason-dialog';
import { useTodayActions } from '../../src/app/(app)/today/use-today-actions';
import { assertDefined } from '@docket/test-utils';

const completePost = vi.hoisted(() => vi.fn());
const deferPost = vi.hoisted(() => vi.fn());
const undoDelete = vi.hoisted(() => vi.fn());
const addPlan = vi.hoisted(() => vi.fn());
const patchPlan = vi.hoisted(() => vi.fn());
const startTimer = vi.hoisted(() => vi.fn());

vi.mock('../../src/lib/api', () => ({
  api: {
    v1: {
      hub: { today: { items: { ':planItemId': { complete: { $post: completePost } } } } },
      'daily-plan': {
        ':id': { $patch: patchPlan },
        $post: addPlan,
        day: {
          ':date': {
            defer: { $post: deferPost },
            deferrals: { ':taskId': { $delete: undoDelete } },
          },
        },
      },
    },
  },
}));

vi.mock('../../src/components/time-tracking/use-timer', () => ({
  useTimerControls: () => ({ start: startTimer }),
}));

const DATE = '2026-08-13';
const ORG = OrganizationId.parse('01JQ000000000000000000000A');
const TASK_IDS: Readonly<Record<string, string>> = {
  now: '01JQ000000000000000000000B',
  after: '01JQ000000000000000000000C',
  suggested: '01JQ000000000000000000000D',
};
const PLAN_IDS: Readonly<Record<string, string>> = {
  now: '01JQ000000000000000000000E',
  after: '01JQ000000000000000000000F',
  suggested: '01JQ000000000000000000000G',
};

interface Friction {
  readonly level: 'none' | 'warn' | 'reason_required';
  readonly heavyDays: number;
}

/** What the server answers once it has moved the task to the next day, a Friday. */
function deferred(friction: Friction = { level: 'none', heavyDays: 0 }) {
  return {
    taskId: TASK_IDS['now'],
    date: DATE,
    targetDate: '2026-08-14',
    planItemId: PLAN_IDS['now'],
    friction,
  };
}

function response(body: unknown = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function item(id: string, position: number): HubTodayPlanItem {
  return {
    id: TaskId.parse(TASK_IDS[id]),
    organizationId: ORG,
    title: `Task ${id}`,
    summary: null,
    state: 'todo',
    stateType: 'unstarted',
    priority: 'medium',
    assigneeId: null,
    projectId: null,
    dueDate: null,
    planItemId: DailyPlanItemId.parse(PLAN_IDS[id]),
    planStatus: 'planned',
    sort: position * 10,
    position,
    estimateMinutes: 30,
    timeboxStartsAt: null,
    timeboxEndsAt: null,
    blocked: false,
    dependencyImpact: 0,
    reason: null,
  };
}

function today(now: HubTodayPlanItem, after: HubTodayPlanItem): HubTodayOut {
  return {
    date: DATE,
    planState: 'active',
    brief: { text: 'Your next two moves are ready.', href: null, attentionCount: 0 },
    plan: [now, after],
    focus: { now, after },
    statusCards: [],
    suggestions: [],
    calendar: [
      {
        taskId: now.id,
        organizationId: now.organizationId,
        startsAt: '2026-08-13T09:00:00.000Z',
        endsAt: '2026-08-13T09:30:00.000Z',
      },
    ],
    needsAttention: { approvals: [], blocked: [], dueToday: [], inbox: 0 },
  };
}

function setup(initial: HubTodayOut): {
  client: QueryClient;
  wrapper: (props: PropsWithChildren) => React.JSX.Element;
} {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(queryKeys.today(DATE), initial);
  return {
    client,
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        {children}
        <Toaster />
      </QueryClientProvider>
    ),
  };
}

afterEach(() => {
  dismissAllNotices();
  cleanup();
});

beforeEach(() => {
  // A notice captures the pointer to track a swipe, which jsdom does not implement.
  Element.prototype.setPointerCapture = vi.fn();
  completePost.mockReset().mockResolvedValue(response());
  deferPost.mockReset().mockResolvedValue(response(deferred()));
  undoDelete.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  addPlan.mockReset().mockResolvedValue(response());
  patchPlan.mockReset().mockResolvedValue(response());
  startTimer.mockReset().mockResolvedValue(undefined);
});

describe('useTodayActions', () => {
  it('optimistically advances focus and removes the completed calendar block', async () => {
    const now = item('now', 0);
    const after = item('after', 1);
    const { client, wrapper } = setup(today(now, after));
    const { result } = renderHook(() => useTodayActions(DATE), { wrapper });

    act(() => {
      result.current.complete(now);
    });

    await waitFor(() => {
      expect(completePost).toHaveBeenCalledWith({ param: { planItemId: now.planItemId } });
    });
    const optimistic = client.getQueryData<HubTodayOut>(queryKeys.today(DATE));
    expect(optimistic?.plan.map((entry) => entry.id)).toEqual([after.id]);
    expect(optimistic?.focus.now?.id).toBe(after.id);
    expect(optimistic?.focus.after).toBeNull();
    expect(optimistic?.calendar).toEqual([]);
  });

  it('keeps a plan active when completion leaves only blocked planned work', async () => {
    const now = item('now', 0);
    const blocked = { ...item('after', 1), blocked: true };
    const initial = today(now, blocked);
    initial.focus = { now, after: null };
    const { client, wrapper } = setup(initial);
    const { result } = renderHook(() => useTodayActions(DATE), { wrapper });

    act(() => {
      result.current.complete(now);
    });

    await waitFor(() => {
      expect(completePost).toHaveBeenCalled();
    });
    const optimistic = client.getQueryData<HubTodayOut>(queryKeys.today(DATE));
    expect(optimistic?.planState).toBe('active');
    expect(optimistic?.focus).toEqual({ now: null, after: null });
  });

  it('removes only the mutated plan row when the same task appears twice', async () => {
    const now = item('now', 0);
    const duplicate = {
      ...now,
      planItemId: item('after', 1).planItemId,
      position: 1,
      sort: 10,
      reason: null,
    };
    const initial = today(now, duplicate);
    initial.plan = [now, duplicate];
    initial.focus = { now, after: duplicate };
    const { client, wrapper } = setup(initial);
    const { result } = renderHook(() => useTodayActions(DATE), { wrapper });

    act(() => {
      result.current.complete(now);
    });

    await waitFor(() => {
      expect(completePost).toHaveBeenCalled();
    });
    const optimistic = client.getQueryData<HubTodayOut>(queryKeys.today(DATE));
    expect(optimistic?.plan).toEqual([duplicate]);
    expect(optimistic?.focus.now?.planItemId).toBe(duplicate.planItemId);
  });

  it('names the day a deferred task moved to and brings it back with Undo', async () => {
    const now = item('now', 0);
    const after = item('after', 1);
    const { client, wrapper } = setup(today(now, after));
    const { result } = renderHook(() => useTodayActions(DATE), { wrapper });

    act(() => {
      result.current.defer(now);
    });

    expect(await screen.findByText('Moved to Friday')).toBeVisible();
    expect(screen.queryByText(/30%/)).not.toBeInTheDocument();
    expect(deferPost).toHaveBeenCalledWith({
      param: { date: DATE },
      json: { taskId: now.id, organizationId: ORG },
    });
    expect(client.getQueryData<HubTodayOut>(queryKeys.today(DATE))?.focus.now?.id).toBe(after.id);

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(undoDelete).toHaveBeenCalledWith({ param: { date: DATE, taskId: now.id } });
    });
  });

  it('says so in the same notice when deferring has become a pattern', async () => {
    deferPost.mockResolvedValue(response(deferred({ level: 'warn', heavyDays: 3 })));
    const now = item('now', 0);
    const { wrapper } = setup(today(now, item('after', 1)));
    const { result } = renderHook(() => useTodayActions(DATE), { wrapper });

    act(() => {
      result.current.defer(now);
    });

    expect(
      await screen.findByText(
        "You've moved more than 30% of your plan to another day on 3 of the last 5 days.",
      ),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible();
  });

  it('asks why before moving a task the third time, then sends the reason', async () => {
    deferPost.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'about:blank',
          title: 'Give a reason to move this task again.',
          status: 409,
          code: 'defer_reason_required',
        }),
        { status: 409, headers: { 'content-type': 'application/problem+json' } },
      ),
    );
    const now = item('now', 0);
    const { client, wrapper } = setup(today(now, item('after', 1)));
    const user = userEvent.setup();
    function Harness(): React.JSX.Element {
      const actions = useTodayActions(DATE);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              actions.defer(now);
            }}
          >
            Start deferring
          </button>
          <DeferReasonDialog deferral={actions.deferral} />
        </>
      );
    }
    render(<Harness />, { wrapper });
    await user.click(screen.getByRole('button', { name: 'Start deferring' }));

    expect(await screen.findByText('Why move “Task now” again?')).toBeVisible();
    expect(client.getQueryData<HubTodayOut>(queryKeys.today(DATE))?.plan).toHaveLength(2);
    const submit = screen.getByRole('button', { name: 'Move' });
    expect(submit).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: 'Other' }));
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText('Comment on the task'), 'Waiting for the new brief');
    await user.click(submit);

    expect(await screen.findByText('Moved to Friday')).toBeVisible();
    expect(deferPost).toHaveBeenLastCalledWith({
      param: { date: DATE },
      json: {
        taskId: now.id,
        organizationId: ORG,
        reason: { kind: 'other', note: 'Waiting for the new brief' },
      },
    });
    expect(screen.queryByText('Why move “Task now” again?')).not.toBeInTheDocument();
    expect(client.getQueryData<HubTodayOut>(queryKeys.today(DATE))?.plan).toHaveLength(1);
  });

  it('promotes only the selected plan row when duplicate rows reference one task', async () => {
    const now = item('now', 0);
    const duplicate = {
      ...now,
      planItemId: item('after', 1).planItemId,
      position: 1,
      sort: 10,
      reason: null,
    };
    const initial = today(now, duplicate);
    initial.plan = [now, duplicate];
    initial.focus = { now, after: duplicate };
    const { client, wrapper } = setup(initial);
    const { result } = renderHook(() => useTodayActions(DATE), { wrapper });

    act(() => {
      result.current.promote(duplicate, now.sort);
    });

    await waitFor(() => {
      expect(patchPlan).toHaveBeenCalled();
    });
    const optimistic = client.getQueryData<HubTodayOut>(queryKeys.today(DATE));
    expect(optimistic?.focus.now?.planItemId).toBe(duplicate.planItemId);
    expect(optimistic?.plan[1]?.planItemId).toBe(now.planItemId);
  });

  it('adds a momentum suggestion before starting the shared timer', async () => {
    const now = item('now', 0);
    const after = item('after', 1);
    const { wrapper } = setup(today(now, after));
    const suggestion = {
      ...item('suggested', 2),
      estimateMinutes: 20,
      dependencyImpact: 0,
      reason: 'Fits the time left today',
    } as HubTodaySuggestion;
    const { result } = renderHook(() => useTodayActions(DATE), { wrapper });

    act(() => {
      result.current.start(suggestion);
    });

    await waitFor(() => {
      expect(startTimer).toHaveBeenCalledWith({
        taskId: suggestion.id,
        organizationId: suggestion.organizationId,
        label: suggestion.title,
      });
    });
    expect(addPlan.mock.invocationCallOrder[0]).toBeLessThan(
      assertDefined(startTimer.mock.invocationCallOrder[0]),
    );
    expect(addPlan).toHaveBeenCalledWith({
      json: {
        refOrganizationId: suggestion.organizationId,
        refTaskId: suggestion.id,
        date: DATE,
        sort: -1,
      },
    });
  });

  it('promotes After this ahead of Now with one plan write and optimistic feedback', async () => {
    const now = item('now', 4);
    const after = item('after', 5);
    const { client, wrapper } = setup(today(now, after));
    const { result } = renderHook(() => useTodayActions(DATE), { wrapper });

    act(() => {
      result.current.promote(after, now.sort);
    });

    await waitFor(() => {
      expect(patchPlan).toHaveBeenCalledWith({
        param: { id: after.planItemId },
        json: { sort: 39 },
      });
    });
    expect(client.getQueryData<HubTodayOut>(queryKeys.today(DATE))?.focus.now?.id).toBe(after.id);
  });

  it('writes a timebox through the shared Agenda mutation path', async () => {
    const now = item('now', 0);
    const after = item('after', 1);
    const { client, wrapper } = setup(today(now, after));
    const { result } = renderHook(() => useTodayActions(DATE), { wrapper });
    const startsAt = '2026-08-13T16:00:00.000Z';
    const endsAt = '2026-08-13T16:30:00.000Z';

    await act(async () => {
      await result.current.timebox(now, startsAt, endsAt);
    });

    expect(patchPlan).toHaveBeenCalledWith({
      param: { id: now.planItemId },
      json: { timeboxStartsAt: startsAt, timeboxEndsAt: endsAt },
    });
    expect(
      client.getQueryData<HubTodayOut>(queryKeys.today(DATE))?.focus.now?.timeboxStartsAt,
    ).toBe(startsAt);
  });

  it('presents a notice when the shared timer cannot start', async () => {
    startTimer.mockRejectedValueOnce(new Error('provider internals'));
    const now = item('now', 0);
    const after = item('after', 1);
    const { wrapper } = setup(today(now, after));
    const suggestion = {
      ...item('suggested', 2),
      estimateMinutes: 20,
      dependencyImpact: 0,
      reason: 'Fits the time left today',
    } as HubTodaySuggestion;
    const { result } = renderHook(() => useTodayActions(DATE), { wrapper });

    act(() => {
      result.current.start(suggestion);
    });

    const notice = await screen.findByRole('alert');
    expect(notice.textContent).not.toContain('provider internals');
  });
});
