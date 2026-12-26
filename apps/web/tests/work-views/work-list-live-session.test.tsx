import '@testing-library/jest-dom/vitest';

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { EntityTable } from '@docket/ui/components';
import { TaskViewDefinition, TaskViewRow } from '@docket/work/work-view-contract';

import {
  buildWorkListColumns,
  WORK_ROSTER_ROW_HEIGHT,
} from '../../src/components/work-views/work-list-columns';
import {
  type ListMembership,
  workListMembershipKey,
} from '../../src/components/work-views/work-list-groups';

const ORG_ID = '01ARZ3NDEKTSV4RRFFQ69G5FA0';
const TEAM_ID = '01ARZ3NDEKTSV4RRFFQ69G5FB0';

const definition = TaskViewDefinition.parse({
  version: 2,
  target: 'task',
  filter: null,
  arrangement: { groupBy: null, subGroupBy: null, orderBy: [] },
  presentation: {
    layout: 'list',
    properties: ['status'],
    density: 'compact',
    showEmptyGroups: false,
  },
});

interface TaskLiveSessionFixture {
  readonly id: string;
  readonly status: 'awaiting_approval' | 'running';
}

function makeTaskRow(id: string, title: string, liveSession: TaskLiveSessionFixture | null) {
  return TaskViewRow.parse({
    target: 'task',
    organizationId: ORG_ID,
    id,
    title,
    status: 'todo',
    priority: 'medium',
    assignee: null,
    sourcePeople: [],
    delegate: null,
    team: TEAM_ID,
    project: null,
    program: null,
    cycle: null,
    milestone: null,
    parent: null,
    labels: [],
    creator: null,
    startDate: null,
    dueDate: null,
    createdAt: '2026-08-23T00:00:00.000Z',
    updatedAt: '2026-08-23T00:00:00.000Z',
    estimate: null,
    estimateMinutes: null,
    blocked: false,
    blocking: false,
    unfiled: false,
    archived: false,
    manualRank: 'a0',
    isContext: false,
    liveSession,
  });
}

describe('work-list live session pill', () => {
  it('renders a sibling LiveSessionPill when a task row carries a liveSession and omits it when null', () => {
    const activeRow = makeTaskRow('01ARZ3NDEKTSV4RRFFQ69G5FC1', 'Agent task', {
      id: 'sess-1',
      status: 'awaiting_approval',
    });
    const idleRow = makeTaskRow('01ARZ3NDEKTSV4RRFFQ69G5FC2', 'Human task', null);
    const memberships: ListMembership<'task'>[] = [
      { key: workListMembershipKey([], activeRow.id), path: [], row: activeRow },
      { key: workListMembershipKey([], idleRow.id), path: [], row: idleRow },
    ];
    const columns = buildWorkListColumns({
      target: 'task',
      definition,
      selectedIds: new Set(),
      selectionActive: false,
      isWritable: () => true,
      onToggleSelection: vi.fn(),
      statusOf: (key) => ({ key, name: 'Todo', category: 'unstarted' }),
      positions: new Map(),
      rowHeight: WORK_ROSTER_ROW_HEIGHT.compact,
    });

    render(
      <EntityTable
        aria-label="Tasks"
        columns={columns}
        rows={memberships}
        getRowKey={({ key }) => key}
      />,
    );

    const pill = screen.getByRole('link', { name: 'Awaiting your approval' });
    expect(pill).toHaveTextContent('Needs approval');
    expect(pill).toHaveAttribute('href', `/orgs/${ORG_ID}/tasks/${activeRow.id}`);
    expect(pill.closest('a')?.parentElement?.querySelectorAll('a')).toHaveLength(2);
    expect(
      screen.queryAllByRole('link', { name: /Awaiting your approval|Agent run/ }),
    ).toHaveLength(1);
  });
});
