'use client';

/**
 * `@docket/ui` — `MenuPickerList`: the shared searchable list inside a dropdown or context menu.
 *
 * @remarks
 * A submenu such as "Move to project" lists things people create, so it needs the same search as
 * every other picker. Put this inside a `DropdownMenuSubContent` or `ContextMenuSubContent` in
 * place of one menu item per entity.
 */
import * as React from 'react';

import { ContextMenuItem, DropdownMenuItem } from '../../primitives';

import { PickerList, type PickerListProps } from './PickerList';

/** The kinds of menu that can host a {@link MenuPickerList}. */
const MENU_ITEM = { dropdown: DropdownMenuItem, context: ContextMenuItem } as const;

/** Props for {@link MenuPickerList}. */
export interface MenuPickerListProps<TValue extends string = string> extends Omit<
  PickerListProps<TValue>,
  'multiple' | 'searchable' | 'create' | 'clear' | 'selected'
> {
  /** The menu this list sits in, so choosing closes it. */
  readonly menu: keyof typeof MENU_ITEM;
  /** The current choice, marked in the list. */
  readonly selected?: TValue | null | undefined;
}

/**
 * A searchable list that behaves like the rest of the menu around it: choosing closes the whole
 * menu, Escape dismisses it, and Left in an empty search returns to the parent menu.
 *
 * @example
 * ```tsx
 * <DropdownMenuSubContent>
 *   <MenuPickerList menu="dropdown" ariaLabel="Project" options={projects} onSelect={move} />
 * </DropdownMenuSubContent>
 * ```
 */
export function MenuPickerList<TValue extends string = string>({
  menu,
  selected = null,
  onSelect,
  ...list
}: MenuPickerListProps<TValue>): React.JSX.Element {
  const root = React.useRef<HTMLDivElement>(null);
  const closer = React.useRef<HTMLDivElement>(null);
  const chosen = React.useRef<TValue | null>(null);
  const Item = MENU_ITEM[menu];

  // A menu opened from the keyboard focuses its own panel after the search field has mounted.
  React.useEffect(() => {
    const frame = requestAnimationFrame(() => root.current?.querySelector('input')?.focus());
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);

  const keepKeysInSearch = (event: React.KeyboardEvent): void => {
    if (event.key === 'Escape') return;
    const field = event.target;
    const returnsToParent =
      event.key === 'ArrowLeft' && field instanceof HTMLInputElement && field.value === '';
    if (!returnsToParent) event.stopPropagation();
  };

  return (
    <div ref={root} className="contents" onKeyDown={keepKeysInSearch}>
      <PickerList<TValue>
        {...list}
        selected={selected}
        onSelect={(value) => {
          chosen.current = value;
          closer.current?.click();
        }}
      />
      {/* Only a real menu item can close the menu it is in, so choosing a row selects this one. */}
      <Item
        ref={closer}
        className="hidden"
        onSelect={() => {
          if (chosen.current !== null) onSelect(chosen.current);
        }}
      />
    </div>
  );
}
