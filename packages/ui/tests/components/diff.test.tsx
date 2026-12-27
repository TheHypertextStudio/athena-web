import '@testing-library/jest-dom/vitest';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DiffPreferencesProvider,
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
  it('tags removed, equal, and added items and shows empty state', () => {
    const { rerender } = render(
      <ListDiff before={['bug', 'backend']} after={['backend', 'frontend']} />,
    );
    expect(screen.getByText('bug')).toBeVisible();
    expect(screen.getByText('backend')).toBeVisible();
    expect(screen.getByText('frontend')).toBeVisible();
    expect(screen.getByText('Removed')).toBeInTheDocument();
    expect(screen.getByText('Added')).toBeInTheDocument();

    rerender(<ListDiff before={[]} after={[]} emptyLabel="No labels" />);
    expect(screen.getByText('No labels')).toBeVisible();
  });
});

describe('TextDiff', () => {
  it('defaults to inline mode, collapses unchanged context, and toggles to line-by-line', () => {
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
    expect(screen.getByRole('radio', { name: 'Inline' })).toBeChecked();
    expect(
      screen.getByText(
        (_, element) => element?.tagName === 'P' && element.textContent === 'Line 1 oldnew',
      ),
    ).toBeVisible();
    expect(screen.queryByText('Ctx 4')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show 5 unchanged lines' }));
    expect(screen.getByText('Ctx 4')).toBeVisible();

    fireEvent.click(screen.getByRole('radio', { name: 'Line-by-line' }));
    expect(screen.getByRole('radio', { name: 'Line-by-line' })).toBeChecked();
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
  });

  it('respects DiffPreferencesProvider defaultStyle while keeping the local toggle working', () => {
    render(
      <DiffPreferencesProvider defaultStyle="unified">
        <TextDiff from="Ship the beta today" to="Ship the release today" />
      </DiffPreferencesProvider>,
    );
    expect(screen.getByRole('radio', { name: 'Line-by-line' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Inline' }));
    expect(screen.getByRole('radio', { name: 'Inline' })).toBeChecked();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === 'P' && element.textContent === 'Ship the betarelease today',
      ),
    ).toBeVisible();
  });

  it('renders fenced code blocks line-by-line inside inline prose diffs', () => {
    const before = ['Update port config:', '```ts', 'const port = 3000;', '```'].join('\n');
    const after = ['Update server config:', '```ts', 'const port = 4000;', '```'].join('\n');
    render(<TextDiff from={before} to={after} markdown />);
    expect(screen.getByRole('radio', { name: 'Inline' })).toBeChecked();
    expect(
      screen.getByText(
        (_, element) =>
          element?.getAttribute('data-diff-line') === 'removed' &&
          element.textContent.includes('3000'),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        (_, element) =>
          element?.getAttribute('data-diff-line') === 'added' &&
          element.textContent.includes('4000'),
      ),
    ).toBeVisible();
  });

  it('falls back to a joined paired block for heavy rewrites in inline mode', () => {
    render(
      <TextDiff
        from="Original notes from Monday meeting"
        to="Quarterly roadmap approved by leadership"
        markdown
      />,
    );
    expect(screen.getByText('Original notes from Monday meeting')).toBeVisible();
    expect(screen.getByText('Quarterly roadmap approved by leadership')).toBeVisible();
    expect(document.querySelector('[data-diff-block="paired"]')).toBeInTheDocument();
    expect(document.querySelector('[data-diff-block="removed"]')).toBeInTheDocument();
    expect(document.querySelector('[data-diff-block="added"]')).toBeInTheDocument();
  });

  it('hides raw markdown heading hashes in inline mode and strips unchanged code fences', () => {
    const before = ['## Rollout plan', '```ts', 'const port = 3000;', '```'].join('\n');
    const after = ['## Rollout plan v2', '```ts', 'const port = 4000;', '```'].join('\n');
    render(<TextDiff from={before} to={after} markdown />);
    expect(screen.queryByText('##')).not.toBeInTheDocument();
    expect(screen.getByText('ts')).toBeVisible();
    expect(screen.queryByText(/```/)).not.toBeInTheDocument();
  });

  it('covers empty diffs, pure additions, pure removals, well tone, hidden header, and unified collapse', () => {
    const { rerender } = render(<TextDiff from={null} to={null} emptyLabel="Nothing yet" />);
    expect(screen.getByText('Nothing yet')).toBeVisible();

    rerender(
      <TextDiff
        from={null}
        to={'### Added heading\n\nBody line'}
        markdown
        surfaceTone="well"
        allowStyleToggle={false}
      />,
    );
    expect(screen.getByText('Added')).toBeVisible();
    expect(screen.getByText('Added heading')).toBeVisible();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();

    rerender(
      <TextDiff from={'### Removed heading\n\nOld line'} to={null} markdown showHeader={false} />,
    );
    expect(screen.getByText('Removed heading')).toBeVisible();

    const longBefore = ['### Keep heading', '', 'Ctx 1', 'Ctx 2', 'Ctx 3', 'Old tail'].join('\n');
    const longAfter = ['### Keep heading', '', 'Ctx 1', 'Ctx 2', 'Ctx 3', 'New tail'].join('\n');
    rerender(
      <TextDiff
        from={longBefore}
        to={longAfter}
        markdown
        defaultStyle="unified"
        contextLines={1}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show 4 unchanged lines' }));
    expect(screen.getByText('Ctx 1')).toBeVisible();
  });

  it('renders Markdown headings cleanly in unified mode', () => {
    render(
      <TextDiff from="My existing notes" to="## Meeting outline" markdown defaultStyle="unified" />,
    );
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
  it('auto-selects ValueDiff, ListDiff, and TextDiff and honors explicit modes', () => {
    const { rerender } = render(<FieldDiff field="priority" from="Low" to="High" />);
    expect(screen.getByText('→')).toBeInTheDocument();

    rerender(<FieldDiff field="labels" label="Labels" from={['old']} to={['new']} />);
    expect(screen.getByText('Labels')).toBeVisible();
    expect(screen.getByText('Removed')).toBeInTheDocument();

    rerender(<FieldDiff mode="list" from={null} to="solo" />);
    expect(screen.getByText('solo')).toBeVisible();

    rerender(<FieldDiff mode="value" from={['a', 'b']} to={null} emptyLabel="None" />);
    expect(screen.getByText('a, b')).toBeVisible();
    expect(screen.getByText('None')).toBeVisible();

    rerender(
      <FieldDiff
        from="A long single-line summary exceeding forty eight characters easily"
        to="A revised single-line summary exceeding forty eight characters easily"
      />,
    );
    expect(screen.getByRole('radio', { name: 'Inline' })).toBeChecked();

    rerender(<FieldDiff field="description" from="Original brief" to="Updated brief" />);
    expect(
      screen.getByText(
        (_, element) => element?.tagName === 'P' && element.textContent === 'OriginalUpdated brief',
      ),
    ).toBeVisible();
  });
});
