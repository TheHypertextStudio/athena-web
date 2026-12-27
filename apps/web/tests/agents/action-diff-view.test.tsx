import '@testing-library/jest-dom/vitest';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ActionDiffView } from '../../src/components/agents/action-diff-view';

afterEach(cleanup);

describe('ActionDiffView', () => {
  it('renders structured field-change arrays as Docket diffs', () => {
    render(
      <ActionDiffView
        diff={[
          { field: 'state', label: 'Status', from: 'Todo', to: 'In progress' },
          { field: 'priority', from: 'Normal', to: 'High' },
        ]}
      />,
    );
    expect(screen.getByText('Status')).toBeVisible();
    expect(screen.getByText('Todo')).toBeVisible();
    expect(screen.getByText('In progress')).toBeVisible();
    expect(screen.getByText('Priority')).toBeVisible();
  });

  it('diffs nested before/after objects and skips unchanged keys', () => {
    render(
      <ActionDiffView
        diff={{
          before: { title: 'Old title', unchanged: 'Same' },
          after: { title: 'New title', unchanged: 'Same' },
        }}
      />,
    );
    expect(screen.getByText('Old title')).toBeVisible();
    expect(screen.getByText('New title')).toBeVisible();
    expect(screen.queryByText('Unchanged')).not.toBeInTheDocument();
  });

  it('renders unified diff strings with added and removed lines', () => {
    render(<ActionDiffView diff={'@@ -1,2 +1,2 @@\n-old line\n+new line'} />);
    expect(screen.getByText('-old line')).toBeVisible();
    expect(screen.getByText('+new line')).toBeVisible();
  });

  it('renders plain objects as labelled key/value rows instead of raw JSON', () => {
    render(<ActionDiffView diff={{ targetDate: '2027-01-15', owner: null }} />);
    expect(screen.getByText('Target date')).toBeVisible();
    expect(screen.getByText('2027-01-15')).toBeVisible();
    expect(screen.getByText('Not set')).toBeVisible();
  });
});
