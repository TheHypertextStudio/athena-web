/**
 * Behavior tests for {@link ProjectTasksTab} — the project Tasks tab's lens choice and assignee
 * resolution.
 *
 * @remarks
 * The milestone list and the graph are replaced by stubs: the list stub renders each task's
 * resolved assignee name, which is the value this tab is responsible for, and the graph stub only
 * marks that the graph lens is mounted.
 */
import { assertDefined } from '@docket/test-utils';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MilestoneTask } from '../../../src/components/project-detail/milestone-tasks';

const { membersGet, agentsGet, tasksPost, taskPatch } = vi.hoisted(() => ({
  membersGet: vi.fn(),
  agentsGet: vi.fn(),
  tasksPost: vi.fn(),
  taskPatch: vi.fn(),
}));

vi.mock('../../../src/lib/api', () => ({
  api: {
    v1: {
      orgs: {
        ':orgId': {
          members: { $get: membersGet },
          agents: { $get: agentsGet },
          tasks: {
            $post: tasksPost,
            ':id': { $patch: taskPatch },
          },
        },
      },
    },
  },
}));

vi.mock('../../../src/components/active-org', () => ({
  useOptionalActiveOrg: () => ({ defaultTeamId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }),
}));

vi.mock('../../../src/lib/interactions/navigation', () => ({
  useAppRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('../../../src/components/canvas/task-graph-panel', () => ({
  default: () => <div data-testid="task-graph" />,
}));

interface StubResolvedActor {
  readonly name: string;
}

interface StubListProps {
  readonly tasks: readonly MilestoneTask[];
  readonly resolveActor: (actorId: string | null | undefined) => StubResolvedActor;
  readonly canEdit: boolean;
  readonly onCreate: () => void;
  readonly onQuickAdd: (title: string) => Promise<void>;
  readonly onRename: (taskId: string, title: string) => void;
}

vi.mock('../../../src/components/project-detail/milestone-tasks', () => ({
  MilestoneTasks: ({
    tasks,
    resolveActor,
    canEdit,
    onCreate,
    onQuickAdd,
    onRename,
  }: StubListProps) => (
    <div data-testid="task-list" data-can-edit={String(canEdit)}>
      <button type="button" onClick={onCreate}>
        Add task with details
      </button>
      <button
        type="button"
        onClick={() => {
          void onQuickAdd('Quick task');
        }}
      >
        Quick add
      </button>
      <button
        type="button"
        onClick={() => {
          onRename('task-1', 'Renamed task');
        }}
      >
        Rename
      </button>
      <ul>
        {tasks.map(({ task }) => (
          <li key={task.id} data-testid="task-row">
            {resolveActor(task.assigneeId).name}
          </li>
        ))}
      </ul>
    </div>
  ),
}));

import {
  ProjectTasksTab,
  resolveProjectActor,
} from '../../../src/components/project-detail/project-tasks-tab';

afterEach(cleanup);

/** A `Response`-like stub whose `ok`/`status`/`json()` `unwrap` reads. */
function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

const VIEWER = { actorId: 'actor-viewer', displayName: 'Robin Park' };

function task(id: string, assigneeId: string | null): MilestoneTask {
  return {
    task: { id, title: id, assigneeId } as unknown as MilestoneTask['task'],
    milestoneId: null,
  };
}

function renderTab(children: ReactNode): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}

describe('ProjectTasksTab', () => {
  it('names the signed-in person on a task assigned to them', async () => {
    membersGet.mockResolvedValue(jsonResponse({ items: [VIEWER] }));
    agentsGet.mockResolvedValue(jsonResponse({ items: [] }));

    renderTab(
      <ProjectTasksTab
        orgId="org-1"
        projectId="project-1"
        tasks={[task('task-1', VIEWER.actorId)]}
        milestones={[]}
        workFailure={null}
        onOpenTask={() => undefined}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('task-row')).toHaveTextContent(VIEWER.displayName);
    });
  });

  it('shows one lens at a time, starting with the list', async () => {
    membersGet.mockResolvedValue(jsonResponse({ items: [VIEWER] }));
    agentsGet.mockResolvedValue(jsonResponse({ items: [] }));

    renderTab(
      <ProjectTasksTab
        orgId="org-1"
        projectId="project-1"
        tasks={[task('task-1', null)]}
        milestones={[]}
        workFailure={null}
        onOpenTask={() => undefined}
      />,
    );

    expect(screen.getByTestId('task-list')).toBeInTheDocument();
    expect(screen.queryByTestId('task-graph')).not.toBeInTheDocument();

    const tabs = screen.getAllByRole('radio');
    expect(tabs).toHaveLength(2);
    fireEvent.click(assertDefined(tabs[1]));

    await waitFor(() => {
      expect(screen.getByTestId('task-graph')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('task-list')).not.toBeInTheDocument();
  });

  it('forwards canEdit, quick-add, inline rename, and create modal trigger when editable', async () => {
    membersGet.mockResolvedValue(jsonResponse({ items: [VIEWER] }));
    agentsGet.mockResolvedValue(jsonResponse({ items: [] }));
    tasksPost.mockResolvedValue(jsonResponse({ id: 'task-new', title: 'Quick task' }));
    taskPatch.mockResolvedValue(jsonResponse({ id: 'task-1', title: 'Renamed task' }));
    const onCreateTask = vi.fn();

    renderTab(
      <ProjectTasksTab
        orgId="org-1"
        projectId="01ARZ3NDEKTSV4RRFFQ69G5FBW"
        tasks={[task('task-1', null)]}
        milestones={[]}
        workFailure={null}
        canEdit
        onCreateTask={onCreateTask}
        onOpenTask={() => undefined}
      />,
    );

    expect(screen.getByTestId('task-list')).toHaveAttribute('data-can-edit', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Add task with details' }));
    expect(onCreateTask).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    await waitFor(() => {
      expect(tasksPost).toHaveBeenCalledWith({
        param: { orgId: 'org-1' },
        json: {
          title: 'Quick task',
          teamId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
          priority: 'none',
          projectId: '01ARZ3NDEKTSV4RRFFQ69G5FBW',
        },
      });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() => {
      expect(taskPatch).toHaveBeenCalledWith({
        param: { orgId: 'org-1', id: 'task-1' },
        json: { title: 'Renamed task' },
      });
    });
  });
});

describe('resolveProjectActor', () => {
  const agent = { actorId: 'actor-agent' };

  it('resolves members by display name and agents by kind', () => {
    const input = { members: [VIEWER], agents: [agent] };
    expect(resolveProjectActor(input, VIEWER.actorId)).toEqual({
      name: VIEWER.displayName,
      kind: 'human',
    });
    expect(resolveProjectActor(input, agent.actorId).kind).toBe('agent');
  });

  it('keeps an unresolved id distinct from a pending roster', () => {
    const pending = resolveProjectActor({ members: undefined, agents: [] }, 'actor-other');
    const missing = resolveProjectActor({ members: [VIEWER], agents: [] }, 'actor-other');
    expect(pending.name).not.toBe(missing.name);
    expect(missing.name).toContain('actor-');
  });
});
