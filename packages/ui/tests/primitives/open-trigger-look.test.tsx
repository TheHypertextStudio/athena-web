import { cleanup, render, screen } from '@testing-library/react';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  Button,
  ContextMenu,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  useMarkOpener,
} from '../../src/primitives';

afterEach(cleanup);

function OpenedMenu(): React.JSX.Element {
  return (
    <DropdownMenu open>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary">All activity</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent />
    </DropdownMenu>
  );
}

interface RightClickedRowProps {
  readonly menuOpen: boolean;
}

function RightClickedRow({ menuOpen }: RightClickedRowProps): React.JSX.Element {
  const [row, setRow] = React.useState<HTMLDivElement | null>(null);
  useMarkOpener(menuOpen ? row : null);
  return <div ref={setRow}>Row</div>;
}

describe('what components.css matches to keep an opener looking pressed', () => {
  it('finds an open trigger by its ARIA and knows it was already filled', () => {
    render(<OpenedMenu />);
    const trigger = screen.getByText('All activity').closest('button');
    expect(trigger?.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    expect(trigger?.getAttribute('data-fill')).toBe('tonal');
  });

  it('marks the default button as solid, so only its shade changes', () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole('button').getAttribute('data-fill')).toBe('solid');
  });

  it('marks a right-click region', () => {
    render(
      <ContextMenu>
        <ContextMenuTrigger>Region</ContextMenuTrigger>
      </ContextMenu>,
    );
    expect(screen.getByText('Region').hasAttribute('data-context-trigger')).toBe(true);
  });

  it('marks the element a menu was raised from only while the menu is open', () => {
    const view = render(<RightClickedRow menuOpen />);
    const row = screen.getByText('Row');
    expect(row.hasAttribute('data-menu-open')).toBe(true);
    view.rerender(<RightClickedRow menuOpen={false} />);
    expect(row.hasAttribute('data-menu-open')).toBe(false);
  });
});
