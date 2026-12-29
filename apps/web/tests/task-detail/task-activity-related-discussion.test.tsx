/** Behavior tests for Slack and Discord related-discussion rows in Task Activity. */
import '@testing-library/jest-dom/vitest';

import type { TaskActivityOut } from '@docket/connections/activity-contract';
import { TaskId } from '@docket/work/ids';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { TaskActivityContent } from '../../src/components/task-detail/task-activity-content';

const TASK_ID = TaskId.parse('01ARZ3NDEKTSV4RRFFQ69G5FAV');

function discussionEntry(overrides: Partial<TaskActivityOut> = {}): TaskActivityOut {
  return {
    id: 'discussion:01ARZ3NDEKTSV4RRFFQ69G5F20',
    taskId: TASK_ID,
    actorId: null,
    actorName: 'Priya Slack',
    type: 'related_discussion',
    category: 'comment',
    change: null,
    body: 'Sharing feedback before launch.',
    subjectTaskId: null,
    subjectTaskTitle: null,
    createdAt: '2026-12-28T12:00:00.000Z',
    origin: null,
    relatedDiscussion: {
      kind: 'related_discussion',
      source: 'slack',
      channelId: 'C-LAUNCH',
      channelName: 'launches',
      authorName: 'Priya Slack',
      authorKind: 'source_person',
      permalink: 'https://slack.example/archives/C-LAUNCH/p123',
      excerpt: 'Sharing feedback before launch.',
    },
    ...overrides,
  };
}

afterEach(cleanup);

describe('TaskActivityContent related_discussion', () => {
  it('labels Slack discussions explicitly with a collapsible excerpt and safe permalink', () => {
    render(<TaskActivityContent entry={discussionEntry()} />);

    expect(screen.getByText('Related discussion')).toBeVisible();
    expect(screen.getByText('Priya Slack')).toBeVisible();
    expect(screen.getByText('in Slack #launches')).toBeVisible();
    expect(screen.queryByText('Sharing feedback before launch.')).not.toBeInTheDocument();

    const link = screen.getByRole('link', { name: 'Open in Slack' });
    expect(link).toHaveAttribute('href', 'https://slack.example/archives/C-LAUNCH/p123');

    fireEvent.click(screen.getByRole('button', { name: 'Show excerpt' }));
    expect(screen.getByText('Sharing feedback before launch.')).toBeVisible();
  });

  it('omits unsafe permalinks on Discord related discussions', () => {
    render(
      <TaskActivityContent
        entry={discussionEntry({
          id: 'discussion:01ARZ3NDEKTSV4RRFFQ69G5F21',
          actorName: 'Alex Discord',
          body: 'Cross-referenced in Discord.',
          relatedDiscussion: {
            kind: 'related_discussion',
            source: 'discord',
            channelId: 'D-OPS',
            channelName: 'ops',
            authorName: 'Alex Discord',
            authorKind: 'source_person',
            permalink: 'javascript:alert(1)',
            excerpt: 'Cross-referenced in Discord.',
          },
        })}
      />,
    );

    expect(screen.getByText('Related discussion')).toBeVisible();
    expect(screen.getByText('in Discord #ops')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Open in Discord' })).not.toBeInTheDocument();
  });
});
