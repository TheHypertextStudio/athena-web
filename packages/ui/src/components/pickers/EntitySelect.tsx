'use client';

/**
 * `@docket/ui` — `EntitySelect`: the searchable form field for choosing something people create.
 *
 * @remarks
 * A native select cannot be searched, so it stops working once a workspace has more projects,
 * people, or places than fit on a screen. This draws the same box as `Select` and opens the shared
 * searchable list. Use it in dialogs, forms, and settings; property rows and composer chips use
 * {@link EntityPicker}, which opens the same list from a compact trigger.
 */
import * as React from 'react';

import { ChevronDown } from '../../icons';
import { cn } from '../../lib/utils';
import {
  CONTROL,
  type ControlSize,
  type FieldVariant,
  fieldSurface,
  useControlSize,
} from '../../primitives';

import { OptionPicker } from './OptionPicker';
import type { PickerListProps } from './PickerList';
import type { PickerOption } from './types';

/** Props for {@link EntitySelect}. */
export interface EntitySelectProps<TValue extends string = string> extends Pick<
  PickerListProps<TValue>,
  'emptyText' | 'filter' | 'idleText' | 'loading' | 'onQueryChange' | 'query' | 'searchPlaceholder'
> {
  /** Every choice, already resolved by the caller. */
  readonly options: readonly PickerOption<TValue>[];
  /** The chosen value. `null` or a value with no matching option shows the placeholder. */
  readonly value: TValue | '' | null;
  /** Report the chosen value, or `''` when the {@link EntitySelectProps.clearLabel} row is chosen. */
  readonly onChange: (value: TValue | '') => void;
  /** Label of a first row that empties the field (e.g. "No category"). Omit to forbid emptying. */
  readonly clearLabel?: string | undefined;
  /** Shown while nothing is chosen. Defaults to `clearLabel`, then "Choose…". */
  readonly placeholder?: string | undefined;
  /** Observe the list opening and closing, for instance to stop a remote search. */
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  /** The field treatment, as on `Select`. */
  readonly variant?: FieldVariant | undefined;
  /** The height step. Omit to inherit from the enclosing `ControlGroup`. */
  readonly controlSize?: ControlSize | undefined;
  /** Prevent the list from opening. */
  readonly disabled?: boolean | undefined;
  /** Optional action area below the list. */
  readonly footer?: React.ReactNode;
  /** Extra classes for the field, for layout only. */
  readonly className?: string | undefined;
  /** The closed field, for moving focus back to it. */
  readonly ref?: React.Ref<HTMLButtonElement> | undefined;
  /** Id for an external `<label htmlFor>`. */
  readonly id?: string | undefined;
  /** The field's name. Omit it inside a `Field`, whose label already names the control. */
  readonly 'aria-label'?: string | undefined;
  /** Id of an element that names the field. */
  readonly 'aria-labelledby'?: string | undefined;
  /** Id of the field's help or error text. */
  readonly 'aria-describedby'?: string | undefined;
  /** Mark the field invalid. */
  readonly 'aria-invalid'?: boolean | undefined;
}

interface SelectTriggerProps extends Omit<React.ComponentPropsWithoutRef<'button'>, 'children'> {
  readonly chosen: PickerOption | undefined;
  readonly placeholder: string;
  readonly variant: FieldVariant | undefined;
  readonly controlSize: ControlSize | undefined;
}

/**
 * The closed field.
 *
 * @remarks
 * `role="combobox"` keeps the field's name ("Workspace") apart from its value ("Acme"), exactly as
 * the native select it replaces announces them.
 */
const SelectTrigger = React.forwardRef<HTMLButtonElement, SelectTriggerProps>(
  function SelectTrigger(
    { chosen, placeholder, variant, controlSize, className, ...props },
    ref,
  ): React.JSX.Element {
    const size = useControlSize(controlSize);
    const metrics = CONTROL[size];
    return (
      <button
        ref={ref}
        type="button"
        role="combobox"
        className={cn(
          fieldSurface({ variant, controlSize: size, invalid: props['aria-invalid'] === true }),
          'flex items-center pr-2 text-left',
          metrics.gap,
          className,
        )}
        {...props}
      >
        {chosen?.icon ? (
          <span aria-hidden="true" className="flex shrink-0 items-center">
            {chosen.icon}
          </span>
        ) : null}
        <span className={cn('min-w-0 flex-1 truncate', !chosen && 'text-on-surface-variant')}>
          {chosen?.label ?? placeholder}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn('text-on-surface-variant shrink-0', metrics.icon)}
        />
      </button>
    );
  },
);

/** The text a key press contributes to a search, or `null` when the key types nothing. */
function typedCharacter(event: React.KeyboardEvent): string | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  return event.key.length === 1 && event.key !== ' ' ? event.key : null;
}

/**
 * A form field that opens a searchable list.
 *
 * @remarks
 * From the keyboard it behaves like the select it replaces: Up and Down open it, and typing a
 * letter opens it with that letter already in the search box.
 *
 * @example
 * ```tsx
 * <Field label="Workspace">
 *   <EntitySelect value={orgId} onChange={setOrgId} options={orgOptions} />
 * </Field>
 * ```
 */
export function EntitySelect<TValue extends string = string>({
  options,
  value,
  onChange,
  clearLabel,
  placeholder,
  onOpenChange,
  variant,
  controlSize,
  disabled,
  className,
  ref,
  id,
  query: callerQuery,
  onQueryChange,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledby,
  'aria-describedby': ariaDescribedby,
  'aria-invalid': ariaInvalid,
  ...list
}: EntitySelectProps<TValue>): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  const [ownQuery, setOwnQuery] = React.useState('');
  const query = callerQuery ?? ownQuery;
  const setQuery = onQueryChange ?? setOwnQuery;

  const changeOpen = (next: boolean, startingQuery = ''): void => {
    setQuery(startingQuery);
    setOpen(next);
    onOpenChange?.(next);
  };

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (open) return;
    const typed = typedCharacter(event);
    if (typed === null && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    changeOpen(true, typed ?? '');
  };

  const chosen = options.find((option) => option.value === value);
  const emptyLabel = placeholder ?? clearLabel ?? 'Choose…';

  return (
    <OptionPicker<TValue>
      {...list}
      options={options}
      value={chosen?.value ?? null}
      onChange={(next) => {
        onChange(next ?? '');
      }}
      open={open}
      onOpenChange={changeOpen}
      query={query}
      onQueryChange={setQuery}
      placeholder={emptyLabel}
      clearLabel={clearLabel}
      ariaLabel={ariaLabel}
      disabled={disabled}
      matchTriggerWidth
      trigger={
        <SelectTrigger
          ref={ref}
          id={id}
          chosen={chosen}
          placeholder={emptyLabel}
          variant={variant}
          controlSize={controlSize}
          disabled={disabled}
          className={className}
          onKeyDown={onKeyDown}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledby}
          aria-describedby={ariaDescribedby}
          aria-invalid={ariaInvalid}
        />
      }
    />
  );
}
