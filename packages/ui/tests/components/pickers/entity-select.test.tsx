import '@testing-library/jest-dom/vitest';

import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { optionMatches } from '../../../src/components/pickers/types';
import { EntitySelect } from '../../../src/components/pickers/EntitySelect';
import type { PickerOption } from '../../../src/components/pickers/types';
import { Field } from '../../../src/primitives';

const WORKSPACES: PickerOption[] = [
  { value: 'acme', label: 'Acme' },
  { value: 'studio', label: 'Hypertext Studio', keywords: ['HTS'] },
  { value: 'home', label: 'Home' },
];

interface HarnessProps {
  readonly onChange?: (value: string) => void;
  readonly clearLabel?: string;
  readonly initial?: string;
}

function Harness({ onChange, clearLabel, initial = 'acme' }: HarnessProps): React.JSX.Element {
  const [value, setValue] = useState(initial);
  return (
    <Field label="Workspace">
      <EntitySelect
        options={WORKSPACES}
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange?.(next);
        }}
        clearLabel={clearLabel}
      />
    </Field>
  );
}

const field = (): HTMLElement => screen.getByRole('combobox', { name: 'Workspace' });

describe('EntitySelect', () => {
  it('is named by its Field and shows the chosen value', () => {
    render(<Harness />);
    expect(field()).toHaveTextContent('Acme');
    expect(field()).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens with the typed letter already searching and picks with Enter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.tab();
    await user.keyboard('hts{Enter}');
    expect(onChange).toHaveBeenCalledWith('studio');
    expect(field()).toHaveTextContent('Hypertext Studio');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('opens from the arrow keys and starts each search empty', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.tab();
    await user.keyboard('home{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    field().focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });

  it('leaves shortcuts and Tab alone', () => {
    render(<Harness />);
    fireEvent.keyDown(field(), { key: 'k', metaKey: true });
    fireEvent.keyDown(field(), { key: 'Tab' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('says when nothing matches', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(field());
    await user.keyboard('zzz');
    expect(screen.getByText('No matches')).toBeInTheDocument();
  });

  it('clears from the first row, but never when someone types a name and presses Enter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} clearLabel="No workspace" />);
    await user.click(field());
    await user.keyboard('home{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('home');
    await user.click(field());
    await user.click(screen.getByText('No workspace'));
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(field()).toHaveTextContent('No workspace');
  });

  it('hands typing to a caller that searches elsewhere', async () => {
    const user = userEvent.setup();
    const onQueryChange = vi.fn();
    render(
      <EntitySelect
        aria-label="Task"
        options={WORKSPACES}
        value={null}
        onChange={vi.fn()}
        query=""
        onQueryChange={onQueryChange}
        filter="none"
        placeholder="Choose a task"
      />,
    );
    const task = screen.getByRole('combobox', { name: 'Task' });
    expect(task).toHaveTextContent('Choose a task');
    await user.click(task);
    await user.keyboard('x');
    expect(onQueryChange).toHaveBeenLastCalledWith('x');
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });

  it('does not open while disabled and marks an invalid field', () => {
    render(
      <EntitySelect
        aria-label="Place"
        aria-invalid
        disabled
        options={WORKSPACES}
        value={null}
        onChange={vi.fn()}
      />,
    );
    const place = screen.getByRole('combobox', { name: 'Place' });
    expect(place).toBeDisabled();
    expect(place).toBeInvalid();
    expect(place).toHaveTextContent('Choose…');
    fireEvent.click(place);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});

describe('optionMatches', () => {
  it('matches words in any order across the label and keywords', () => {
    const option = { value: 'x', label: 'Launch', keywords: ['Acme'] };
    expect(optionMatches(option, 'acme lau')).toBe(true);
    expect(optionMatches(option, 'acme zzz')).toBe(false);
  });
});
