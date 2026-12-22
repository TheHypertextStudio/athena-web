import '@testing-library/jest-dom/vitest';

import type { HubTaskItem, HubTodayPlanItem } from '../../src/lib/contracts/hub';
import { OrganizationId } from '@docket/identity-access/ids';
import { TaskId } from '@docket/work/ids';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render as renderWithTestingLibrary,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

import NeedsAttention from '../../src/components/today/needs-attention';
import { reviewSubtitle, splitReviews } from '../../src/components/today/agent-reviews';
import DayPlan from '../../src/components/today/day-plan';
import type * as DailyQueries from '../../src/components/daily-planning/daily-planning-queries';

const planningDay = vi.hoisted((): { data: unknown } => ({ data: null }));
vi.mock('../../src/components/daily-planning/daily-planning-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof DailyQueries>()),
  useDailyPlanningDay: () => planningDay,
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../src/components/time-tracking/task-timer-button', () => ({
  TaskTimerButton: ({ taskId }: { taskId: string }) => <button>Track {taskId}</button>,
}));
vi.mock('../../src/components/org-chip', () => ({
  OrgChip: ({ name }: { name: string }) => <span data-org-chip="">{name}</span>,
}));

const ORG_A = OrganizationId.parse('01JQ000000000000000000000A');
const ORG_B = OrganizationId.parse('01JQ000000000000000000000B');

function render(ui: ReactElement): ReturnType<typeof renderWithTestingLibrary> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithTestingLibrary(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

/**
 * Short, readable ids ('a1', 't2', …) padded out to a real ULID shape so they parse as branded
 * {@link TaskId}s — nothing in this file asserts on the id itself, only on title/heading text.
 */
function taskId(label: string) {
  return TaskId.parse(label.toUpperCase().padEnd(26, '0'));
}

/** {@link task}'s overrides — `id`/`organizationId` take the short unbranded labels above. */
type TaskOverrides = Omit<Partial<HubTaskItem>, 'id' | 'organizationId'> & {
  id: string;
  title: string;
  organizationId?: string;
};

function task(overrides: TaskOverrides): HubTaskItem {
  const { id, organizationId, ...rest } = overrides;
  return {
    organizationId: ORG_A,
    state: 'todo',
    stateType: 'unstarted',
    priority: null,
    assigneeId: null,
    projectId: null,
    dueDate: null,
    ...rest,
    id: taskId(id),
    ...(organizationId !== undefined
      ? { organizationId: OrganizationId.parse(organizationId) }
      : {}),
  } as HubTaskItem;
}

/** The day and timezone the page passes to the section. */
const PAGE_DAY = { date: '2026-10-06', displayTimezone: 'America/Los_Angeles' };

const orgName = (orgId: string): string => (orgId === ORG_A ? 'Acme' : 'Hope Fund');

/** {@link task} plus the accepted-plan enrichment `DayPlan` reads. */
function planItem(overrides: TaskOverrides & { sort?: number }): HubTodayPlanItem {
  const { sort = 0, ...rest } = overrides;
  return {
    ...task(rest),
    planItemId: `plan-${rest.id}`,
    planStatus: 'planned',
    sort,
    position: sort,
    estimateMinutes: null,
    timeboxStartsAt: null,
    timeboxEndsAt: null,
    blocked: false,
    dependencyImpact: 0,
    reason: 'On your plan',
  } as HubTodayPlanItem;
}

afterEach(() => {
  cleanup();
  planningDay.data = null;
});

it('routes changes to an accepted plan through the planner rather than legacy row edits', () => {
  planningDay.data = {
    accepted: { current: { snapshot: { sessions: [] } } },
    actual: [],
    agenda: { entries: [] },
  };
  const current = planItem({ id: 'c1', title: 'Current', sort: 0 });
  const after = planItem({ id: 'a1', title: 'After', sort: 1 });
  const promote = vi.fn();
  render(
    <DayPlan
      date="2026-10-06"
      plan={[current, after]}
      now={current}
      orgName={orgName}
      loading={false}
      onPromote={promote}
    />,
  );
  expect(screen.getAllByRole('link', { name: 'Adjust plan' })).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Make next' })).not.toBeInTheDocument();
  expect(promote).not.toHaveBeenCalled();
});

it('offers Adjust plan from the current task once the day is accepted', async () => {
  planningDay.data = {
    accepted: { current: { snapshot: { sessions: [] } } },
    actual: [],
    agenda: { entries: [] },
  };
  const current = planItem({ id: 'c1', title: 'Current', sort: 0 });
  render(
    <DayPlan
      date="2026-10-06"
      plan={[current]}
      now={current}
      orgName={orgName}
      loading={false}
      onComplete={vi.fn()}
      onDefer={vi.fn()}
      onTimebox={vi.fn()}
    />,
  );
  fireEvent.keyDown(screen.getByRole('button', { name: 'More actions' }), { key: 'Enter' });
  expect(await screen.findByRole('menuitem', { name: 'Adjust plan' })).toHaveAttribute(
    'href',
    `/plan/day?date=2026-10-06&task=${current.id}`,
  );
  expect(screen.queryByRole('menuitem', { name: 'Defer' })).not.toBeInTheDocument();
});

describe('NeedsAttention', () => {
  it('renders nothing at all when nothing is waiting', () => {
    const { container } = render(
      <NeedsAttention approvals={[]} blocked={[]} dueToday={[]} orgName={orgName} {...PAGE_DAY} />,
    );
    // A clear day is a short page. An empty "Needs you" heading over two empty groups would be
    // three lines of chrome announcing the absence of work.
    expect(container).toBeEmptyDOMElement();
  });

  it('puts approvals above blockers, because only one of them has an agent waiting on a human', () => {
    render(
      <NeedsAttention
        approvals={[task({ id: 'a1', title: 'Send the donor notes' })]}
        blocked={[task({ id: 'b1', title: 'Ship the rollout' })]}
        dueToday={[]}
        orgName={orgName}
        {...PAGE_DAY}
      />,
    );

    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headings[0]).toContain('Approvals');
    expect(headings[1]).toContain('Blocked');
  });

  it('shows only the group that has something in it', () => {
    render(
      <NeedsAttention
        approvals={[]}
        blocked={[task({ id: 'b1', title: 'Ship it' })]}
        dueToday={[]}
        orgName={orgName}
        {...PAGE_DAY}
      />,
    );
    expect(screen.queryByRole('heading', { name: /approval/i })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: /blocked/i })).toBeInTheDocument();
  });

  it('lists agent reviews in their own group, naming the agent and what it did', () => {
    const review = task({ id: 'r1', title: 'Summarize volunteer survey responses' });
    const approval = task({ id: 'a1', title: 'Send the donor notes' });
    const split = splitReviews(
      [review, approval],
      [
        {
          kind: 'review',
          agent: { name: 'Survey bot' },
          task: { id: review.id },
          summary: '\nGrouped 42 responses into five themes.\nDetails in the comment.',
        },
        { kind: 'question' },
      ],
    );
    render(
      <NeedsAttention
        reviews={split.reviews}
        approvals={split.approvals}
        blocked={[]}
        dueToday={[]}
        orgName={orgName}
        {...PAGE_DAY}
      />,
    );

    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(['Review1', 'Approvals1']);
    const reviews = screen.getByLabelText('Review');
    expect(reviews).toHaveTextContent('Summarize volunteer survey responses');
    expect(reviews).toHaveTextContent('Survey bot: Grouped 42 responses into five themes.');
    expect(reviews).not.toHaveTextContent('Details in the comment.');
    expect(screen.getByLabelText('Approvals')).not.toHaveTextContent('Summarize');
  });

  it('still names the agent when it left no summary', () => {
    expect(
      reviewSubtitle({
        kind: 'review',
        agent: { name: 'Survey bot' },
        task: { id: 'x' },
        summary: null,
      }),
    ).toBe('Survey bot finished this');
  });
});

describe('DayPlan', () => {
  it('renders every planned task, not a truncated few', () => {
    const plan = Array.from({ length: 7 }, (_, i) =>
      planItem({ id: `t${String(i)}`, title: `Task ${String(i)}`, sort: i }),
    );
    render(<DayPlan plan={plan} orgName={orgName} loading={false} />);

    // The section this replaces rendered `focus.now` and `focus.after` only — two of however many
    // tasks the day actually held, and none at all before a plan was accepted.
    expect(screen.getAllByRole('link')).toHaveLength(7);
  });

  it('wraps a long task title instead of cutting it without an ellipsis', () => {
    const title = 'Update the offline sync help article for the new conflict screen';
    render(
      <DayPlan plan={[planItem({ id: 't1', title, sort: 0 })]} orgName={orgName} loading={false} />,
    );
    // A textarea cannot draw an ellipsis, so `truncate` on it only ever cut the title mid-word.
    const field = screen.getByText(title, { selector: 'span, textarea' });
    expect(field).not.toHaveClass('truncate');
  });

  it('promotes the current item and does not repeat it as a row', () => {
    const now = planItem({ id: 't1', title: 'One', sort: 0 });
    render(
      <DayPlan
        plan={[now, planItem({ id: 't2', title: 'Two', sort: 1 })]}
        now={now}
        orgName={orgName}
        loading={false}
        onComplete={vi.fn()}
        onDefer={vi.fn()}
        onTimebox={vi.fn()}
      />,
    );

    expect(screen.getByRole('article', { name: 'Now: One' })).toBeInTheDocument();
    // Two plan items, one of them promoted: exactly one ordinary row remains. Scoped to the row
    // list, because the promoted card carries links of its own (its title, and "Open").
    const rows = screen.getByRole('group', { name: 'Acme' });
    expect(within(rows).getAllByRole('link')).toHaveLength(1);
    expect(within(rows).getByText('Two')).toBeInTheDocument();
  });

  it('carries the state glyph and due date the row used to drop', () => {
    render(
      <DayPlan
        plan={[
          planItem({
            id: 't1',
            title: 'Finalise the budget',
            summary: null,
            state: 'done',
            stateType: 'completed',
            dueDate: '2026-08-07',
          }),
        ]}
        orgName={orgName}
        loading={false}
      />,
    );
    expect(screen.getByText('Finalise the budget')).toBeInTheDocument();
    expect(screen.getByText(/Aug 7/)).toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open Finalise the budget details' }),
    ).toBeInTheDocument();
  });

  it('marks a blocked item so the row says why it will not move', () => {
    render(
      <DayPlan
        plan={[{ ...planItem({ id: 't1', title: 'Waiting' }), blocked: true, dependencyImpact: 3 }]}
        orgName={orgName}
        loading={false}
      />,
    );
    expect(screen.getByText(/blocked/i)).toBeInTheDocument();
    expect(screen.getByText(/unblocks 3/i)).toBeInTheDocument();
  });

  it('groups by workspace only when the day actually spans more than one', () => {
    const single = render(
      <DayPlan plan={[planItem({ id: 't1', title: 'One' })]} orgName={orgName} loading={false} />,
    );
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument();
    single.unmount();

    render(
      <DayPlan
        plan={[
          planItem({ id: 't1', title: 'One' }),
          planItem({ id: 't2', title: 'Two', organizationId: ORG_B }),
        ]}
        orgName={orgName}
        loading={false}
      />,
    );
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Acme',
      'Hope Fund',
    ]);
  });

  it('keeps its heading painted while loading rather than replacing a known word with a grey bar', () => {
    render(<DayPlan plan={[]} orgName={orgName} loading />);
    expect(screen.getByRole('heading', { level: 2, name: 'Plan' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('keeps the empty state factual while the daily planning entry owns the action', () => {
    render(<DayPlan plan={[]} orgName={orgName} loading={false} unplanned />);

    expect(screen.getByText('Your day is wide open.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Browse all tasks/i })).toHaveAttribute(
      'href',
      '/tasks',
    );
  });

  it('still shows the current task when no action handlers are supplied', () => {
    const now = planItem({ id: 't1', title: 'One', sort: 0 });
    render(
      <DayPlan
        plan={[now, planItem({ id: 't2', title: 'Two', sort: 1 })]}
        now={now}
        orgName={orgName}
        loading={false}
      />,
    );

    // Every action callback is optional, so the promoted card cannot render — the task has to fall
    // back to an ordinary row rather than vanishing while the header still counts it.
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });
});
