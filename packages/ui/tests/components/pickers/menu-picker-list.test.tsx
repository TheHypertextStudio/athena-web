import '@testing-library/jest-dom/vitest';

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { MenuPickerList } from '../../../src/components/pickers/MenuPickerList';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../../../src/primitives';

const PROJECTS = [
  { value: 'p1', label: 'Office move' },
  { value: 'p2', label: 'Spring catalogue' },
];

interface MoveMenuProps {
  readonly onSelect: (value: string) => void;
}

function MoveMenu({ onSelect }: MoveMenuProps): React.JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>Sort</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Move to project</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <MenuPickerList
              menu="dropdown"
              ariaLabel="Project"
              options={PROJECTS}
              onSelect={onSelect}
            />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Open the submenu with the keyboard only and wait for its search to take focus. */
async function openWithKeyboard(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.tab();
  await user.keyboard('{Enter}');
  await user.keyboard('{ArrowRight}');
  const search = await screen.findByRole('textbox', { name: 'Search Project' });
  await waitFor(() => {
    expect(search).toHaveFocus();
  });
  return search;
}

describe('MenuPickerList', () => {
  it('searches a submenu from the keyboard, picks, and closes every menu', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<MoveMenu onSelect={onSelect} />);
    await openWithKeyboard(user);
    await user.keyboard('cat{Enter}');
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('p2');
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });
  });

  it('keeps arrow keys in the search text until it is empty, then goes back', async () => {
    const user = userEvent.setup();
    render(<MoveMenu onSelect={vi.fn()} />);
    const search = await openWithKeyboard(user);
    await user.keyboard('o{ArrowLeft}');
    expect(search).toBeInTheDocument();
    await user.keyboard('{Delete}{ArrowLeft}');
    await waitFor(() => {
      expect(search).not.toBeInTheDocument();
    });
    expect(screen.getByRole('menuitem', { name: 'Move to project' })).toHaveFocus();
  });

  it('works in a context menu and marks the current choice', async () => {
    const onSelect = vi.fn();
    render(
      <ContextMenu>
        <ContextMenuTrigger>Row</ContextMenuTrigger>
        <ContextMenuContent>
          <MenuPickerList menu="context" selected="p1" options={PROJECTS} onSelect={onSelect} />
        </ContextMenuContent>
      </ContextMenu>,
    );
    fireEvent.contextMenu(screen.getByText('Row'));
    expect(await screen.findByRole('option', { selected: true })).toHaveTextContent('Office move');
    fireEvent.click(screen.getByText('Spring catalogue'));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('p2');
  });
});
