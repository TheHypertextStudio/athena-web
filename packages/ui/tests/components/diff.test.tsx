import '@testing-library/jest-dom/vitest';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DiffStatsBadge,
  FieldDiff,
  ListDiff,
  TextDiff,
  ValueDiff,
} from '../../src/components/diff';
import { computeDiffStats } from '../../src/lib/text-diff';

afterEach(cleanup);

describe('DiffStatsBadge', () => {
  it('renders added and removed word counts with accessible copy', () => {
    const stats = computeDiffStats('one old word', 'one new extra word');
    render(<DiffStatsBadge stats={stats} />);
    const badge = screen.getByLabelText('2 words added, 1 word removed');
    expect(badge).toHaveTextContent('+2');
    expect(badge).toHaveTextContent('−1');
  });

  it('renders nothing for unchanged text', () => {
    const { container } = render(<DiffStatsBadge stats={computeDiffStats('same', 'same')} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('ValueDiff', () => {
  it('shows removed and added values with an arrow and unset labels', () => {
    render(<ValueDiff label="Priority" from="Normal" to="Urgent" />);
    expect(screen.getByText('Priority')).toBeVisible();
    expect(screen.getByText('Normal')).toBeVisible();
    expect(screen.getByText('Urgent')).toBeVisible();
    expect(screen.getByText('→')).toHaveAttribute('aria-hidden', 'true');
  });

  it('uses emptyLabel and clearedLabel when one side is null', () => {
    const { rerender } = render(<ValueDiff from={null} to="2027-02-07" emptyLabel="Undated" />);
    expect(screen.getByText('Undated')).toBeVisible();
    expect(screen.getByText('2027-02-07')).toBeVisible();

    rerender(<ValueDiff from="2027-02-07" to={null} clearedLabel="Undated" />);
    expect(screen.getByText('2027-02-07')).toBeVisible();
    expect(screen.getByText('Undated')).toBeVisible();
  });
});

describe('ListDiff', () => {
  it('tags removed, equal, and added items', () => {
    render(<ListDiff before={['bug', 'backend']} after={['backend', 'frontend']} />);
    expect(screen.getByText('bug')).toBeVisible();
    expect(screen.getByText('backend')).toBeVisible();
    expect(screen.getByText('frontend')).toBeVisible();
    expect(screen.getByText('Removed')).toBeInTheDocument();
    expect(screen.getByText('Added')).toBeInTheDocument();
  });
});

describe('TextDiff', () => {
  it('keeps full line text separate from gutter symbols and expands collapsed context', () => {
    const before = [
      'Line 1 old',
      'Ctx 2',
      'Ctx 3',
      'Ctx 4',
      'Ctx 5',
      'Ctx 6',
      'Ctx 7',
      'Ctx 8',
      'Line 9 old',
    ].join('\n');
    const after = [
      'Line 1 new',
      'Ctx 2',
      'Ctx 3',
      'Ctx 4',
      'Ctx 5',
      'Ctx 6',
      'Ctx 7',
      'Ctx 8',
      'Line 9 new',
    ].join('\n');

    render(<TextDiff from={before} to={after} contextLines={1} />);
    expect(
      screen.getByText(
        (_, element) => element?.tagName === 'SPAN' && element.textContent === 'Line 1 old',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        (_, element) => element?.tagName === 'SPAN' && element.textContent === 'Line 1 new',
      ),
    ).toBeVisible();
    expect(screen.queryByText('Ctx 4')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show 5 unchanged lines' }));
    expect(screen.getByText('Ctx 4')).toBeVisible();
  });

  it('renders Markdown headings cleanly while keeping the heading title selectable', () => {
    render(<TextDiff from="My existing notes" to="## Meeting outline" markdown />);
    expect(screen.getByText('My existing notes')).toBeVisible();
    expect(screen.getByText('Meeting outline')).toBeVisible();
  });

  it('explains truncated legacy excerpts instead of showing an empty diff', () => {
    const excerpt = `${'x'.repeat(140)}…`;
    render(<TextDiff from={excerpt} to={excerpt} />);
    expect(screen.getByText('Changed beyond the recorded excerpt.')).toBeVisible();
  });

  it('explains formatting-only changes when strings are identical without ellipsis', () => {
    render(<TextDiff from="Unchanged" to="Unchanged" />);
    expect(screen.getByText('Formatting or whitespace changed.')).toBeVisible();
  });
});

describe('FieldDiff', () => {
  it('auto-selects ValueDiff, ListDiff, and TextDiff', () => {
    const { rerender } = render(<FieldDiff field="priority" from="Low" to="High" />);
    expect(screen.getByText('→')).toBeInTheDocument();

    rerender(<FieldDiff field="labels" from={['old']} to={['new']} />);
    expect(screen.getByText('Removed')).toBeInTheDocument();

    rerender(<FieldDiff field="description" from="Original brief" to="Updated brief" />);
    expect(
      screen.getByText(
        (_, element) => element?.tagName === 'SPAN' && element.textContent === 'Original brief',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        (_, element) => element?.tagName === 'SPAN' && element.textContent === 'Updated brief',
      ),
    ).toBeVisible();
  });
});
