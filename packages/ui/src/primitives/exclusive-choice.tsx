'use client';
import * as React from 'react';
import { cn } from '../lib/utils';
import { focusRing } from './focus';
import { CONTROL, useControlSize } from './control';
import { typeClass } from './text';

/** One mutually exclusive setting, rather than a destination with a content panel. */
export interface ExclusiveChoiceItem {
  readonly value: string;
  readonly label: React.ReactNode;
  readonly ariaLabel?: string;
  readonly disabled?: boolean;
  /** One line under the label that says what choosing it does. Shown by the `list` layout. */
  readonly description?: React.ReactNode;
  /** A decorative glyph beside the label. Shown by the `list` layout. */
  readonly icon?: React.ComponentType<{ className?: string }>;
}
/** Controlled settings for a compact single-choice control. */
export interface ExclusiveChoiceProps {
  readonly label: string;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly items: readonly ExclusiveChoiceItem[];
  /** Span the container's width and share it equally, so no empty track trails the last option. */
  readonly fill?: boolean;
  /**
   * `segmented` packs short labels into one track. `list` stacks full-width rows with an icon and a
   * description, for choices a person cannot tell apart from their labels alone.
   */
  readonly layout?: 'segmented' | 'list';
  readonly className?: string;
}

/** Move between enabled radios with arrows, Home and End, selecting as focus moves. */
function moveSelection(event: React.KeyboardEvent<HTMLDivElement>): void {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key))
    return;
  const radios = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'),
  );
  if (radios.length === 0) return;
  const index = radios.findIndex((radio) => radio === document.activeElement);
  const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
  const forward = event.key === 'ArrowDown' || event.key === (rtl ? 'ArrowLeft' : 'ArrowRight');
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? radios.length - 1
        : (index + (forward ? 1 : -1) + radios.length) % radios.length;
  const radio = radios[next];
  if (!radio) return;
  event.preventDefault();
  radio.focus();
  radio.click();
}

/** Props for {@link ChoiceRow}. */
interface ChoiceRowProps {
  readonly item: ExclusiveChoiceItem;
  readonly selected: boolean;
  readonly onSelect: () => void;
}

/** One full-width option in the `list` layout: glyph, label, description and a selection mark. */
function ChoiceRow({ item, selected, onSelect }: ChoiceRowProps): React.JSX.Element {
  const Icon = item.icon;
  const id = React.useId();
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={item.ariaLabel}
      aria-labelledby={item.ariaLabel ? undefined : `${id}-label`}
      aria-describedby={item.description ? `${id}-description` : undefined}
      tabIndex={selected ? 0 : -1}
      disabled={item.disabled}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-3 rounded-xl px-3 py-3 text-start transition-colors disabled:opacity-50',
        focusRing,
        selected
          ? 'bg-secondary-container text-on-secondary-container'
          : 'text-on-surface hover:bg-on-surface/8',
      )}
    >
      {Icon ? (
        <span
          aria-hidden="true"
          className={cn(
            'inline-flex size-9 shrink-0 items-center justify-center rounded-lg [&>svg]:size-5',
            selected
              ? 'bg-secondary text-on-secondary'
              : 'bg-surface-container-highest text-on-surface-variant',
          )}
        >
          <Icon />
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span id={`${id}-label`} className={typeClass('title-small')}>
          {item.label}
        </span>
        {item.description ? (
          <span
            id={`${id}-description`}
            className={cn(
              typeClass('body-small'),
              selected ? 'text-on-secondary-container' : 'text-on-surface-variant',
            )}
          >
            {item.description}
          </span>
        ) : null}
      </span>
      <span
        aria-hidden="true"
        className={cn(
          'inline-flex size-5 shrink-0 items-center justify-center rounded-full',
          selected ? 'bg-secondary' : 'bg-on-surface-variant/20',
        )}
      >
        {selected ? <span className="bg-on-secondary size-2 rounded-full" /> : null}
      </span>
    </button>
  );
}
/** Choose one mode using radio semantics and native radio keyboard conventions. */
export function ExclusiveChoice({
  label,
  value,
  onValueChange,
  items,
  fill = false,
  layout = 'segmented',
  className,
}: ExclusiveChoiceProps): React.JSX.Element {
  const metrics = CONTROL[useControlSize(undefined, 'xl')];
  if (layout === 'list') {
    return (
      <div
        role="radiogroup"
        aria-label={label}
        className={cn('flex w-full flex-col gap-1', className)}
        onKeyDown={moveSelection}
      >
        {items.map((item) => (
          <ChoiceRow
            key={item.value}
            item={item}
            selected={item.value === value}
            onSelect={() => {
              onValueChange(item.value);
            }}
          />
        ))}
      </div>
    );
  }
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        'bg-surface-container flex max-w-full min-w-0 gap-0.5 overflow-x-auto rounded-lg p-0.5',
        fill && 'w-full',
        className,
      )}
      onKeyDown={moveSelection}
    >
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="radio"
          aria-checked={item.value === value}
          aria-label={item.ariaLabel}
          tabIndex={item.value === value ? 0 : -1}
          disabled={item.disabled}
          onClick={() => {
            onValueChange(item.value);
          }}
          className={cn(
            'inline-flex shrink-0 items-center justify-center rounded-md whitespace-nowrap disabled:opacity-50',
            fill && 'flex-1',
            metrics.minHeight,
            metrics.paddingX,
            metrics.gap,
            typeClass(metrics.labelToken),
            focusRing,
            item.value === value
              ? 'bg-secondary-container text-on-secondary-container'
              : 'text-on-surface hover:bg-on-surface/8',
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
