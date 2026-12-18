'use client';

import { useFocusOnMount } from '@docket/ui/hooks';
import { Filter } from '@docket/ui/icons';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Input,
} from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import type { FieldCatalog, FieldDescriptor, FilterOperator } from './field-catalog';
import { OPERATOR_LABEL, operatorsForType, optionsFor } from './field-catalog';

interface AddFilterMenuProps<T> {
  fields: FieldCatalog<T>;
  onAdd: (field: string, op: FilterOperator, value: unknown) => void;
  /** Visible trigger copy; defaults to the creation-oriented shared-list label. */
  triggerLabel?: string;
  /** Keep the trigger copy visible in narrow containers. */
  alwaysShowLabel?: boolean;
  /** The trigger's weight: outlined on a band, text on a floating bar. */
  buttonVariant?: 'secondary' | 'ghost';
  /** Number of currently active filters, shown as a compact count when non-zero. */
  activeCount?: number;
}

/** AddFilterMenu renders the saved views UI control for its parent workflow. */
export function AddFilterMenu<T>({
  fields,
  onAdd,
  triggerLabel = 'Add filter',
  alwaysShowLabel = false,
  activeCount = 0,
  buttonVariant = 'secondary',
}: AddFilterMenuProps<T>): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant={buttonVariant}
          size="sm"
          className="text-on-surface min-h-10 gap-1.5 px-2.5 @2xl:min-h-8 @2xl:px-3"
          aria-label={
            activeCount > 0 ? `${triggerLabel}, ${String(activeCount)} active` : triggerLabel
          }
        >
          {/*
           * A funnel rather than a plus. The label is shed on narrow containers so the toolbar
           * stays one row, and a bare `+` with no label reads as "create a new thing" — which is
           * the one action this control does not perform. The glyph has to carry the meaning on
           * its own at the widths where the word is gone.
           */}
          <Filter className="text-on-surface size-4" aria-hidden="true" />
          <span
            className={
              alwaysShowLabel ? 'text-on-surface inline' : 'text-on-surface hidden @2xl:inline'
            }
          >
            {triggerLabel}
          </span>
          {activeCount > 0 ? (
            <span className="bg-secondary-container text-on-secondary-container text-label-medium inline-flex min-w-5 items-center justify-center rounded-full px-1">
              {String(activeCount)}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" width="md">
        <DropdownMenuLabel>Filter where</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {fields.map((field) => (
          <DropdownMenuSub key={field.key}>
            <DropdownMenuSubTrigger>{field.label}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-[14rem]">
              {operatorsForType(field.type).map((op) => (
                <OperatorBranch
                  key={op}
                  field={field}
                  op={op}
                  onCommit={(value) => {
                    onAdd(field.key, op, value);
                    setOpen(false);
                  }}
                />
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface OperatorBranchProps<T> {
  field: FieldDescriptor<T>;
  op: FilterOperator;
  onCommit: (value: unknown) => void;
}

function OperatorBranch<T>({ field, op, onCommit }: OperatorBranchProps<T>): JSX.Element {
  const opLabel = OPERATOR_LABEL[op];
  const hasOptions = field.type === 'enum' || field.type === 'relation';

  if (hasOptions) {
    const options = optionsFor(field);
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>{opLabel}…</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="min-w-[12rem]">
          {options.length === 0 ? (
            <DropdownMenuItem disabled>No options</DropdownMenuItem>
          ) : (
            options.map((option) => (
              <DropdownMenuItem
                key={option.value}
                onSelect={() => {
                  onCommit(op === 'in' || op === 'nin' ? [option.value] : option.value);
                }}
              >
                {option.label}
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  }

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>{opLabel}…</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-[14rem] p-2">
        <ValueEntry
          placeholder={`${opLabel}…`}
          type={field.type === 'date' ? 'date' : field.type === 'number' ? 'number' : 'text'}
          onCommit={onCommit}
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

interface ValueEntryProps {
  placeholder: string;
  type: 'text' | 'date' | 'number';
  onCommit: (value: string) => void;
}

function ValueEntry({ placeholder, type, onCommit }: ValueEntryProps): JSX.Element {
  const [value, setValue] = useState('');
  const valueRef = useFocusOnMount<HTMLInputElement>();
  return (
    <Input
      ref={valueRef}
      type={type}
      value={value}
      placeholder={placeholder}
      aria-label={placeholder}
      className="h-8"
      onChange={(event) => {
        setValue(event.target.value);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter' && value.trim().length > 0) {
          event.preventDefault();
          onCommit(value.trim());
        }
      }}
    />
  );
}
