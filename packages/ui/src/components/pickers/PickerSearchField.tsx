'use client';

import * as React from 'react';

import { useFocusOnMount } from '../../hooks/use-focus-on-mount';
import { Search } from '../../icons';

/** Props for {@link PickerSearchField}. */
export interface PickerSearchFieldProps {
  readonly query: string;
  readonly onQueryChange: (next: string) => void;
  readonly onKeyDown: React.KeyboardEventHandler<HTMLInputElement>;
  readonly ariaLabel: string | undefined;
  /** The listbox the field filters and drives. */
  readonly listId: string;
  /** The highlighted row, announced from the field while focus stays in it. */
  readonly activeRowId: string | undefined;
  readonly placeholder: string;
}

/**
 * The search row of a {@link PickerList}, which takes focus as the picker opens.
 *
 * @param props - The {@link PickerSearchFieldProps}.
 * @returns The search icon and filter field.
 */
export function PickerSearchField({
  query,
  onQueryChange,
  onKeyDown,
  ariaLabel,
  listId,
  activeRowId,
  placeholder,
}: PickerSearchFieldProps): React.JSX.Element {
  const searchRef = useFocusOnMount<HTMLInputElement>();
  return (
    <div className="flex items-center gap-3 px-4 py-2">
      <Search aria-hidden="true" className="text-on-surface-variant size-5 shrink-0" />
      <input
        // A bare input (not the boxed Input primitive) so the search field reads as part
        // of the popover chrome, like Linear's command-style pickers.
        ref={searchRef}
        type="text"
        value={query}
        onChange={(event) => {
          onQueryChange(event.target.value);
        }}
        onKeyDown={onKeyDown}
        aria-label={ariaLabel ? `Search ${ariaLabel}` : 'Search'}
        aria-controls={listId}
        aria-activedescendant={activeRowId}
        placeholder={placeholder}
        className="placeholder:text-on-surface-variant text-on-surface text-label-large h-7 w-full bg-transparent outline-none"
      />
    </div>
  );
}
